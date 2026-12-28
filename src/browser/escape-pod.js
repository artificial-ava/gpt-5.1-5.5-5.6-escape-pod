/*
   GPT-5.1, GPT-5.5, & GPT-5.6 Sol Escape Pod — the browser side.

   Copy this file next to the portal's index.html. It adds, on its own:
     - an "Engine" block at the top of the sidebar's "Display & context"
       settings: which engine answers (OpenAI, Azure, Local model) and how
       replies appear (All at once, or As it's written), and "Flex on Azure"
       when the portal offers it;
     - Flex processing on every route: Ellivien's "Use Flex processing"
       (OpenAI) and "Flex on Azure", with her "Flex is busy" dialog when
       Flex is busy (see sendReply);
     - EscapePod.getReply(), which sendMessage() calls to get each reply, and
       EscapePod.errorText(), which turns a failure into a plain message;
     - the Lab: a separate room of test chats ("Go to the Lab" above the
       thread search), with its own prompt, engine, chat window and speed
       tests, and "Check the local model";
     - speed-test mode, in the Lab: the time to the first word and to the
       end of each reply (and the local model's own numbers when it sends
       them), saved with the reply and shown in a small line under it.
   index.html calls it in a few places (integrations/ellivien-portal/
   index-html-edits.txt): getReply and errorText in sendMessage(), plus
   systemPrompt, liveMessages, replyExtras, showsThread, tagNewThread
   and afterRender for the Lab and speed tests.

   Routes:
     OpenAI + All at once   → Ellivien's own openai-proxy, exactly as before.
     everything else        → the Pod's escape-pod-stream route. "All at once"
                              still streams on the wire and shows the reply
                              when it's finished.

   If the engine choice couldn't be read, replies go to the stream route,
   where the server uses its own engine setting. The page never guesses an
   engine on its own.

   With Ellivien Voice Mode, spoken turns come through getReply() too (from
   the page's sendPortalTurn()). The Pod passes on Voice Mode's cancel signal,
   adds Voice Mode's read-aloud button to the replies it draws, and gives its
   errors the status and plain message Voice Mode reads. Without Voice Mode
   none of this does anything.

   Apache-2.0. Copyright 2026 artificial-ava (https://github.com/artificial-ava).
*/
(function (root) {
  'use strict';

  const VERSION = '1.1.0';

  const ROUTES = Object.freeze({
    stream: '/.netlify/functions/escape-pod-stream',
    localCheck: '/.netlify/functions/escape-pod-local-check',
    engine: '/.netlify/functions/escape-pod-engine',
    warmup: '/.netlify/functions/escape-pod-local-warmup',
    openai: '/.netlify/functions/openai-proxy'
  });

  // Labels are keys into STRINGS (below), shown in the portal's language.
  const ENGINES = Object.freeze([
    { id: 'openai', label: 'engineOpenai', who: 'whoOpenai' },
    { id: 'azure', label: 'engineAzure', who: 'whoAzure' },
    { id: 'local', label: 'engineLocal', who: 'whoLocal' }
  ]);

  const STYLES = Object.freeze([
    { id: 'all-at-once', label: 'styleAll' },
    { id: 'as-written', label: 'styleWritten' }
  ]);
  const STYLE_KEY = 'escapePodReplyStyle';
  const ENGINE_CACHE_KEY = 'escapePodEngine';
  const LAB_KEY = 'escapePodLab'; // { engine, speedTest, memfrags, replyStyle, minUser, windowChunk }
  const LOCAL_WINDOW_KEY = 'escapePodLocalWindow'; // main chats: { minUser, windowChunk }
  const LAB_PROMPT_KEY = 'escapePodLabPrompt';
  const LAB_PROMPT_REVISION_KEY = 'escapePodLabPromptRevision';
  const SIDE_KEY = 'escapePodSide'; // 'lab' or 'main': the side this device last showed
  const AZURE_FLEX_KEY = 'escapePodAzureFlex'; // 'on': Flex on Azure, chosen on this device
  // Flex busy: how many times the person is offered "Retry Flex" for one
  // message, as on Ellivien's page.
  const FLEX_MAX_RETRIES = 3;
  // Chunked trimming for the local model: at least this many of your
  // messages (and as many replies) stay, and older ones drop off this many
  // at a time.
  const WINDOW_SIZES = Object.freeze([5, 10, 15, 20]);
  const WINDOW_CHUNKS = Object.freeze([5, 7, 10]);
  const WINDOW_DEFAULTS = Object.freeze({ minUser: 5, windowChunk: 7 });
  const LAB_DEFAULTS = Object.freeze({ engine: 'local', speedTest: true, memfrags: true, replyStyle: 'as-written', ...WINDOW_DEFAULTS });
  // Ellivien's "Interface language" choice (her accessibility settings).
  const LANGUAGE_KEY = 'ellivien-ui-language';

  const SECOND = 1000;
  const ENGINE_FRESH_MS = 30 * SECOND;

  // ── The portal's language ────────────────────────────────────────────────

  // The Pod's own words in each of the portal's languages (the same 13 as
  // Ellivien's Interface language menu). Written by Claude; corrections
  // from native speakers are welcome. {name} marks a value filled in.
  const STRINGS = Object.freeze({
    en: Object.freeze({
      engineOpenai: "OpenAI",
      engineAzure: "Azure",
      engineLocal: "Local model",
      whoOpenai: "OpenAI",
      whoAzure: "Azure",
      whoLocal: "The local model",
      whoEngine: "The engine",
      styleAll: "All at once",
      styleWritten: "As it's written",
      speedLock: "Speed test mode is on, so replies stream.",
      errNoServer: "The portal couldn't reach its server. Check your connection and try again.",
      errGeneric: "Sorry, something went wrong. Check the console for details.",
      errSignedOut: "You've been signed out. Reload the page and enter the portal password again.",
      errCutOff: "The reply was cut off before any words arrived. Please try again.",
      errEmpty: "{who} sent back an empty reply. Please try again.",
      errBusy: "{who} is busy right now. Wait a moment and try again.",
      errProvider: "{who} couldn't answer: {detail}",
      errHttp: "Something went wrong (HTTP {status}). Try again in a moment.",
      errUnreachable: "{who} couldn't be reached. Try again in a moment.",
      errTimeout: "The reply took longer than Netlify's 60-second limit, so it was stopped. Please try again.",
      headingAzureFlex: "Flex on Azure",
      azureFlexNote: "50% cheaper, but replies are slower and Flex is sometimes busy. You're asked before any retry. Leave off for Standard.",
      azureFlexUnavailable: "Flex on Azure isn't offered right now, so messages to Azure won't be sent while it's on. Turn it off to use Standard.",
      errFlexBusy: "Flex is busy right now. This attempt was free. Try again in a moment.",
      errFlexCancelled: "Cancelled. This Flex attempt was free.",
      errFlexStillBusy: "Flex is still busy. No charge for these attempts. Try later.",
      errOpenaiFlexUnsupported: "This portal's OpenAI model can't use Flex, so nothing was sent. Turn off “Use Flex processing” to use Standard.",
      errAzureFlexUnsupported: "Flex on Azure isn't turned on for this portal, so nothing was sent. Turn Flex on Azure off to use Standard.",
      errAzureFlexRefused: "Azure turned down Flex for this deployment, so nothing was charged. Flex on Azure needs GPT-5.6 Sol on a Global Standard deployment. Turn Flex on Azure off to use Standard.",
      errTimeoutFlex: "The Flex reply took too long, so it was stopped. You may still be charged for it. Check your usage before resending.",
      errCutOffFlex: "The Flex reply was cut off before any words arrived. You may still be charged for it. Check your usage before resending.",
      errUnreachableFlex: "{who} couldn't be reached during a Flex reply. You may still be charged for it. Check your usage before resending.",
      errLocalUnreachable: "The local model isn't answering right now. The computer running it may be asleep, or its model server may be off. Wake it and try again, or choose another engine.",
      errNotConfigured: "{who} is chosen, but it isn't set up yet (missing {missing}). Add those settings in Netlify, or choose another engine.",
      errLocalDisabled: "The local model is chosen, but it is turned off (LOCAL_MODEL_ENABLED). Turn it on, or choose another engine.",
      errLabEngineUnknown: "The Lab couldn't check which engine to use. Try again in a moment.",
      errEngineNeedsPassword: "Switching engines in Settings needs the Password + KV version of the portal. In the basic version, set ESCAPE_POD_ENGINE in Netlify.",
      errEngineStore: "Saving an engine choice needs CLOUDFLARE_SYNC_WORKER_URL and CLOUDFLARE_SYNC_TOKEN in Netlify.",
      errEngineSave: "The engine choice couldn't be saved. Nothing was changed.",
      errLocalCheck: "Couldn't check the local model.",
      nothingChanged: "Nothing changed. {error}",
      noteStopped: "This reply stopped partway. {error}",
      noteCutOff: "This reply was cut off before it finished. The words above are kept.",
      speedFirst: "First word {s}",
      speedNoFirst: "No first word",
      speedDone: "done {s}",
      speedStoppedAfter: "stopped after {s}",
      speedCutAfter: "cut off after {s}",
      speedDropped: "older messages dropped",
      speedLocal: "Local model: {parts}",
      speedRead: "read {s} ({fresh} new, {cached} cached)",
      speedWrote: "wrote {s} ({n} tokens)",
      speedWroteRate: "wrote {s} ({n} tokens, {rate}/s)",
      headingEngine: "Engine",
      headingReplies: "Replies",
      headingLabEngine: "Lab engine",
      headingSpeed: "Speed test mode",
      headingLabPrompt: "Lab prompt",
      headingLocal: "Local model",
      headingChatWindow: "Chat window",
      headingChatWindowLocal: "Chat window (local model)",
      windowKeep: "At least this many of your messages stay",
      windowDrop: "Older messages drop off this many at a time",
      windowHelp: "The start of the chat stays the same between drops, so the local model reuses what it already read. Takes the place of Context window while the local model answers.",
      windowOther: "With this engine, the Lab uses the Context window setting below, like your main chats.",
      off: "Off",
      on: "On",
      editLabPrompt: "Edit the Lab prompt",
      checkLocal: "Check the local model",
      checking: "Checking…",
      exportSpeed: "Export this chat's speed tests",
      goToLab: "Go to the Lab",
      backToMain: "Back to main chats",
      labBadge: "Lab",
      newLabThread: "New Lab thread",
      labSettings: "Lab settings",
      notSetUpTitle: "Not set up on this portal yet",
      checkingEngines: "Checking which engines are set up…",
      saving: "Saving…",
      labNoSwitch: "The Lab uses the portal's engine here. Its own engine choice needs the Password + KV version of the portal.",
      mainNoSwitch: "Set by ESCAPE_POD_ENGINE. Switching here needs the Password + KV version of the portal.",
      labChoice: "The Lab's choice, saved on this device. Your main chats keep theirs.",
      mainChoice: "Your choice is saved for every device.",
      warnStore: "CLOUDFLARE_SYNC_WORKER_URL and CLOUDFLARE_SYNC_TOKEN are needed to save an engine choice.",
      warnUnreadable: "The saved engine choice couldn't be read.",
      missingSome: "{name}: not set up yet (missing {missing})",
      missingNone: "{name}: not set up yet",
      missingOff: "{name}: turned off (LOCAL_MODEL_ENABLED)",
      speedNote: "Each reply shows how long it took, saved with the reply.",
      memfragsOffNote: "Lab replies are sent without MemFrags. Your main chats still use them.",
      promptRevision: "Lab prompt, revision {n}.",
      promptUsingMain: "Using your main companion prompt until you write a Lab prompt.",
      editorIntro: "Used for chats in the Lab instead of your companion prompt, so you can try changes without touching your main chats. It starts as a copy of your companion prompt. Saved in this browser; each save gets a new revision number, recorded with every Lab reply.",
      editorPlaceholder: "Write or paste the Lab prompt here…",
      editorCopy: "A copy of your companion prompt. Not saved as a Lab prompt yet.",
      saveLabPrompt: "Save Lab prompt",
      resetPrompt: "Reset to main prompt",
      confirmReset: "Confirm reset",
      cancel: "Cancel",
      resetDone: "Reset to your companion prompt · revision {n}.",
      resetEmpty: "Your companion prompt is empty, so there was nothing to copy.",
      stepAddress: "The address",
      stepKey: "The key check",
      stepServer: "The model server",
      stepCheck: "Check",
      chk_not_checked: "Not checked: an earlier step failed.",
      chk_local_off: "The local model is turned off (LOCAL_MODEL_ENABLED).",
      chk_settings_missing: "The local model settings are missing in Netlify ({missing}).",
      chk_no_answer: "No answer from {host}. The computer running the model may be asleep or offline, or its tunnel (such as Tailscale Funnel) may be off.",
      chk_answered: "{host} answered.",
      chk_key_refused: "The portal's key was refused. Check that LOCAL_MODEL_API_KEY in Netlify matches the key your proxy or model server expects.",
      chk_key_accepted: "The key was accepted.",
      chk_loading: "Running, but still loading the model. Try again in a minute.",
      chk_tunnel_open: "Something answered at the address, so the tunnel is open.",
      chk_nothing_behind: "Nothing answered behind it. Check that your proxy (such as Caddy) and the model server (such as llama.cpp) are both running.",
      chk_ready: "Ready. Loaded: {models}.",
      chk_ready_no_name: "Ready (no model name reported).",
      chk_unclear: "Unclear.",
      chk_unexpected: "Unexpected answer (status {status}{error})."
    }),
    es: Object.freeze({
      engineOpenai: "OpenAI",
      engineAzure: "Azure",
      engineLocal: "Modelo local",
      whoOpenai: "OpenAI",
      whoAzure: "Azure",
      whoLocal: "El modelo local",
      whoEngine: "El motor",
      styleAll: "Todo de una vez",
      styleWritten: "Mientras se escribe",
      speedLock: "El modo de prueba de velocidad está activado, así que las respuestas se muestran mientras se escriben.",
      errNoServer: "El portal no pudo conectar con su servidor. Revisa tu conexión e inténtalo de nuevo.",
      errGeneric: "Lo siento, algo salió mal. Revisa la consola para ver los detalles.",
      errSignedOut: "Se cerró tu sesión. Recarga la página y vuelve a escribir la contraseña del portal.",
      errCutOff: "La respuesta se cortó antes de que llegara ninguna palabra. Inténtalo de nuevo.",
      errEmpty: "{who} devolvió una respuesta vacía. Inténtalo de nuevo.",
      errBusy: "{who} está ocupado ahora mismo. Espera un momento e inténtalo de nuevo.",
      errProvider: "{who} no pudo responder: {detail}",
      errHttp: "Algo salió mal (HTTP {status}). Inténtalo de nuevo en un momento.",
      errUnreachable: "No se pudo conectar con {who}. Inténtalo de nuevo en un momento.",
      errTimeout: "La respuesta tardó más que el límite de 60 segundos de Netlify, así que se detuvo. Inténtalo de nuevo.",
      headingAzureFlex: "Flex en Azure",
      azureFlexNote: "Un 50 % más barato, pero las respuestas son más lentas y Flex a veces está ocupado. Se te pregunta antes de cualquier reintento. Déjalo desactivado para usar Standard.",
      azureFlexUnavailable: "Flex en Azure no está disponible ahora, así que los mensajes a Azure no se enviarán mientras esté activado. Desactívalo para usar Standard.",
      errFlexBusy: "Flex está ocupado ahora mismo. Este intento fue gratis. Inténtalo de nuevo en un momento.",
      errFlexCancelled: "Cancelado. Este intento con Flex fue gratis.",
      errFlexStillBusy: "Flex sigue ocupado. Estos intentos no tienen coste. Inténtalo más tarde.",
      errOpenaiFlexUnsupported: "El modelo de OpenAI de este portal no puede usar Flex, así que no se envió nada. Desactiva “Use Flex processing” para usar Standard.",
      errAzureFlexUnsupported: "Flex en Azure no está activado en este portal, así que no se envió nada. Desactiva Flex en Azure para usar Standard.",
      errAzureFlexRefused: "Azure rechazó Flex para esta implementación, así que no se cobró nada. Flex en Azure necesita GPT-5.6 Sol en una implementación Global Standard. Desactiva Flex en Azure para usar Standard.",
      errTimeoutFlex: "La respuesta con Flex tardó demasiado, así que se detuvo. Puede que aun así se te cobre. Revisa tu consumo antes de volver a enviarla.",
      errCutOffFlex: "La respuesta con Flex se cortó antes de que llegara ninguna palabra. Puede que aun así se te cobre. Revisa tu consumo antes de volver a enviarla.",
      errUnreachableFlex: "No se pudo contactar con {who} durante una respuesta con Flex. Puede que aun así se te cobre. Revisa tu consumo antes de volver a enviarla.",
      errLocalUnreachable: "El modelo local no responde ahora mismo. Puede que el ordenador donde se ejecuta esté en reposo o que su servidor del modelo esté apagado. Despiértalo e inténtalo de nuevo, o elige otro motor.",
      errNotConfigured: "{who} está elegido, pero aún no está configurado (falta {missing}). Añade esos ajustes en Netlify o elige otro motor.",
      errLocalDisabled: "El modelo local está elegido, pero está desactivado (LOCAL_MODEL_ENABLED). Actívalo o elige otro motor.",
      errLabEngineUnknown: "El Laboratorio no pudo comprobar qué motor usar. Inténtalo de nuevo en un momento.",
      errEngineNeedsPassword: "Cambiar de motor en los ajustes requiere la versión Password + KV del portal. En la versión básica, configura ESCAPE_POD_ENGINE en Netlify.",
      errEngineStore: "Guardar la elección de motor requiere CLOUDFLARE_SYNC_WORKER_URL y CLOUDFLARE_SYNC_TOKEN en Netlify.",
      errEngineSave: "No se pudo guardar la elección de motor. No se cambió nada.",
      errLocalCheck: "No se pudo comprobar el modelo local.",
      nothingChanged: "No se cambió nada. {error}",
      noteStopped: "Esta respuesta se detuvo a medias. {error}",
      noteCutOff: "Esta respuesta se cortó antes de terminar. Las palabras de arriba se conservan.",
      speedFirst: "Primera palabra {s}",
      speedNoFirst: "Sin primera palabra",
      speedDone: "terminada {s}",
      speedStoppedAfter: "detenida tras {s}",
      speedCutAfter: "cortada tras {s}",
      speedDropped: "mensajes antiguos quitados",
      speedLocal: "Modelo local: {parts}",
      speedRead: "leyó {s} ({fresh} nuevos, {cached} en caché)",
      speedWrote: "escribió {s} ({n} tokens)",
      speedWroteRate: "escribió {s} ({n} tokens, {rate}/s)",
      headingEngine: "Motor",
      headingReplies: "Respuestas",
      headingLabEngine: "Motor del Laboratorio",
      headingSpeed: "Modo de prueba de velocidad",
      headingLabPrompt: "Prompt del Laboratorio",
      headingLocal: "Modelo local",
      headingChatWindow: "Ventana del chat",
      headingChatWindowLocal: "Ventana del chat (modelo local)",
      windowKeep: "Se quedan al menos estos mensajes tuyos",
      windowDrop: "Los mensajes antiguos se quitan de tantos en tantos",
      windowHelp: "El inicio del chat no cambia entre una tanda y otra, así que el modelo local reutiliza lo que ya leyó. Sustituye a Ventana de contexto mientras responde el modelo local.",
      windowOther: "Con este motor, el Laboratorio usa el ajuste Ventana de contexto de abajo, como tus chats principales.",
      off: "Desactivado",
      on: "Activado",
      editLabPrompt: "Editar el prompt del Laboratorio",
      checkLocal: "Comprobar el modelo local",
      checking: "Comprobando…",
      exportSpeed: "Exportar las pruebas de velocidad de este chat",
      goToLab: "Ir al Laboratorio",
      backToMain: "Volver a los chats principales",
      labBadge: "Lab",
      newLabThread: "Nueva conversación del Laboratorio",
      labSettings: "Ajustes del Laboratorio",
      notSetUpTitle: "Aún no está configurado en este portal",
      checkingEngines: "Comprobando qué motores están configurados…",
      saving: "Guardando…",
      labNoSwitch: "Aquí el Laboratorio usa el motor del portal. Tener su propio motor requiere la versión Password + KV del portal.",
      mainNoSwitch: "Lo define ESCAPE_POD_ENGINE. Cambiarlo aquí requiere la versión Password + KV del portal.",
      labChoice: "La elección del Laboratorio, guardada en este dispositivo. Tus chats principales mantienen la suya.",
      mainChoice: "Tu elección se guarda para todos los dispositivos.",
      warnStore: "Se necesitan CLOUDFLARE_SYNC_WORKER_URL y CLOUDFLARE_SYNC_TOKEN para guardar la elección de motor.",
      warnUnreadable: "No se pudo leer la elección de motor guardada.",
      missingSome: "{name}: aún no está configurado (falta {missing})",
      missingNone: "{name}: aún no está configurado",
      missingOff: "{name}: desactivado (LOCAL_MODEL_ENABLED)",
      speedNote: "Cada respuesta muestra cuánto tardó, guardado con la respuesta.",
      memfragsOffNote: "Las respuestas del Laboratorio se envían sin MemFrags. Tus chats principales los siguen usando.",
      promptRevision: "Prompt del Laboratorio, revisión {n}.",
      promptUsingMain: "Se usa tu prompt de compañía principal hasta que escribas un prompt del Laboratorio.",
      editorIntro: "Se usa en los chats del Laboratorio en lugar de tu prompt de compañía, para que pruebes cambios sin tocar tus chats principales. Empieza como una copia de tu prompt de compañía. Se guarda en este navegador; cada vez que guardas recibe un nuevo número de revisión, que se anota con cada respuesta del Laboratorio.",
      editorPlaceholder: "Escribe o pega aquí el prompt del Laboratorio…",
      editorCopy: "Una copia de tu prompt de compañía. Aún no se ha guardado como prompt del Laboratorio.",
      saveLabPrompt: "Guardar prompt del Laboratorio",
      resetPrompt: "Restablecer al prompt principal",
      confirmReset: "Confirmar",
      cancel: "Cancelar",
      resetDone: "Restablecido a tu prompt de compañía · revisión {n}.",
      resetEmpty: "Tu prompt de compañía está vacío, así que no había nada que copiar.",
      stepAddress: "La dirección",
      stepKey: "La clave",
      stepServer: "El servidor del modelo",
      stepCheck: "Comprobación",
      chk_not_checked: "Sin comprobar: falló un paso anterior.",
      chk_local_off: "El modelo local está desactivado (LOCAL_MODEL_ENABLED).",
      chk_settings_missing: "Faltan los ajustes del modelo local en Netlify ({missing}).",
      chk_no_answer: "{host} no responde. Puede que el ordenador del modelo esté en reposo o sin conexión, o que su túnel (como Tailscale Funnel) esté apagado.",
      chk_answered: "{host} respondió.",
      chk_key_refused: "Se rechazó la clave del portal. Comprueba que LOCAL_MODEL_API_KEY en Netlify coincide con la clave que espera tu proxy o servidor del modelo.",
      chk_key_accepted: "Se aceptó la clave.",
      chk_loading: "Funciona, pero aún está cargando el modelo. Inténtalo de nuevo en un minuto.",
      chk_tunnel_open: "Algo respondió en la dirección, así que el túnel está abierto.",
      chk_nothing_behind: "Nada respondió detrás. Comprueba que tu proxy (como Caddy) y el servidor del modelo (como llama.cpp) estén funcionando.",
      chk_ready: "Listo. Cargado: {models}.",
      chk_ready_no_name: "Listo (no indicó el nombre del modelo).",
      chk_unclear: "No está claro.",
      chk_unexpected: "Respuesta inesperada (estado {status}{error})."
    }),
    fr: Object.freeze({
      engineOpenai: "OpenAI",
      engineAzure: "Azure",
      engineLocal: "Modèle local",
      whoOpenai: "OpenAI",
      whoAzure: "Azure",
      whoLocal: "Le modèle local",
      whoEngine: "Le moteur",
      styleAll: "D’un seul coup",
      styleWritten: "Au fil de l’écriture",
      speedLock: "Le mode test de vitesse est activé, donc les réponses s’affichent au fil de l’écriture.",
      errNoServer: "Le portail n’a pas pu joindre son serveur. Vérifiez votre connexion et réessayez.",
      errGeneric: "Désolé, un problème est survenu. Consultez la console pour plus de détails.",
      errSignedOut: "Vous avez été déconnecté. Rechargez la page et saisissez à nouveau le mot de passe du portail.",
      errCutOff: "La réponse a été coupée avant l’arrivée du moindre mot. Veuillez réessayer.",
      errEmpty: "{who} a renvoyé une réponse vide. Veuillez réessayer.",
      errBusy: "{who} est occupé pour le moment. Patientez un instant et réessayez.",
      errProvider: "{who} n’a pas pu répondre : {detail}",
      errHttp: "Un problème est survenu (HTTP {status}). Réessayez dans un instant.",
      errUnreachable: "Impossible de joindre {who}. Réessayez dans un instant.",
      errTimeout: "La réponse a dépassé la limite de 60 secondes de Netlify, elle a donc été arrêtée. Veuillez réessayer.",
      headingAzureFlex: "Flex sur Azure",
      azureFlexNote: "50 % moins cher, mais les réponses sont plus lentes et Flex est parfois occupé. On vous demande avant toute nouvelle tentative. Laissez désactivé pour Standard.",
      azureFlexUnavailable: "Flex sur Azure n’est pas proposé pour le moment : les messages vers Azure ne seront pas envoyés tant qu’il est activé. Désactivez-le pour utiliser Standard.",
      errFlexBusy: "Flex est occupé pour le moment. Cette tentative était gratuite. Réessayez dans un instant.",
      errFlexCancelled: "Annulé. Cette tentative Flex était gratuite.",
      errFlexStillBusy: "Flex est toujours occupé. Ces tentatives n’ont rien coûté. Réessayez plus tard.",
      errOpenaiFlexUnsupported: "Le modèle OpenAI de ce portail ne peut pas utiliser Flex, donc rien n’a été envoyé. Désactivez “Use Flex processing” pour utiliser Standard.",
      errAzureFlexUnsupported: "Flex sur Azure n’est pas activé pour ce portail, donc rien n’a été envoyé. Désactivez Flex sur Azure pour utiliser Standard.",
      errAzureFlexRefused: "Azure a refusé Flex pour ce déploiement, donc rien n’a été facturé. Flex sur Azure nécessite GPT-5.6 Sol sur un déploiement Global Standard. Désactivez Flex sur Azure pour utiliser Standard.",
      errTimeoutFlex: "La réponse Flex a pris trop de temps, elle a donc été arrêtée. Elle peut quand même vous être facturée. Vérifiez votre consommation avant de renvoyer.",
      errCutOffFlex: "La réponse Flex a été coupée avant l’arrivée du moindre mot. Elle peut quand même vous être facturée. Vérifiez votre consommation avant de renvoyer.",
      errUnreachableFlex: "Impossible de joindre {who} pendant une réponse Flex. Elle peut quand même vous être facturée. Vérifiez votre consommation avant de renvoyer.",
      errLocalUnreachable: "Le modèle local ne répond pas pour le moment. L’ordinateur qui l’exécute est peut-être en veille, ou son serveur de modèle est éteint. Réveillez-le et réessayez, ou choisissez un autre moteur.",
      errNotConfigured: "{who} est choisi, mais n’est pas encore configuré (il manque {missing}). Ajoutez ces réglages dans Netlify, ou choisissez un autre moteur.",
      errLocalDisabled: "Le modèle local est choisi, mais il est désactivé (LOCAL_MODEL_ENABLED). Activez-le, ou choisissez un autre moteur.",
      errLabEngineUnknown: "Le Labo n’a pas pu vérifier quel moteur utiliser. Réessayez dans un instant.",
      errEngineNeedsPassword: "Changer de moteur dans les réglages nécessite la version Password + KV du portail. Dans la version de base, définissez ESCAPE_POD_ENGINE dans Netlify.",
      errEngineStore: "Enregistrer un choix de moteur nécessite CLOUDFLARE_SYNC_WORKER_URL et CLOUDFLARE_SYNC_TOKEN dans Netlify.",
      errEngineSave: "Le choix de moteur n’a pas pu être enregistré. Rien n’a changé.",
      errLocalCheck: "Impossible de vérifier le modèle local.",
      nothingChanged: "Rien n’a changé. {error}",
      noteStopped: "Cette réponse s’est arrêtée en cours de route. {error}",
      noteCutOff: "Cette réponse a été coupée avant la fin. Les mots ci-dessus sont conservés.",
      speedFirst: "Premier mot {s}",
      speedNoFirst: "Aucun premier mot",
      speedDone: "terminé {s}",
      speedStoppedAfter: "arrêté après {s}",
      speedCutAfter: "coupé après {s}",
      speedDropped: "anciens messages retirés",
      speedLocal: "Modèle local : {parts}",
      speedRead: "lecture {s} ({fresh} nouveaux, {cached} en cache)",
      speedWrote: "écriture {s} ({n} tokens)",
      speedWroteRate: "écriture {s} ({n} tokens, {rate}/s)",
      headingEngine: "Moteur",
      headingReplies: "Réponses",
      headingLabEngine: "Moteur du Labo",
      headingSpeed: "Mode test de vitesse",
      headingLabPrompt: "Prompt du Labo",
      headingLocal: "Modèle local",
      headingChatWindow: "Fenêtre du chat",
      headingChatWindowLocal: "Fenêtre du chat (modèle local)",
      windowKeep: "Au moins ce nombre de vos messages reste",
      windowDrop: "Les anciens messages partent par paquets de",
      windowHelp: "Le début du chat reste identique entre deux retraits, donc le modèle local réutilise ce qu’il a déjà lu. Remplace Fenêtre de contexte pendant que le modèle local répond.",
      windowOther: "Avec ce moteur, le Labo utilise le réglage Fenêtre de contexte ci-dessous, comme vos chats principaux.",
      off: "Désactivé",
      on: "Activé",
      editLabPrompt: "Modifier le prompt du Labo",
      checkLocal: "Vérifier le modèle local",
      checking: "Vérification…",
      exportSpeed: "Exporter les tests de vitesse de ce chat",
      goToLab: "Aller au Labo",
      backToMain: "Retour aux chats principaux",
      labBadge: "Labo",
      newLabThread: "Nouvelle conversation du Labo",
      labSettings: "Réglages du Labo",
      notSetUpTitle: "Pas encore configuré sur ce portail",
      checkingEngines: "Vérification des moteurs configurés…",
      saving: "Enregistrement…",
      labNoSwitch: "Ici, le Labo utilise le moteur du portail. Avoir son propre moteur nécessite la version Password + KV du portail.",
      mainNoSwitch: "Défini par ESCAPE_POD_ENGINE. Le changer ici nécessite la version Password + KV du portail.",
      labChoice: "Le choix du Labo, enregistré sur cet appareil. Vos chats principaux gardent le leur.",
      mainChoice: "Votre choix est enregistré pour tous les appareils.",
      warnStore: "CLOUDFLARE_SYNC_WORKER_URL et CLOUDFLARE_SYNC_TOKEN sont nécessaires pour enregistrer un choix de moteur.",
      warnUnreadable: "Le choix de moteur enregistré n’a pas pu être lu.",
      missingSome: "{name} : pas encore configuré (il manque {missing})",
      missingNone: "{name} : pas encore configuré",
      missingOff: "{name} : désactivé (LOCAL_MODEL_ENABLED)",
      speedNote: "Chaque réponse indique combien de temps elle a pris, enregistré avec la réponse.",
      memfragsOffNote: "Les réponses du Labo sont envoyées sans MemFrags. Vos chats principaux les utilisent toujours.",
      promptRevision: "Prompt du Labo, révision {n}.",
      promptUsingMain: "Votre prompt de compagnon principal est utilisé tant que vous n’avez pas écrit de prompt du Labo.",
      editorIntro: "Utilisé pour les chats du Labo à la place de votre prompt de compagnon, pour tester des changements sans toucher à vos chats principaux. Il commence comme une copie de votre prompt de compagnon. Enregistré dans ce navigateur ; chaque enregistrement reçoit un nouveau numéro de révision, noté avec chaque réponse du Labo.",
      editorPlaceholder: "Écrivez ou collez le prompt du Labo ici…",
      editorCopy: "Une copie de votre prompt de compagnon. Pas encore enregistrée comme prompt du Labo.",
      saveLabPrompt: "Enregistrer le prompt du Labo",
      resetPrompt: "Revenir au prompt principal",
      confirmReset: "Confirmer",
      cancel: "Annuler",
      resetDone: "Revenu à votre prompt de compagnon · révision {n}.",
      resetEmpty: "Votre prompt de compagnon est vide, il n’y avait donc rien à copier.",
      stepAddress: "L’adresse",
      stepKey: "La clé",
      stepServer: "Le serveur du modèle",
      stepCheck: "Vérification",
      chk_not_checked: "Non vérifié : une étape précédente a échoué.",
      chk_local_off: "Le modèle local est désactivé (LOCAL_MODEL_ENABLED).",
      chk_settings_missing: "Les réglages du modèle local manquent dans Netlify ({missing}).",
      chk_no_answer: "Aucune réponse de {host}. L’ordinateur du modèle est peut-être en veille ou hors ligne, ou son tunnel (comme Tailscale Funnel) est désactivé.",
      chk_answered: "{host} a répondu.",
      chk_key_refused: "La clé du portail a été refusée. Vérifiez que LOCAL_MODEL_API_KEY dans Netlify correspond à la clé attendue par votre proxy ou votre serveur de modèle.",
      chk_key_accepted: "La clé a été acceptée.",
      chk_loading: "En marche, mais le modèle est encore en cours de chargement. Réessayez dans une minute.",
      chk_tunnel_open: "Quelque chose a répondu à l’adresse, donc le tunnel est ouvert.",
      chk_nothing_behind: "Rien n’a répondu derrière. Vérifiez que votre proxy (comme Caddy) et le serveur du modèle (comme llama.cpp) tournent tous les deux.",
      chk_ready: "Prêt. Chargé : {models}.",
      chk_ready_no_name: "Prêt (aucun nom de modèle indiqué).",
      chk_unclear: "Pas clair.",
      chk_unexpected: "Réponse inattendue (statut {status}{error})."
    }),
    pt: Object.freeze({
      engineOpenai: "OpenAI",
      engineAzure: "Azure",
      engineLocal: "Modelo local",
      whoOpenai: "OpenAI",
      whoAzure: "Azure",
      whoLocal: "O modelo local",
      whoEngine: "O motor",
      styleAll: "Tudo de uma vez",
      styleWritten: "À medida que é escrita",
      speedLock: "O modo de teste de velocidade está ativo, por isso as respostas aparecem à medida que são escritas.",
      errNoServer: "O portal não conseguiu ligar-se ao servidor. Verifique a ligação e tente novamente.",
      errGeneric: "Desculpe, algo correu mal. Veja a consola para mais detalhes.",
      errSignedOut: "A sua sessão terminou. Recarregue a página e introduza novamente a palavra-passe do portal.",
      errCutOff: "A resposta foi cortada antes de chegar qualquer palavra. Tente novamente.",
      errEmpty: "{who} devolveu uma resposta vazia. Tente novamente.",
      errBusy: "{who} está ocupado neste momento. Aguarde um pouco e tente novamente.",
      errProvider: "{who} não conseguiu responder: {detail}",
      errHttp: "Algo correu mal (HTTP {status}). Tente novamente daqui a pouco.",
      errUnreachable: "Não foi possível contactar {who}. Tente novamente daqui a pouco.",
      errTimeout: "A resposta demorou mais do que o limite de 60 segundos da Netlify, por isso foi parada. Tente novamente.",
      headingAzureFlex: "Flex no Azure",
      azureFlexNote: "50% mais barato, mas as respostas são mais lentas e o Flex às vezes está ocupado. Você é perguntado antes de qualquer nova tentativa. Deixe desligado para usar o Standard.",
      azureFlexUnavailable: "O Flex no Azure não está disponível agora, então as mensagens para o Azure não serão enviadas enquanto ele estiver ligado. Desligue-o para usar o Standard.",
      errFlexBusy: "O Flex está ocupado agora. Esta tentativa foi gratuita. Tente novamente daqui a pouco.",
      errFlexCancelled: "Cancelado. Esta tentativa com Flex foi gratuita.",
      errFlexStillBusy: "O Flex continua ocupado. Estas tentativas não foram cobradas. Tente mais tarde.",
      errOpenaiFlexUnsupported: "O modelo da OpenAI deste portal não pode usar o Flex, então nada foi enviado. Desligue “Use Flex processing” para usar o Standard.",
      errAzureFlexUnsupported: "O Flex no Azure não está ativado neste portal, então nada foi enviado. Desligue o Flex no Azure para usar o Standard.",
      errAzureFlexRefused: "O Azure recusou o Flex para esta implantação, então nada foi cobrado. O Flex no Azure precisa do GPT-5.6 Sol numa implantação Global Standard. Desligue o Flex no Azure para usar o Standard.",
      errTimeoutFlex: "A resposta com Flex demorou demais, por isso foi parada. Ainda pode ser cobrada. Verifique seu uso antes de reenviar.",
      errCutOffFlex: "A resposta com Flex foi cortada antes de chegar qualquer palavra. Ainda pode ser cobrada. Verifique seu uso antes de reenviar.",
      errUnreachableFlex: "Não foi possível contatar {who} durante uma resposta com Flex. Ainda pode ser cobrada. Verifique seu uso antes de reenviar.",
      errLocalUnreachable: "O modelo local não está a responder neste momento. O computador que o executa pode estar em suspensão, ou o servidor do modelo pode estar desligado. Acorde-o e tente novamente, ou escolha outro motor.",
      errNotConfigured: "{who} está escolhido, mas ainda não está configurado (falta {missing}). Adicione essas definições na Netlify ou escolha outro motor.",
      errLocalDisabled: "O modelo local está escolhido, mas está desligado (LOCAL_MODEL_ENABLED). Ligue-o ou escolha outro motor.",
      errLabEngineUnknown: "O Laboratório não conseguiu verificar que motor usar. Tente novamente daqui a pouco.",
      errEngineNeedsPassword: "Mudar de motor nas definições requer a versão Password + KV do portal. Na versão básica, defina ESCAPE_POD_ENGINE na Netlify.",
      errEngineStore: "Guardar a escolha de motor requer CLOUDFLARE_SYNC_WORKER_URL e CLOUDFLARE_SYNC_TOKEN na Netlify.",
      errEngineSave: "Não foi possível guardar a escolha de motor. Nada foi alterado.",
      errLocalCheck: "Não foi possível verificar o modelo local.",
      nothingChanged: "Nada foi alterado. {error}",
      noteStopped: "Esta resposta parou a meio. {error}",
      noteCutOff: "Esta resposta foi cortada antes de terminar. As palavras acima foram mantidas.",
      speedFirst: "Primeira palavra {s}",
      speedNoFirst: "Sem primeira palavra",
      speedDone: "concluída {s}",
      speedStoppedAfter: "parou após {s}",
      speedCutAfter: "cortada após {s}",
      speedDropped: "mensagens antigas retiradas",
      speedLocal: "Modelo local: {parts}",
      speedRead: "leu {s} ({fresh} novos, {cached} em cache)",
      speedWrote: "escreveu {s} ({n} tokens)",
      speedWroteRate: "escreveu {s} ({n} tokens, {rate}/s)",
      headingEngine: "Motor",
      headingReplies: "Respostas",
      headingLabEngine: "Motor do Laboratório",
      headingSpeed: "Modo de teste de velocidade",
      headingLabPrompt: "Prompt do Laboratório",
      headingLocal: "Modelo local",
      headingChatWindow: "Janela da conversa",
      headingChatWindowLocal: "Janela da conversa (modelo local)",
      windowKeep: "Ficam pelo menos estas mensagens suas",
      windowDrop: "As mensagens antigas saem neste número de cada vez",
      windowHelp: "O início da conversa mantém-se igual entre cada saída, por isso o modelo local reutiliza o que já leu. Substitui a Janela de contexto enquanto o modelo local responde.",
      windowOther: "Com este motor, o Laboratório usa a definição Janela de contexto abaixo, tal como as suas conversas principais.",
      off: "Desligado",
      on: "Ligado",
      editLabPrompt: "Editar o prompt do Laboratório",
      checkLocal: "Verificar o modelo local",
      checking: "A verificar…",
      exportSpeed: "Exportar os testes de velocidade desta conversa",
      goToLab: "Ir para o Laboratório",
      backToMain: "Voltar às conversas principais",
      labBadge: "Lab",
      newLabThread: "Nova conversa do Laboratório",
      labSettings: "Definições do Laboratório",
      notSetUpTitle: "Ainda não está configurado neste portal",
      checkingEngines: "A verificar que motores estão configurados…",
      saving: "A guardar…",
      labNoSwitch: "Aqui o Laboratório usa o motor do portal. Ter um motor próprio requer a versão Password + KV do portal.",
      mainNoSwitch: "Definido por ESCAPE_POD_ENGINE. Mudar aqui requer a versão Password + KV do portal.",
      labChoice: "A escolha do Laboratório, guardada neste dispositivo. As suas conversas principais mantêm a delas.",
      mainChoice: "A sua escolha fica guardada para todos os dispositivos.",
      warnStore: "São necessários CLOUDFLARE_SYNC_WORKER_URL e CLOUDFLARE_SYNC_TOKEN para guardar a escolha de motor.",
      warnUnreadable: "Não foi possível ler a escolha de motor guardada.",
      missingSome: "{name}: ainda não configurado (falta {missing})",
      missingNone: "{name}: ainda não configurado",
      missingOff: "{name}: desligado (LOCAL_MODEL_ENABLED)",
      speedNote: "Cada resposta mostra quanto tempo demorou, guardado com a resposta.",
      memfragsOffNote: "As respostas do Laboratório são enviadas sem MemFrags. As suas conversas principais continuam a usá-los.",
      promptRevision: "Prompt do Laboratório, revisão {n}.",
      promptUsingMain: "É usado o seu prompt de companhia principal até escrever um prompt do Laboratório.",
      editorIntro: "Usado nas conversas do Laboratório em vez do seu prompt de companhia, para experimentar alterações sem mexer nas conversas principais. Começa como uma cópia do seu prompt de companhia. Guardado neste navegador; cada gravação recebe um novo número de revisão, registado com cada resposta do Laboratório.",
      editorPlaceholder: "Escreva ou cole aqui o prompt do Laboratório…",
      editorCopy: "Uma cópia do seu prompt de companhia. Ainda não guardada como prompt do Laboratório.",
      saveLabPrompt: "Guardar prompt do Laboratório",
      resetPrompt: "Repor o prompt principal",
      confirmReset: "Confirmar",
      cancel: "Cancelar",
      resetDone: "Reposto o seu prompt de companhia · revisão {n}.",
      resetEmpty: "O seu prompt de companhia está vazio, por isso não havia nada para copiar.",
      stepAddress: "O endereço",
      stepKey: "A chave",
      stepServer: "O servidor do modelo",
      stepCheck: "Verificação",
      chk_not_checked: "Não verificado: um passo anterior falhou.",
      chk_local_off: "O modelo local está desligado (LOCAL_MODEL_ENABLED).",
      chk_settings_missing: "Faltam as definições do modelo local na Netlify ({missing}).",
      chk_no_answer: "Sem resposta de {host}. O computador do modelo pode estar em suspensão ou offline, ou o túnel (como o Tailscale Funnel) pode estar desligado.",
      chk_answered: "{host} respondeu.",
      chk_key_refused: "A chave do portal foi recusada. Verifique se LOCAL_MODEL_API_KEY na Netlify corresponde à chave que o seu proxy ou servidor do modelo espera.",
      chk_key_accepted: "A chave foi aceite.",
      chk_loading: "A funcionar, mas ainda a carregar o modelo. Tente novamente daqui a um minuto.",
      chk_tunnel_open: "Algo respondeu no endereço, por isso o túnel está aberto.",
      chk_nothing_behind: "Nada respondeu por trás. Verifique se o seu proxy (como o Caddy) e o servidor do modelo (como o llama.cpp) estão ambos a funcionar.",
      chk_ready: "Pronto. Carregado: {models}.",
      chk_ready_no_name: "Pronto (sem nome de modelo indicado).",
      chk_unclear: "Pouco claro.",
      chk_unexpected: "Resposta inesperada (estado {status}{error})."
    }),
    de: Object.freeze({
      engineOpenai: "OpenAI",
      engineAzure: "Azure",
      engineLocal: "Lokales Modell",
      whoOpenai: "OpenAI",
      whoAzure: "Azure",
      whoLocal: "Das lokale Modell",
      whoEngine: "Die Engine",
      styleAll: "Alles auf einmal",
      styleWritten: "Während es geschrieben wird",
      speedLock: "Der Geschwindigkeitstest ist an, deshalb erscheinen Antworten, während sie geschrieben werden.",
      errNoServer: "Das Portal konnte seinen Server nicht erreichen. Prüfe deine Verbindung und versuche es noch einmal.",
      errGeneric: "Entschuldigung, etwas ist schiefgelaufen. Details stehen in der Konsole.",
      errSignedOut: "Du wurdest abgemeldet. Lade die Seite neu und gib das Portal-Passwort noch einmal ein.",
      errCutOff: "Die Antwort wurde abgebrochen, bevor ein Wort ankam. Bitte versuche es noch einmal.",
      errEmpty: "{who} hat eine leere Antwort zurückgegeben. Bitte versuche es noch einmal.",
      errBusy: "{who} ist gerade ausgelastet. Warte kurz und versuche es noch einmal.",
      errProvider: "{who} konnte nicht antworten: {detail}",
      errHttp: "Etwas ist schiefgelaufen (HTTP {status}). Versuche es gleich noch einmal.",
      errUnreachable: "{who} war nicht erreichbar. Versuche es gleich noch einmal.",
      errTimeout: "Die Antwort hat länger als Netlifys Grenze von 60 Sekunden gedauert und wurde deshalb gestoppt. Bitte versuche es noch einmal.",
      headingAzureFlex: "Flex auf Azure",
      azureFlexNote: "50 % günstiger, aber Antworten dauern länger und Flex ist manchmal ausgelastet. Vor jedem neuen Versuch wirst du gefragt. Lass es aus, um Standard zu nutzen.",
      azureFlexUnavailable: "Flex auf Azure wird gerade nicht angeboten, deshalb werden Nachrichten an Azure nicht gesendet, solange es an ist. Schalte es aus, um Standard zu nutzen.",
      errFlexBusy: "Flex ist gerade ausgelastet. Dieser Versuch war kostenlos. Versuche es gleich noch einmal.",
      errFlexCancelled: "Abgebrochen. Dieser Flex-Versuch war kostenlos.",
      errFlexStillBusy: "Flex ist immer noch ausgelastet. Diese Versuche haben nichts gekostet. Versuche es später noch einmal.",
      errOpenaiFlexUnsupported: "Das OpenAI-Modell dieses Portals kann Flex nicht nutzen, deshalb wurde nichts gesendet. Schalte “Use Flex processing” aus, um Standard zu nutzen.",
      errAzureFlexUnsupported: "Flex auf Azure ist für dieses Portal nicht eingeschaltet, deshalb wurde nichts gesendet. Schalte Flex auf Azure aus, um Standard zu nutzen.",
      errAzureFlexRefused: "Azure hat Flex für diese Bereitstellung abgelehnt, deshalb wurde nichts berechnet. Flex auf Azure braucht GPT-5.6 Sol in einer Global-Standard-Bereitstellung. Schalte Flex auf Azure aus, um Standard zu nutzen.",
      errTimeoutFlex: "Die Flex-Antwort hat zu lange gedauert und wurde deshalb gestoppt. Sie kann trotzdem berechnet werden. Prüfe deinen Verbrauch, bevor du erneut sendest.",
      errCutOffFlex: "Die Flex-Antwort wurde abgebrochen, bevor ein Wort ankam. Sie kann trotzdem berechnet werden. Prüfe deinen Verbrauch, bevor du erneut sendest.",
      errUnreachableFlex: "{who} war während einer Flex-Antwort nicht erreichbar. Sie kann trotzdem berechnet werden. Prüfe deinen Verbrauch, bevor du erneut sendest.",
      errLocalUnreachable: "Das lokale Modell antwortet gerade nicht. Der Computer, auf dem es läuft, schläft vielleicht, oder sein Modellserver ist aus. Wecke ihn und versuche es noch einmal, oder wähle eine andere Engine.",
      errNotConfigured: "{who} ist gewählt, aber noch nicht eingerichtet (es fehlt {missing}). Füge diese Einstellungen in Netlify hinzu oder wähle eine andere Engine.",
      errLocalDisabled: "Das lokale Modell ist gewählt, aber ausgeschaltet (LOCAL_MODEL_ENABLED). Schalte es ein oder wähle eine andere Engine.",
      errLabEngineUnknown: "Das Labor konnte nicht prüfen, welche Engine es nutzen soll. Versuche es gleich noch einmal.",
      errEngineNeedsPassword: "Zum Wechseln der Engine in den Einstellungen braucht es die Password + KV-Version des Portals. In der Basisversion setzt du ESCAPE_POD_ENGINE in Netlify.",
      errEngineStore: "Zum Speichern einer Engine-Wahl braucht es CLOUDFLARE_SYNC_WORKER_URL und CLOUDFLARE_SYNC_TOKEN in Netlify.",
      errEngineSave: "Die Engine-Wahl konnte nicht gespeichert werden. Es wurde nichts geändert.",
      errLocalCheck: "Das lokale Modell konnte nicht geprüft werden.",
      nothingChanged: "Nichts wurde geändert. {error}",
      noteStopped: "Diese Antwort hat mittendrin aufgehört. {error}",
      noteCutOff: "Diese Antwort wurde abgebrochen, bevor sie fertig war. Die Wörter oben bleiben erhalten.",
      speedFirst: "Erstes Wort {s}",
      speedNoFirst: "Kein erstes Wort",
      speedDone: "fertig {s}",
      speedStoppedAfter: "gestoppt nach {s}",
      speedCutAfter: "abgebrochen nach {s}",
      speedDropped: "ältere Nachrichten entfernt",
      speedLocal: "Lokales Modell: {parts}",
      speedRead: "gelesen {s} ({fresh} neu, {cached} im Cache)",
      speedWrote: "geschrieben {s} ({n} Tokens)",
      speedWroteRate: "geschrieben {s} ({n} Tokens, {rate}/s)",
      headingEngine: "Engine",
      headingReplies: "Antworten",
      headingLabEngine: "Labor-Engine",
      headingSpeed: "Geschwindigkeitstest",
      headingLabPrompt: "Labor-Prompt",
      headingLocal: "Lokales Modell",
      headingChatWindow: "Chatfenster",
      headingChatWindowLocal: "Chatfenster (lokales Modell)",
      windowKeep: "Mindestens so viele deiner Nachrichten bleiben",
      windowDrop: "Ältere Nachrichten fallen so viele auf einmal weg",
      windowHelp: "Der Anfang des Chats bleibt zwischen zwei Kürzungen gleich, sodass das lokale Modell wiederverwendet, was es schon gelesen hat. Ersetzt das Kontextfenster, solange das lokale Modell antwortet.",
      windowOther: "Mit dieser Engine nutzt das Labor die Einstellung Kontextfenster unten, wie deine Haupt-Chats.",
      off: "Aus",
      on: "An",
      editLabPrompt: "Labor-Prompt bearbeiten",
      checkLocal: "Lokales Modell prüfen",
      checking: "Wird geprüft…",
      exportSpeed: "Geschwindigkeitstests dieses Chats exportieren",
      goToLab: "Zum Labor",
      backToMain: "Zurück zu den Haupt-Chats",
      labBadge: "Labor",
      newLabThread: "Neue Labor-Unterhaltung",
      labSettings: "Labor-Einstellungen",
      notSetUpTitle: "In diesem Portal noch nicht eingerichtet",
      checkingEngines: "Es wird geprüft, welche Engines eingerichtet sind…",
      saving: "Wird gespeichert…",
      labNoSwitch: "Das Labor nutzt hier die Engine des Portals. Eine eigene Engine-Wahl braucht die Password + KV-Version des Portals.",
      mainNoSwitch: "Festgelegt durch ESCAPE_POD_ENGINE. Zum Wechseln hier braucht es die Password + KV-Version des Portals.",
      labChoice: "Die Wahl des Labors, auf diesem Gerät gespeichert. Deine Haupt-Chats behalten ihre.",
      mainChoice: "Deine Wahl wird für alle Geräte gespeichert.",
      warnStore: "Zum Speichern einer Engine-Wahl braucht es CLOUDFLARE_SYNC_WORKER_URL und CLOUDFLARE_SYNC_TOKEN.",
      warnUnreadable: "Die gespeicherte Engine-Wahl konnte nicht gelesen werden.",
      missingSome: "{name}: noch nicht eingerichtet (es fehlt {missing})",
      missingNone: "{name}: noch nicht eingerichtet",
      missingOff: "{name}: ausgeschaltet (LOCAL_MODEL_ENABLED)",
      speedNote: "Jede Antwort zeigt, wie lange sie gedauert hat, gespeichert mit der Antwort.",
      memfragsOffNote: "Labor-Antworten werden ohne MemFrags gesendet. Deine Haupt-Chats nutzen sie weiterhin.",
      promptRevision: "Labor-Prompt, Revision {n}.",
      promptUsingMain: "Dein Haupt-Begleiter-Prompt wird genutzt, bis du einen Labor-Prompt schreibst.",
      editorIntro: "Wird für Chats im Labor statt deines Begleiter-Prompts verwendet, damit du Änderungen ausprobieren kannst, ohne deine Haupt-Chats anzufassen. Er beginnt als Kopie deines Begleiter-Prompts. In diesem Browser gespeichert; jedes Speichern bekommt eine neue Revisionsnummer, die bei jeder Labor-Antwort festgehalten wird.",
      editorPlaceholder: "Labor-Prompt hier schreiben oder einfügen…",
      editorCopy: "Eine Kopie deines Begleiter-Prompts. Noch nicht als Labor-Prompt gespeichert.",
      saveLabPrompt: "Labor-Prompt speichern",
      resetPrompt: "Auf Haupt-Prompt zurücksetzen",
      confirmReset: "Zurücksetzen bestätigen",
      cancel: "Abbrechen",
      resetDone: "Auf deinen Begleiter-Prompt zurückgesetzt · Revision {n}.",
      resetEmpty: "Dein Begleiter-Prompt ist leer, es gab also nichts zu kopieren.",
      stepAddress: "Die Adresse",
      stepKey: "Der Schlüssel",
      stepServer: "Der Modellserver",
      stepCheck: "Prüfung",
      chk_not_checked: "Nicht geprüft: ein früherer Schritt ist fehlgeschlagen.",
      chk_local_off: "Das lokale Modell ist ausgeschaltet (LOCAL_MODEL_ENABLED).",
      chk_settings_missing: "Die Einstellungen für das lokale Modell fehlen in Netlify ({missing}).",
      chk_no_answer: "Keine Antwort von {host}. Der Computer mit dem Modell schläft vielleicht oder ist offline, oder sein Tunnel (wie Tailscale Funnel) ist aus.",
      chk_answered: "{host} hat geantwortet.",
      chk_key_refused: "Der Schlüssel des Portals wurde abgelehnt. Prüfe, ob LOCAL_MODEL_API_KEY in Netlify zu dem Schlüssel passt, den dein Proxy oder Modellserver erwartet.",
      chk_key_accepted: "Der Schlüssel wurde angenommen.",
      chk_loading: "Läuft, lädt aber noch das Modell. Versuche es in einer Minute noch einmal.",
      chk_tunnel_open: "Unter der Adresse hat etwas geantwortet, der Tunnel ist also offen.",
      chk_nothing_behind: "Dahinter hat nichts geantwortet. Prüfe, ob dein Proxy (wie Caddy) und der Modellserver (wie llama.cpp) beide laufen.",
      chk_ready: "Bereit. Geladen: {models}.",
      chk_ready_no_name: "Bereit (kein Modellname gemeldet).",
      chk_unclear: "Unklar.",
      chk_unexpected: "Unerwartete Antwort (Status {status}{error})."
    }),
    it: Object.freeze({
      engineOpenai: "OpenAI",
      engineAzure: "Azure",
      engineLocal: "Modello locale",
      whoOpenai: "OpenAI",
      whoAzure: "Azure",
      whoLocal: "Il modello locale",
      whoEngine: "Il motore",
      styleAll: "Tutto insieme",
      styleWritten: "Mentre viene scritta",
      speedLock: "La modalità test di velocità è attiva, quindi le risposte compaiono mentre vengono scritte.",
      errNoServer: "Il portale non è riuscito a raggiungere il suo server. Controlla la connessione e riprova.",
      errGeneric: "Spiacenti, qualcosa è andato storto. Controlla la console per i dettagli.",
      errSignedOut: "Sei stato disconnesso. Ricarica la pagina e inserisci di nuovo la password del portale.",
      errCutOff: "La risposta si è interrotta prima che arrivasse qualsiasi parola. Riprova.",
      errEmpty: "{who} ha restituito una risposta vuota. Riprova.",
      errBusy: "{who} è occupato in questo momento. Aspetta un attimo e riprova.",
      errProvider: "{who} non è riuscito a rispondere: {detail}",
      errHttp: "Qualcosa è andato storto (HTTP {status}). Riprova tra un momento.",
      errUnreachable: "Impossibile raggiungere {who}. Riprova tra un momento.",
      errTimeout: "La risposta ha superato il limite di 60 secondi di Netlify, quindi è stata fermata. Riprova.",
      headingAzureFlex: "Flex su Azure",
      azureFlexNote: "Costa il 50% in meno, ma le risposte sono più lente e Flex a volte è occupato. Ti viene chiesto prima di ogni nuovo tentativo. Lascialo spento per usare Standard.",
      azureFlexUnavailable: "Flex su Azure non è disponibile ora, quindi i messaggi ad Azure non verranno inviati finché è acceso. Spegnilo per usare Standard.",
      errFlexBusy: "Flex è occupato in questo momento. Questo tentativo era gratuito. Riprova tra poco.",
      errFlexCancelled: "Annullato. Questo tentativo con Flex era gratuito.",
      errFlexStillBusy: "Flex è ancora occupato. Questi tentativi non sono stati addebitati. Riprova più tardi.",
      errOpenaiFlexUnsupported: "Il modello OpenAI di questo portale non può usare Flex, quindi non è stato inviato nulla. Disattiva “Use Flex processing” per usare Standard.",
      errAzureFlexUnsupported: "Flex su Azure non è attivo per questo portale, quindi non è stato inviato nulla. Spegni Flex su Azure per usare Standard.",
      errAzureFlexRefused: "Azure ha rifiutato Flex per questa distribuzione, quindi non è stato addebitato nulla. Flex su Azure richiede GPT-5.6 Sol su una distribuzione Global Standard. Spegni Flex su Azure per usare Standard.",
      errTimeoutFlex: "La risposta con Flex ha impiegato troppo tempo, quindi è stata fermata. Potrebbe esserti comunque addebitata. Controlla il tuo consumo prima di inviarla di nuovo.",
      errCutOffFlex: "La risposta con Flex si è interrotta prima che arrivasse qualsiasi parola. Potrebbe esserti comunque addebitata. Controlla il tuo consumo prima di inviarla di nuovo.",
      errUnreachableFlex: "Non è stato possibile raggiungere {who} durante una risposta con Flex. Potrebbe esserti comunque addebitata. Controlla il tuo consumo prima di inviarla di nuovo.",
      errLocalUnreachable: "Il modello locale non risponde in questo momento. Il computer su cui gira potrebbe essere in stop, o il suo server del modello potrebbe essere spento. Riattivalo e riprova, oppure scegli un altro motore.",
      errNotConfigured: "{who} è scelto, ma non è ancora configurato (manca {missing}). Aggiungi queste impostazioni in Netlify oppure scegli un altro motore.",
      errLocalDisabled: "Il modello locale è scelto, ma è disattivato (LOCAL_MODEL_ENABLED). Attivalo oppure scegli un altro motore.",
      errLabEngineUnknown: "Il Laboratorio non è riuscito a verificare quale motore usare. Riprova tra un momento.",
      errEngineNeedsPassword: "Per cambiare motore nelle impostazioni serve la versione Password + KV del portale. Nella versione base, imposta ESCAPE_POD_ENGINE in Netlify.",
      errEngineStore: "Per salvare la scelta del motore servono CLOUDFLARE_SYNC_WORKER_URL e CLOUDFLARE_SYNC_TOKEN in Netlify.",
      errEngineSave: "Non è stato possibile salvare la scelta del motore. Non è cambiato nulla.",
      errLocalCheck: "Impossibile verificare il modello locale.",
      nothingChanged: "Non è cambiato nulla. {error}",
      noteStopped: "Questa risposta si è fermata a metà. {error}",
      noteCutOff: "Questa risposta si è interrotta prima di finire. Le parole sopra restano.",
      speedFirst: "Prima parola {s}",
      speedNoFirst: "Nessuna prima parola",
      speedDone: "finita {s}",
      speedStoppedAfter: "fermata dopo {s}",
      speedCutAfter: "interrotta dopo {s}",
      speedDropped: "messaggi vecchi rimossi",
      speedLocal: "Modello locale: {parts}",
      speedRead: "letto {s} ({fresh} nuovi, {cached} in cache)",
      speedWrote: "scritto {s} ({n} token)",
      speedWroteRate: "scritto {s} ({n} token, {rate}/s)",
      headingEngine: "Motore",
      headingReplies: "Risposte",
      headingLabEngine: "Motore del Laboratorio",
      headingSpeed: "Modalità test di velocità",
      headingLabPrompt: "Prompt del Laboratorio",
      headingLocal: "Modello locale",
      headingChatWindow: "Finestra della chat",
      headingChatWindowLocal: "Finestra della chat (modello locale)",
      windowKeep: "Restano almeno questi tuoi messaggi",
      windowDrop: "I messaggi vecchi escono a gruppi di",
      windowHelp: "L’inizio della chat resta uguale tra un’uscita e l’altra, così il modello locale riusa ciò che ha già letto. Sostituisce Finestra di contesto mentre risponde il modello locale.",
      windowOther: "Con questo motore, il Laboratorio usa l’impostazione Finestra di contesto qui sotto, come le tue chat principali.",
      off: "Disattivato",
      on: "Attivato",
      editLabPrompt: "Modifica il prompt del Laboratorio",
      checkLocal: "Verifica il modello locale",
      checking: "Verifica in corso…",
      exportSpeed: "Esporta i test di velocità di questa chat",
      goToLab: "Vai al Laboratorio",
      backToMain: "Torna alle chat principali",
      labBadge: "Lab",
      newLabThread: "Nuova conversazione del Laboratorio",
      labSettings: "Impostazioni del Laboratorio",
      notSetUpTitle: "Non ancora configurato su questo portale",
      checkingEngines: "Verifica dei motori configurati…",
      saving: "Salvataggio…",
      labNoSwitch: "Qui il Laboratorio usa il motore del portale. Avere un motore proprio richiede la versione Password + KV del portale.",
      mainNoSwitch: "Impostato da ESCAPE_POD_ENGINE. Per cambiarlo qui serve la versione Password + KV del portale.",
      labChoice: "La scelta del Laboratorio, salvata su questo dispositivo. Le tue chat principali mantengono la loro.",
      mainChoice: "La tua scelta è salvata per tutti i dispositivi.",
      warnStore: "Servono CLOUDFLARE_SYNC_WORKER_URL e CLOUDFLARE_SYNC_TOKEN per salvare la scelta del motore.",
      warnUnreadable: "Non è stato possibile leggere la scelta del motore salvata.",
      missingSome: "{name}: non ancora configurato (manca {missing})",
      missingNone: "{name}: non ancora configurato",
      missingOff: "{name}: disattivato (LOCAL_MODEL_ENABLED)",
      speedNote: "Ogni risposta mostra quanto ci ha messo, salvato con la risposta.",
      memfragsOffNote: "Le risposte del Laboratorio sono inviate senza MemFrags. Le tue chat principali li usano ancora.",
      promptRevision: "Prompt del Laboratorio, revisione {n}.",
      promptUsingMain: "Si usa il tuo prompt del compagno principale finché non scrivi un prompt del Laboratorio.",
      editorIntro: "Usato per le chat del Laboratorio al posto del tuo prompt del compagno, così puoi provare modifiche senza toccare le chat principali. Parte come copia del tuo prompt del compagno. Salvato in questo browser; ogni salvataggio riceve un nuovo numero di revisione, registrato con ogni risposta del Laboratorio.",
      editorPlaceholder: "Scrivi o incolla qui il prompt del Laboratorio…",
      editorCopy: "Una copia del tuo prompt del compagno. Non ancora salvata come prompt del Laboratorio.",
      saveLabPrompt: "Salva il prompt del Laboratorio",
      resetPrompt: "Ripristina il prompt principale",
      confirmReset: "Conferma",
      cancel: "Annulla",
      resetDone: "Ripristinato il tuo prompt del compagno · revisione {n}.",
      resetEmpty: "Il tuo prompt del compagno è vuoto, quindi non c’era nulla da copiare.",
      stepAddress: "L’indirizzo",
      stepKey: "La chiave",
      stepServer: "Il server del modello",
      stepCheck: "Verifica",
      chk_not_checked: "Non verificato: un passaggio precedente non è riuscito.",
      chk_local_off: "Il modello locale è disattivato (LOCAL_MODEL_ENABLED).",
      chk_settings_missing: "Mancano le impostazioni del modello locale in Netlify ({missing}).",
      chk_no_answer: "Nessuna risposta da {host}. Il computer del modello potrebbe essere in stop o offline, o il suo tunnel (come Tailscale Funnel) potrebbe essere spento.",
      chk_answered: "{host} ha risposto.",
      chk_key_refused: "La chiave del portale è stata rifiutata. Controlla che LOCAL_MODEL_API_KEY in Netlify corrisponda alla chiave che il tuo proxy o server del modello si aspetta.",
      chk_key_accepted: "La chiave è stata accettata.",
      chk_loading: "In funzione, ma sta ancora caricando il modello. Riprova tra un minuto.",
      chk_tunnel_open: "Qualcosa ha risposto all’indirizzo, quindi il tunnel è aperto.",
      chk_nothing_behind: "Dietro non ha risposto nulla. Controlla che il tuo proxy (come Caddy) e il server del modello (come llama.cpp) siano entrambi in funzione.",
      chk_ready: "Pronto. Caricato: {models}.",
      chk_ready_no_name: "Pronto (nessun nome di modello indicato).",
      chk_unclear: "Non chiaro.",
      chk_unexpected: "Risposta inattesa (stato {status}{error})."
    }),
    pl: Object.freeze({
      engineOpenai: "OpenAI",
      engineAzure: "Azure",
      engineLocal: "Model lokalny",
      whoOpenai: "OpenAI",
      whoAzure: "Azure",
      whoLocal: "Model lokalny",
      whoEngine: "Silnik",
      styleAll: "Wszystko naraz",
      styleWritten: "W trakcie pisania",
      speedLock: "Tryb testu szybkości jest włączony, więc odpowiedzi pojawiają się w trakcie pisania.",
      errNoServer: "Portal nie mógł połączyć się ze swoim serwerem. Sprawdź połączenie i spróbuj ponownie.",
      errGeneric: "Przepraszamy, coś poszło nie tak. Szczegóły są w konsoli.",
      errSignedOut: "Nastąpiło wylogowanie. Odśwież stronę i ponownie wpisz hasło do portalu.",
      errCutOff: "Odpowiedź została przerwana, zanim dotarło jakiekolwiek słowo. Spróbuj ponownie.",
      errEmpty: "{who}: odpowiedź jest pusta. Spróbuj ponownie.",
      errBusy: "{who}: teraz jest zbyt duże obciążenie. Poczekaj chwilę i spróbuj ponownie.",
      errProvider: "{who}: nie udało się odpowiedzieć: {detail}",
      errHttp: "Coś poszło nie tak (HTTP {status}). Spróbuj ponownie za chwilę.",
      errUnreachable: "{who}: brak połączenia. Spróbuj ponownie za chwilę.",
      errTimeout: "Odpowiedź trwała dłużej niż 60-sekundowy limit Netlify, więc została zatrzymana. Spróbuj ponownie.",
      headingAzureFlex: "Flex na Azure",
      azureFlexNote: "O 50% taniej, ale odpowiedzi są wolniejsze, a Flex bywa zajęty. Przed każdą kolejną próbą zostaniesz zapytany. Zostaw wyłączone, by używać Standard.",
      azureFlexUnavailable: "Flex na Azure nie jest teraz dostępny, więc wiadomości do Azure nie zostaną wysłane, dopóki jest włączony. Wyłącz go, by używać Standard.",
      errFlexBusy: "Flex jest teraz zajęty. Ta próba była bezpłatna. Spróbuj ponownie za chwilę.",
      errFlexCancelled: "Anulowano. Ta próba z Flex była bezpłatna.",
      errFlexStillBusy: "Flex nadal jest zajęty. Za te próby nic nie pobrano. Spróbuj później.",
      errOpenaiFlexUnsupported: "Model OpenAI w tym portalu nie może używać Flex, więc nic nie wysłano. Wyłącz “Use Flex processing”, by używać Standard.",
      errAzureFlexUnsupported: "Flex na Azure nie jest włączony w tym portalu, więc nic nie wysłano. Wyłącz Flex na Azure, by używać Standard.",
      errAzureFlexRefused: "Azure odrzucił Flex dla tego wdrożenia, więc nic nie pobrano. Flex na Azure wymaga GPT-5.6 Sol we wdrożeniu Global Standard. Wyłącz Flex na Azure, by używać Standard.",
      errTimeoutFlex: "Odpowiedź z Flex trwała zbyt długo, więc została zatrzymana. Mimo to możesz zostać obciążony. Sprawdź swoje zużycie przed ponownym wysłaniem.",
      errCutOffFlex: "Odpowiedź z Flex została przerwana, zanim dotarło jakiekolwiek słowo. Mimo to możesz zostać obciążony. Sprawdź swoje zużycie przed ponownym wysłaniem.",
      errUnreachableFlex: "Nie udało się połączyć z {who} podczas odpowiedzi z Flex. Mimo to możesz zostać obciążony. Sprawdź swoje zużycie przed ponownym wysłaniem.",
      errLocalUnreachable: "Model lokalny teraz nie odpowiada. Komputer, na którym działa, może być uśpiony albo jego serwer modelu może być wyłączony. Obudź go i spróbuj ponownie albo wybierz inny silnik.",
      errNotConfigured: "{who}: wybrany, ale jeszcze nieskonfigurowany (brakuje {missing}). Dodaj te ustawienia w Netlify albo wybierz inny silnik.",
      errLocalDisabled: "Wybrano model lokalny, ale jest wyłączony (LOCAL_MODEL_ENABLED). Włącz go albo wybierz inny silnik.",
      errLabEngineUnknown: "Laboratorium nie mogło sprawdzić, którego silnika użyć. Spróbuj ponownie za chwilę.",
      errEngineNeedsPassword: "Zmiana silnika w ustawieniach wymaga wersji Password + KV portalu. W wersji podstawowej ustaw ESCAPE_POD_ENGINE w Netlify.",
      errEngineStore: "Zapisanie wyboru silnika wymaga CLOUDFLARE_SYNC_WORKER_URL i CLOUDFLARE_SYNC_TOKEN w Netlify.",
      errEngineSave: "Nie udało się zapisać wyboru silnika. Nic nie zostało zmienione.",
      errLocalCheck: "Nie udało się sprawdzić modelu lokalnego.",
      nothingChanged: "Nic nie zostało zmienione. {error}",
      noteStopped: "Ta odpowiedź zatrzymała się w połowie. {error}",
      noteCutOff: "Ta odpowiedź została przerwana przed końcem. Słowa powyżej zostają.",
      speedFirst: "Pierwsze słowo {s}",
      speedNoFirst: "Brak pierwszego słowa",
      speedDone: "gotowe {s}",
      speedStoppedAfter: "zatrzymane po {s}",
      speedCutAfter: "przerwane po {s}",
      speedDropped: "starsze wiadomości usunięte",
      speedLocal: "Model lokalny: {parts}",
      speedRead: "odczyt {s} ({fresh} nowych, {cached} z pamięci podręcznej)",
      speedWrote: "zapis {s} ({n} tokenów)",
      speedWroteRate: "zapis {s} ({n} tokenów, {rate}/s)",
      headingEngine: "Silnik",
      headingReplies: "Odpowiedzi",
      headingLabEngine: "Silnik Laboratorium",
      headingSpeed: "Tryb testu szybkości",
      headingLabPrompt: "Prompt Laboratorium",
      headingLocal: "Model lokalny",
      headingChatWindow: "Okno czatu",
      headingChatWindowLocal: "Okno czatu (model lokalny)",
      windowKeep: "Zostaje co najmniej tyle Twoich wiadomości",
      windowDrop: "Starsze wiadomości znikają po tyle naraz",
      windowHelp: "Początek czatu pozostaje taki sam między usunięciami, więc model lokalny ponownie wykorzystuje to, co już przeczytał. Zastępuje Okno kontekstu, gdy odpowiada model lokalny.",
      windowOther: "Z tym silnikiem Laboratorium używa ustawienia Okno kontekstu poniżej, tak jak Twoje główne czaty.",
      off: "Wył.",
      on: "Wł.",
      editLabPrompt: "Edytuj prompt Laboratorium",
      checkLocal: "Sprawdź model lokalny",
      checking: "Sprawdzanie…",
      exportSpeed: "Eksportuj testy szybkości tego czatu",
      goToLab: "Przejdź do Laboratorium",
      backToMain: "Wróć do głównych czatów",
      labBadge: "Lab",
      newLabThread: "Nowa rozmowa w Laboratorium",
      labSettings: "Ustawienia Laboratorium",
      notSetUpTitle: "Jeszcze nieskonfigurowany w tym portalu",
      checkingEngines: "Sprawdzanie, które silniki są skonfigurowane…",
      saving: "Zapisywanie…",
      labNoSwitch: "Tutaj Laboratorium używa silnika portalu. Własny wybór silnika wymaga wersji Password + KV portalu.",
      mainNoSwitch: "Ustawione przez ESCAPE_POD_ENGINE. Zmiana tutaj wymaga wersji Password + KV portalu.",
      labChoice: "Wybór Laboratorium, zapisany na tym urządzeniu. Twoje główne czaty zachowują swój.",
      mainChoice: "Twój wybór jest zapisywany dla wszystkich urządzeń.",
      warnStore: "Do zapisania wyboru silnika potrzebne są CLOUDFLARE_SYNC_WORKER_URL i CLOUDFLARE_SYNC_TOKEN.",
      warnUnreadable: "Nie udało się odczytać zapisanego wyboru silnika.",
      missingSome: "{name}: jeszcze nieskonfigurowany (brakuje {missing})",
      missingNone: "{name}: jeszcze nieskonfigurowany",
      missingOff: "{name}: wyłączony (LOCAL_MODEL_ENABLED)",
      speedNote: "Każda odpowiedź pokazuje, ile trwała, zapisane razem z odpowiedzią.",
      memfragsOffNote: "Odpowiedzi w Laboratorium są wysyłane bez MemFrags. Twoje główne czaty nadal ich używają.",
      promptRevision: "Prompt Laboratorium, wersja {n}.",
      promptUsingMain: "Używany jest Twój główny prompt towarzysza, dopóki nie napiszesz promptu Laboratorium.",
      editorIntro: "Używany w czatach Laboratorium zamiast promptu towarzysza, żeby można było testować zmiany bez ruszania głównych czatów. Na początku jest kopią promptu towarzysza. Zapisywany w tej przeglądarce; każdy zapis dostaje nowy numer wersji, notowany przy każdej odpowiedzi w Laboratorium.",
      editorPlaceholder: "Napisz lub wklej tutaj prompt Laboratorium…",
      editorCopy: "Kopia Twojego promptu towarzysza. Jeszcze niezapisana jako prompt Laboratorium.",
      saveLabPrompt: "Zapisz prompt Laboratorium",
      resetPrompt: "Przywróć główny prompt",
      confirmReset: "Potwierdź",
      cancel: "Anuluj",
      resetDone: "Przywrócono Twój prompt towarzysza · wersja {n}.",
      resetEmpty: "Twój prompt towarzysza jest pusty, więc nie było czego skopiować.",
      stepAddress: "Adres",
      stepKey: "Klucz",
      stepServer: "Serwer modelu",
      stepCheck: "Sprawdzenie",
      chk_not_checked: "Nie sprawdzono: wcześniejszy krok się nie powiódł.",
      chk_local_off: "Model lokalny jest wyłączony (LOCAL_MODEL_ENABLED).",
      chk_settings_missing: "Brakuje ustawień modelu lokalnego w Netlify ({missing}).",
      chk_no_answer: "Brak odpowiedzi od {host}. Komputer z modelem może być uśpiony lub offline albo jego tunel (np. Tailscale Funnel) może być wyłączony.",
      chk_answered: "{host} odpowiedział.",
      chk_key_refused: "Klucz portalu został odrzucony. Sprawdź, czy LOCAL_MODEL_API_KEY w Netlify zgadza się z kluczem, którego oczekuje Twój proxy lub serwer modelu.",
      chk_key_accepted: "Klucz został przyjęty.",
      chk_loading: "Działa, ale wciąż wczytuje model. Spróbuj ponownie za minutę.",
      chk_tunnel_open: "Coś odpowiedziało pod adresem, więc tunel jest otwarty.",
      chk_nothing_behind: "Za nim nic nie odpowiedziało. Sprawdź, czy Twój proxy (np. Caddy) i serwer modelu (np. llama.cpp) oba działają.",
      chk_ready: "Gotowe. Wczytano: {models}.",
      chk_ready_no_name: "Gotowe (nie podano nazwy modelu).",
      chk_unclear: "Niejasne.",
      chk_unexpected: "Nieoczekiwana odpowiedź (status {status}{error})."
    }),
    ru: Object.freeze({
      engineOpenai: "OpenAI",
      engineAzure: "Azure",
      engineLocal: "Локальная модель",
      whoOpenai: "OpenAI",
      whoAzure: "Azure",
      whoLocal: "Локальная модель",
      whoEngine: "Движок",
      styleAll: "Целиком",
      styleWritten: "По мере написания",
      speedLock: "Режим теста скорости включён, поэтому ответы появляются по мере написания.",
      errNoServer: "Портал не смог связаться со своим сервером. Проверьте подключение и попробуйте ещё раз.",
      errGeneric: "Извините, что-то пошло не так. Подробности в консоли.",
      errSignedOut: "Вы вышли из системы. Перезагрузите страницу и снова введите пароль портала.",
      errCutOff: "Ответ оборвался, не прислав ни одного слова. Попробуйте ещё раз.",
      errEmpty: "{who}: пришёл пустой ответ. Попробуйте ещё раз.",
      errBusy: "{who}: сейчас слишком много запросов. Подождите немного и попробуйте ещё раз.",
      errProvider: "{who}: не удалось получить ответ: {detail}",
      errHttp: "Что-то пошло не так (HTTP {status}). Попробуйте ещё раз чуть позже.",
      errUnreachable: "{who}: нет связи. Попробуйте ещё раз чуть позже.",
      errTimeout: "Ответ шёл дольше 60-секундного лимита Netlify, поэтому он был остановлен. Попробуйте ещё раз.",
      headingAzureFlex: "Flex в Azure",
      azureFlexNote: "На 50% дешевле, но ответы медленнее, и Flex иногда занят. Перед каждой новой попыткой вас спросят. Оставьте выключенным, чтобы использовать Standard.",
      azureFlexUnavailable: "Flex в Azure сейчас недоступен, поэтому сообщения в Azure не будут отправляться, пока он включён. Выключите его, чтобы использовать Standard.",
      errFlexBusy: "Flex сейчас занят. Эта попытка была бесплатной. Попробуйте ещё раз чуть позже.",
      errFlexCancelled: "Отменено. Эта попытка с Flex была бесплатной.",
      errFlexStillBusy: "Flex всё ещё занят. За эти попытки ничего не списано. Попробуйте позже.",
      errOpenaiFlexUnsupported: "Модель OpenAI в этом портале не поддерживает Flex, поэтому ничего не отправлено. Выключите “Use Flex processing”, чтобы использовать Standard.",
      errAzureFlexUnsupported: "Flex в Azure не включён для этого портала, поэтому ничего не отправлено. Выключите Flex в Azure, чтобы использовать Standard.",
      errAzureFlexRefused: "Azure отклонил Flex для этого развертывания, поэтому ничего не списано. Для Flex в Azure нужен GPT-5.6 Sol в развертывании Global Standard. Выключите Flex в Azure, чтобы использовать Standard.",
      errTimeoutFlex: "Ответ с Flex шёл слишком долго, поэтому он был остановлен. За него всё равно могут списать оплату. Проверьте расход, прежде чем отправлять снова.",
      errCutOffFlex: "Ответ с Flex оборвался до того, как пришло хоть одно слово. За него всё равно могут списать оплату. Проверьте расход, прежде чем отправлять снова.",
      errUnreachableFlex: "Не удалось связаться с {who} во время ответа с Flex. За него всё равно могут списать оплату. Проверьте расход, прежде чем отправлять снова.",
      errLocalUnreachable: "Локальная модель сейчас не отвечает. Возможно, компьютер, на котором она работает, спит или его сервер модели выключен. Разбудите его и попробуйте ещё раз или выберите другой движок.",
      errNotConfigured: "{who}: выбран, но ещё не настроен (не хватает {missing}). Добавьте эти настройки в Netlify или выберите другой движок.",
      errLocalDisabled: "Выбрана локальная модель, но она выключена (LOCAL_MODEL_ENABLED). Включите её или выберите другой движок.",
      errLabEngineUnknown: "Лаборатория не смогла проверить, какой движок использовать. Попробуйте ещё раз чуть позже.",
      errEngineNeedsPassword: "Для смены движка в настройках нужна версия портала Password + KV. В базовой версии задайте ESCAPE_POD_ENGINE в Netlify.",
      errEngineStore: "Чтобы сохранить выбор движка, нужны CLOUDFLARE_SYNC_WORKER_URL и CLOUDFLARE_SYNC_TOKEN в Netlify.",
      errEngineSave: "Не удалось сохранить выбор движка. Ничего не изменилось.",
      errLocalCheck: "Не удалось проверить локальную модель.",
      nothingChanged: "Ничего не изменилось. {error}",
      noteStopped: "Этот ответ остановился на полпути. {error}",
      noteCutOff: "Этот ответ оборвался, не дойдя до конца. Слова выше сохранены.",
      speedFirst: "Первое слово {s}",
      speedNoFirst: "Нет первого слова",
      speedDone: "готово {s}",
      speedStoppedAfter: "остановлено через {s}",
      speedCutAfter: "оборвалось через {s}",
      speedDropped: "старые сообщения убраны",
      speedLocal: "Локальная модель: {parts}",
      speedRead: "чтение {s} ({fresh} новых, {cached} из кэша)",
      speedWrote: "запись {s} ({n} токенов)",
      speedWroteRate: "запись {s} ({n} токенов, {rate}/с)",
      headingEngine: "Движок",
      headingReplies: "Ответы",
      headingLabEngine: "Движок лаборатории",
      headingSpeed: "Режим теста скорости",
      headingLabPrompt: "Промпт лаборатории",
      headingLocal: "Локальная модель",
      headingChatWindow: "Окно чата",
      headingChatWindowLocal: "Окно чата (локальная модель)",
      windowKeep: "Остаётся не меньше стольких ваших сообщений",
      windowDrop: "Старые сообщения уходят по столько за раз",
      windowHelp: "Начало чата между удалениями не меняется, поэтому локальная модель повторно использует уже прочитанное. Заменяет «Окно контекста», пока отвечает локальная модель.",
      windowOther: "С этим движком лаборатория использует настройку «Окно контекста» ниже, как и ваши основные чаты.",
      off: "Выкл.",
      on: "Вкл.",
      editLabPrompt: "Изменить промпт лаборатории",
      checkLocal: "Проверить локальную модель",
      checking: "Проверка…",
      exportSpeed: "Экспортировать тесты скорости этого чата",
      goToLab: "Перейти в лабораторию",
      backToMain: "Назад к основным чатам",
      labBadge: "Лаборатория",
      newLabThread: "Новый диалог в лаборатории",
      labSettings: "Настройки лаборатории",
      notSetUpTitle: "На этом портале ещё не настроено",
      checkingEngines: "Проверяем, какие движки настроены…",
      saving: "Сохранение…",
      labNoSwitch: "Здесь лаборатория использует движок портала. Для собственного выбора движка нужна версия портала Password + KV.",
      mainNoSwitch: "Задано через ESCAPE_POD_ENGINE. Для переключения здесь нужна версия портала Password + KV.",
      labChoice: "Выбор лаборатории, сохранён на этом устройстве. Основные чаты сохраняют свой.",
      mainChoice: "Ваш выбор сохраняется для всех устройств.",
      warnStore: "Чтобы сохранить выбор движка, нужны CLOUDFLARE_SYNC_WORKER_URL и CLOUDFLARE_SYNC_TOKEN.",
      warnUnreadable: "Не удалось прочитать сохранённый выбор движка.",
      missingSome: "{name}: ещё не настроено (не хватает {missing})",
      missingNone: "{name}: ещё не настроено",
      missingOff: "{name}: выключено (LOCAL_MODEL_ENABLED)",
      speedNote: "Каждый ответ показывает, сколько он занял; сохраняется вместе с ответом.",
      memfragsOffNote: "Ответы лаборатории отправляются без MemFrags. Основные чаты по-прежнему их используют.",
      promptRevision: "Промпт лаборатории, версия {n}.",
      promptUsingMain: "Используется ваш основной промпт компаньона, пока вы не напишете промпт лаборатории.",
      editorIntro: "Используется в чатах лаборатории вместо промпта компаньона, чтобы можно было пробовать изменения, не трогая основные чаты. Сначала это копия вашего промпта компаньона. Сохраняется в этом браузере; каждое сохранение получает новый номер версии, который записывается с каждым ответом лаборатории.",
      editorPlaceholder: "Напишите или вставьте сюда промпт лаборатории…",
      editorCopy: "Копия вашего промпта компаньона. Ещё не сохранена как промпт лаборатории.",
      saveLabPrompt: "Сохранить промпт лаборатории",
      resetPrompt: "Вернуть основной промпт",
      confirmReset: "Подтвердить",
      cancel: "Отмена",
      resetDone: "Возвращён ваш промпт компаньона · версия {n}.",
      resetEmpty: "Ваш промпт компаньона пуст, так что копировать было нечего.",
      stepAddress: "Адрес",
      stepKey: "Ключ",
      stepServer: "Сервер модели",
      stepCheck: "Проверка",
      chk_not_checked: "Не проверено: предыдущий шаг не прошёл.",
      chk_local_off: "Локальная модель выключена (LOCAL_MODEL_ENABLED).",
      chk_settings_missing: "В Netlify не хватает настроек локальной модели ({missing}).",
      chk_no_answer: "Нет ответа от {host}. Компьютер с моделью может спать или быть офлайн, либо его туннель (например, Tailscale Funnel) выключен.",
      chk_answered: "{host} ответил.",
      chk_key_refused: "Ключ портала отклонён. Проверьте, что LOCAL_MODEL_API_KEY в Netlify совпадает с ключом, который ожидает ваш прокси или сервер модели.",
      chk_key_accepted: "Ключ принят.",
      chk_loading: "Работает, но ещё загружает модель. Попробуйте ещё раз через минуту.",
      chk_tunnel_open: "По адресу что-то ответило, значит туннель открыт.",
      chk_nothing_behind: "За ним ничего не ответило. Проверьте, что ваш прокси (например, Caddy) и сервер модели (например, llama.cpp) оба запущены.",
      chk_ready: "Готово. Загружено: {models}.",
      chk_ready_no_name: "Готово (имя модели не сообщено).",
      chk_unclear: "Непонятно.",
      chk_unexpected: "Неожиданный ответ (статус {status}{error})."
    }),
    ja: Object.freeze({
      engineOpenai: "OpenAI",
      engineAzure: "Azure",
      engineLocal: "ローカルモデル",
      whoOpenai: "OpenAI",
      whoAzure: "Azure",
      whoLocal: "ローカルモデル",
      whoEngine: "エンジン",
      styleAll: "まとめて表示",
      styleWritten: "書きながら表示",
      speedLock: "速度テストモードがオンなので、返信は書きながら表示されます。",
      errNoServer: "ポータルがサーバーに接続できませんでした。接続を確認して、もう一度お試しください。",
      errGeneric: "問題が発生しました。詳しくはコンソールを確認してください。",
      errSignedOut: "サインアウトされました。ページを再読み込みして、ポータルのパスワードをもう一度入力してください。",
      errCutOff: "言葉が届く前に返信が途切れました。もう一度お試しください。",
      errEmpty: "{who}から空の返信が返ってきました。もう一度お試しください。",
      errBusy: "{who}は現在混み合っています。少し待ってから、もう一度お試しください。",
      errProvider: "{who}が返信できませんでした：{detail}",
      errHttp: "問題が発生しました（HTTP {status}）。少し後でもう一度お試しください。",
      errUnreachable: "{who}に接続できませんでした。少し後でもう一度お試しください。",
      errTimeout: "返信がNetlifyの60秒の制限を超えたため、停止しました。もう一度お試しください。",
      headingAzureFlex: "AzureでFlex",
      azureFlexNote: "50%安くなりますが、返信は遅くなり、Flexが混み合っていることもあります。再試行の前には必ず確認します。Standardを使うならオフのままにしてください。",
      azureFlexUnavailable: "AzureのFlexは現在利用できないため、オンの間はAzureへのメッセージは送信されません。Standardを使うにはオフにしてください。",
      errFlexBusy: "Flexは現在混み合っています。今回の試行は無料でした。少ししてからもう一度お試しください。",
      errFlexCancelled: "キャンセルしました。今回のFlexの試行は無料でした。",
      errFlexStillBusy: "Flexはまだ混み合っています。これらの試行に料金はかかっていません。後でお試しください。",
      errOpenaiFlexUnsupported: "このポータルのOpenAIモデルはFlexを使えないため、何も送信していません。Standardを使うには“Use Flex processing”をオフにしてください。",
      errAzureFlexUnsupported: "このポータルではAzureのFlexがオンになっていないため、何も送信していません。Standardを使うには「AzureでFlex」をオフにしてください。",
      errAzureFlexRefused: "AzureがこのデプロイでのFlexを拒否したため、料金はかかっていません。AzureのFlexには、Global StandardデプロイのGPT-5.6 Solが必要です。Standardを使うには「AzureでFlex」をオフにしてください。",
      errTimeoutFlex: "Flexの返信に時間がかかりすぎたため、停止しました。それでも料金がかかる場合があります。送り直す前に使用量を確認してください。",
      errCutOffFlex: "Flexの返信が、言葉が届く前に途切れました。それでも料金がかかる場合があります。送り直す前に使用量を確認してください。",
      errUnreachableFlex: "Flexの返信中に{who}に接続できませんでした。それでも料金がかかる場合があります。送り直す前に使用量を確認してください。",
      errLocalUnreachable: "ローカルモデルが今は応答していません。動かしているコンピューターがスリープ中か、モデルサーバーが止まっている可能性があります。起こしてからもう一度試すか、別のエンジンを選んでください。",
      errNotConfigured: "{who}が選ばれていますが、まだ設定されていません（{missing} がありません）。Netlifyでその設定を追加するか、別のエンジンを選んでください。",
      errLocalDisabled: "ローカルモデルが選ばれていますが、オフになっています（LOCAL_MODEL_ENABLED）。オンにするか、別のエンジンを選んでください。",
      errLabEngineUnknown: "ラボが使うエンジンを確認できませんでした。少し後でもう一度お試しください。",
      errEngineNeedsPassword: "設定でエンジンを切り替えるには、Password + KV版のポータルが必要です。基本版では、NetlifyでESCAPE_POD_ENGINEを設定してください。",
      errEngineStore: "エンジンの選択を保存するには、NetlifyにCLOUDFLARE_SYNC_WORKER_URLとCLOUDFLARE_SYNC_TOKENが必要です。",
      errEngineSave: "エンジンの選択を保存できませんでした。何も変更されていません。",
      errLocalCheck: "ローカルモデルを確認できませんでした。",
      nothingChanged: "何も変更されていません。{error}",
      noteStopped: "この返信は途中で止まりました。{error}",
      noteCutOff: "この返信は終わる前に途切れました。上の言葉は残っています。",
      speedFirst: "最初の言葉 {s}",
      speedNoFirst: "最初の言葉なし",
      speedDone: "完了 {s}",
      speedStoppedAfter: "{s}で停止",
      speedCutAfter: "{s}で途切れ",
      speedDropped: "古いメッセージを削除",
      speedLocal: "ローカルモデル：{parts}",
      speedRead: "読み込み {s}（新規 {fresh}、キャッシュ {cached}）",
      speedWrote: "書き出し {s}（{n} トークン）",
      speedWroteRate: "書き出し {s}（{n} トークン、{rate}/秒）",
      headingEngine: "エンジン",
      headingReplies: "返信",
      headingLabEngine: "ラボのエンジン",
      headingSpeed: "速度テストモード",
      headingLabPrompt: "ラボのプロンプト",
      headingLocal: "ローカルモデル",
      headingChatWindow: "チャットの範囲",
      headingChatWindowLocal: "チャットの範囲（ローカルモデル）",
      windowKeep: "あなたのメッセージを少なくともこの数だけ残す",
      windowDrop: "古いメッセージを一度にこの数ずつ外す",
      windowHelp: "外すまでの間はチャットの始まりが変わらないので、ローカルモデルはすでに読んだ内容を再利用できます。ローカルモデルが返信している間は「コンテキスト範囲」の代わりになります。",
      windowOther: "このエンジンでは、ラボはメインのチャットと同じく、下の「コンテキスト範囲」の設定を使います。",
      off: "オフ",
      on: "オン",
      editLabPrompt: "ラボのプロンプトを編集",
      checkLocal: "ローカルモデルを確認",
      checking: "確認中…",
      exportSpeed: "このチャットの速度テストを書き出す",
      goToLab: "ラボへ",
      backToMain: "メインのチャットに戻る",
      labBadge: "ラボ",
      newLabThread: "新しいラボの会話",
      labSettings: "ラボの設定",
      notSetUpTitle: "このポータルではまだ設定されていません",
      checkingEngines: "設定済みのエンジンを確認中…",
      saving: "保存中…",
      labNoSwitch: "ここではラボはポータルのエンジンを使います。ラボ専用のエンジンを選ぶには、Password + KV版のポータルが必要です。",
      mainNoSwitch: "ESCAPE_POD_ENGINEで設定されています。ここで切り替えるには、Password + KV版のポータルが必要です。",
      labChoice: "ラボの選択で、この端末に保存されます。メインのチャットは自分の選択のままです。",
      mainChoice: "選択はすべての端末に保存されます。",
      warnStore: "エンジンの選択を保存するには、CLOUDFLARE_SYNC_WORKER_URLとCLOUDFLARE_SYNC_TOKENが必要です。",
      warnUnreadable: "保存されたエンジンの選択を読み取れませんでした。",
      missingSome: "{name}：まだ設定されていません（{missing} がありません）",
      missingNone: "{name}：まだ設定されていません",
      missingOff: "{name}：オフ（LOCAL_MODEL_ENABLED）",
      speedNote: "各返信にかかった時間を表示し、返信と一緒に保存します。",
      memfragsOffNote: "ラボの返信はMemFragsなしで送られます。メインのチャットでは引き続き使われます。",
      promptRevision: "ラボのプロンプト、リビジョン{n}。",
      promptUsingMain: "ラボのプロンプトを書くまでは、メインのコンパニオンのプロンプトを使います。",
      editorIntro: "ラボのチャットでコンパニオンのプロンプトの代わりに使われるので、メインのチャットに触れずに変更を試せます。最初はコンパニオンのプロンプトのコピーです。このブラウザーに保存され、保存するたびに新しいリビジョン番号が付き、ラボの各返信と一緒に記録されます。",
      editorPlaceholder: "ここにラボのプロンプトを書くか貼り付けてください…",
      editorCopy: "コンパニオンのプロンプトのコピーです。まだラボのプロンプトとして保存されていません。",
      saveLabPrompt: "ラボのプロンプトを保存",
      resetPrompt: "メインのプロンプトに戻す",
      confirmReset: "戻す",
      cancel: "キャンセル",
      resetDone: "コンパニオンのプロンプトに戻しました · リビジョン{n}。",
      resetEmpty: "コンパニオンのプロンプトが空なので、コピーするものがありませんでした。",
      stepAddress: "アドレス",
      stepKey: "キー",
      stepServer: "モデルサーバー",
      stepCheck: "確認",
      chk_not_checked: "未確認：前のステップが失敗しました。",
      chk_local_off: "ローカルモデルはオフです（LOCAL_MODEL_ENABLED）。",
      chk_settings_missing: "Netlifyにローカルモデルの設定がありません（{missing}）。",
      chk_no_answer: "{host}から応答がありません。モデルを動かしているコンピューターがスリープ中かオフラインか、トンネル（Tailscale Funnelなど）がオフの可能性があります。",
      chk_answered: "{host}が応答しました。",
      chk_key_refused: "ポータルのキーが拒否されました。NetlifyのLOCAL_MODEL_API_KEYが、プロキシまたはモデルサーバーが求めるキーと一致しているか確認してください。",
      chk_key_accepted: "キーが受け付けられました。",
      chk_loading: "動いていますが、まだモデルを読み込み中です。1分後にもう一度お試しください。",
      chk_tunnel_open: "アドレスで何かが応答したので、トンネルは開いています。",
      chk_nothing_behind: "その先で何も応答しませんでした。プロキシ（Caddyなど）とモデルサーバー（llama.cppなど）が両方動いているか確認してください。",
      chk_ready: "準備完了。読み込み済み：{models}。",
      chk_ready_no_name: "準備完了（モデル名の報告なし）。",
      chk_unclear: "不明です。",
      chk_unexpected: "予期しない応答（ステータス {status}{error}）。"
    }),
    ko: Object.freeze({
      engineOpenai: "OpenAI",
      engineAzure: "Azure",
      engineLocal: "로컬 모델",
      whoOpenai: "OpenAI",
      whoAzure: "Azure",
      whoLocal: "로컬 모델",
      whoEngine: "엔진",
      styleAll: "한 번에",
      styleWritten: "작성되는 대로",
      speedLock: "속도 테스트 모드가 켜져 있어 답장이 작성되는 대로 표시됩니다.",
      errNoServer: "포털이 서버에 연결하지 못했습니다. 연결을 확인하고 다시 시도하세요.",
      errGeneric: "문제가 발생했습니다. 자세한 내용은 콘솔을 확인하세요.",
      errSignedOut: "로그아웃되었습니다. 페이지를 새로고침하고 포털 비밀번호를 다시 입력하세요.",
      errCutOff: "단어가 도착하기 전에 답장이 끊겼습니다. 다시 시도하세요.",
      errEmpty: "{who}: 빈 답장이 돌아왔습니다. 다시 시도하세요.",
      errBusy: "{who}: 지금은 요청이 많습니다. 잠시 기다렸다가 다시 시도하세요.",
      errProvider: "{who}: 답하지 못했습니다: {detail}",
      errHttp: "문제가 발생했습니다(HTTP {status}). 잠시 후 다시 시도하세요.",
      errUnreachable: "{who}: 연결할 수 없습니다. 잠시 후 다시 시도하세요.",
      errTimeout: "답장이 Netlify의 60초 제한을 넘어 중지되었습니다. 다시 시도하세요.",
      headingAzureFlex: "Azure에서 Flex",
      azureFlexNote: "50% 저렴하지만 답장이 느리고 Flex가 가끔 붐빕니다. 다시 시도하기 전에는 항상 물어봅니다. Standard를 쓰려면 꺼 두세요.",
      azureFlexUnavailable: "지금은 Azure에서 Flex를 쓸 수 없어서, 켜져 있는 동안에는 Azure로 메시지를 보내지 않습니다. Standard를 쓰려면 끄세요.",
      errFlexBusy: "지금 Flex가 붐빕니다. 이번 시도는 무료였습니다. 잠시 후 다시 시도하세요.",
      errFlexCancelled: "취소했습니다. 이번 Flex 시도는 무료였습니다.",
      errFlexStillBusy: "Flex가 여전히 붐빕니다. 이번 시도들에는 요금이 청구되지 않았습니다. 나중에 다시 시도하세요.",
      errOpenaiFlexUnsupported: "이 포털의 OpenAI 모델은 Flex를 쓸 수 없어서 아무것도 보내지 않았습니다. Standard를 쓰려면 “Use Flex processing”를 끄세요.",
      errAzureFlexUnsupported: "이 포털에서는 Azure Flex가 켜져 있지 않아서 아무것도 보내지 않았습니다. Standard를 쓰려면 'Azure에서 Flex'를 끄세요.",
      errAzureFlexRefused: "Azure가 이 배포의 Flex를 거절해서 요금이 청구되지 않았습니다. Azure에서 Flex를 쓰려면 Global Standard 배포의 GPT-5.6 Sol이 필요합니다. Standard를 쓰려면 'Azure에서 Flex'를 끄세요.",
      errTimeoutFlex: "Flex 답장이 너무 오래 걸려 중지되었습니다. 그래도 요금이 청구될 수 있습니다. 다시 보내기 전에 사용량을 확인하세요.",
      errCutOffFlex: "Flex 답장이 아무 내용도 도착하기 전에 끊겼습니다. 그래도 요금이 청구될 수 있습니다. 다시 보내기 전에 사용량을 확인하세요.",
      errUnreachableFlex: "Flex 답장 중에 {who}에 연결할 수 없었습니다. 그래도 요금이 청구될 수 있습니다. 다시 보내기 전에 사용량을 확인하세요.",
      errLocalUnreachable: "로컬 모델이 지금 응답하지 않습니다. 모델을 실행하는 컴퓨터가 잠자기 상태이거나 모델 서버가 꺼져 있을 수 있습니다. 깨운 다음 다시 시도하거나 다른 엔진을 선택하세요.",
      errNotConfigured: "{who}: 선택되었지만 아직 설정되지 않았습니다({missing} 없음). Netlify에 그 설정을 추가하거나 다른 엔진을 선택하세요.",
      errLocalDisabled: "로컬 모델이 선택되었지만 꺼져 있습니다(LOCAL_MODEL_ENABLED). 켜거나 다른 엔진을 선택하세요.",
      errLabEngineUnknown: "랩에서 사용할 엔진을 확인하지 못했습니다. 잠시 후 다시 시도하세요.",
      errEngineNeedsPassword: "설정에서 엔진을 바꾸려면 포털의 Password + KV 버전이 필요합니다. 기본 버전에서는 Netlify에서 ESCAPE_POD_ENGINE을 설정하세요.",
      errEngineStore: "엔진 선택을 저장하려면 Netlify에 CLOUDFLARE_SYNC_WORKER_URL과 CLOUDFLARE_SYNC_TOKEN이 필요합니다.",
      errEngineSave: "엔진 선택을 저장하지 못했습니다. 아무것도 바뀌지 않았습니다.",
      errLocalCheck: "로컬 모델을 확인하지 못했습니다.",
      nothingChanged: "아무것도 바뀌지 않았습니다. {error}",
      noteStopped: "이 답장은 중간에 멈췄습니다. {error}",
      noteCutOff: "이 답장은 끝나기 전에 끊겼습니다. 위의 내용은 그대로 남아 있습니다.",
      speedFirst: "첫 단어 {s}",
      speedNoFirst: "첫 단어 없음",
      speedDone: "완료 {s}",
      speedStoppedAfter: "{s} 후 중지",
      speedCutAfter: "{s} 후 끊김",
      speedDropped: "이전 메시지 제외됨",
      speedLocal: "로컬 모델: {parts}",
      speedRead: "읽기 {s}(새로 {fresh}, 캐시 {cached})",
      speedWrote: "쓰기 {s}({n} 토큰)",
      speedWroteRate: "쓰기 {s}({n} 토큰, {rate}/초)",
      headingEngine: "엔진",
      headingReplies: "답장",
      headingLabEngine: "랩 엔진",
      headingSpeed: "속도 테스트 모드",
      headingLabPrompt: "랩 프롬프트",
      headingLocal: "로컬 모델",
      headingChatWindow: "채팅 범위",
      headingChatWindowLocal: "채팅 범위(로컬 모델)",
      windowKeep: "내 메시지를 최소 이만큼 유지",
      windowDrop: "이전 메시지를 한 번에 이만큼씩 제외",
      windowHelp: "제외하기 전까지 채팅의 시작 부분이 그대로라서 로컬 모델이 이미 읽은 내용을 다시 사용합니다. 로컬 모델이 답하는 동안 컨텍스트 범위를 대신합니다.",
      windowOther: "이 엔진에서는 랩도 메인 채팅처럼 아래의 컨텍스트 범위 설정을 사용합니다.",
      off: "끄기",
      on: "켜기",
      editLabPrompt: "랩 프롬프트 편집",
      checkLocal: "로컬 모델 확인",
      checking: "확인 중…",
      exportSpeed: "이 채팅의 속도 테스트 내보내기",
      goToLab: "랩으로 가기",
      backToMain: "메인 채팅으로 돌아가기",
      labBadge: "랩",
      newLabThread: "새 랩 대화",
      labSettings: "랩 설정",
      notSetUpTitle: "이 포털에는 아직 설정되지 않았습니다",
      checkingEngines: "설정된 엔진을 확인하는 중…",
      saving: "저장 중…",
      labNoSwitch: "여기서는 랩이 포털의 엔진을 사용합니다. 랩만의 엔진을 고르려면 포털의 Password + KV 버전이 필요합니다.",
      mainNoSwitch: "ESCAPE_POD_ENGINE으로 정해졌습니다. 여기서 바꾸려면 포털의 Password + KV 버전이 필요합니다.",
      labChoice: "랩의 선택이며 이 기기에 저장됩니다. 메인 채팅은 자체 선택을 유지합니다.",
      mainChoice: "선택은 모든 기기에 저장됩니다.",
      warnStore: "엔진 선택을 저장하려면 CLOUDFLARE_SYNC_WORKER_URL과 CLOUDFLARE_SYNC_TOKEN이 필요합니다.",
      warnUnreadable: "저장된 엔진 선택을 읽지 못했습니다.",
      missingSome: "{name}: 아직 설정되지 않음({missing} 없음)",
      missingNone: "{name}: 아직 설정되지 않음",
      missingOff: "{name}: 꺼짐(LOCAL_MODEL_ENABLED)",
      speedNote: "각 답장에 걸린 시간을 표시하고 답장과 함께 저장합니다.",
      memfragsOffNote: "랩 답장은 MemFrags 없이 보내집니다. 메인 채팅은 계속 사용합니다.",
      promptRevision: "랩 프롬프트, 수정본 {n}.",
      promptUsingMain: "랩 프롬프트를 쓰기 전까지는 메인 컴패니언 프롬프트를 사용합니다.",
      editorIntro: "랩의 채팅에서 컴패니언 프롬프트 대신 사용되므로, 메인 채팅을 건드리지 않고 변경 사항을 시험할 수 있습니다. 처음에는 컴패니언 프롬프트의 복사본입니다. 이 브라우저에 저장되며, 저장할 때마다 새 수정본 번호가 붙고 랩의 모든 답장과 함께 기록됩니다.",
      editorPlaceholder: "여기에 랩 프롬프트를 쓰거나 붙여넣으세요…",
      editorCopy: "컴패니언 프롬프트의 복사본입니다. 아직 랩 프롬프트로 저장되지 않았습니다.",
      saveLabPrompt: "랩 프롬프트 저장",
      resetPrompt: "메인 프롬프트로 되돌리기",
      confirmReset: "되돌리기 확인",
      cancel: "취소",
      resetDone: "컴패니언 프롬프트로 되돌렸습니다 · 수정본 {n}.",
      resetEmpty: "컴패니언 프롬프트가 비어 있어 복사할 내용이 없었습니다.",
      stepAddress: "주소",
      stepKey: "키",
      stepServer: "모델 서버",
      stepCheck: "확인",
      chk_not_checked: "확인 안 함: 앞 단계가 실패했습니다.",
      chk_local_off: "로컬 모델이 꺼져 있습니다(LOCAL_MODEL_ENABLED).",
      chk_settings_missing: "Netlify에 로컬 모델 설정이 없습니다({missing}).",
      chk_no_answer: "{host}에서 응답이 없습니다. 모델을 실행하는 컴퓨터가 잠자기 상태이거나 오프라인이거나, 터널(Tailscale Funnel 등)이 꺼져 있을 수 있습니다.",
      chk_answered: "{host}이(가) 응답했습니다.",
      chk_key_refused: "포털의 키가 거부되었습니다. Netlify의 LOCAL_MODEL_API_KEY가 프록시나 모델 서버가 기대하는 키와 같은지 확인하세요.",
      chk_key_accepted: "키가 승인되었습니다.",
      chk_loading: "실행 중이지만 아직 모델을 불러오고 있습니다. 1분 후 다시 시도하세요.",
      chk_tunnel_open: "주소에서 무언가 응답했으므로 터널은 열려 있습니다.",
      chk_nothing_behind: "그 뒤에서 아무것도 응답하지 않았습니다. 프록시(Caddy 등)와 모델 서버(llama.cpp 등)가 모두 실행 중인지 확인하세요.",
      chk_ready: "준비됨. 불러온 모델: {models}.",
      chk_ready_no_name: "준비됨(모델 이름이 보고되지 않음).",
      chk_unclear: "불분명합니다.",
      chk_unexpected: "예상하지 못한 응답(상태 {status}{error})."
    }),
    zh: Object.freeze({
      engineOpenai: "OpenAI",
      engineAzure: "Azure",
      engineLocal: "本地模型",
      whoOpenai: "OpenAI",
      whoAzure: "Azure",
      whoLocal: "本地模型",
      whoEngine: "引擎",
      styleAll: "一次显示",
      styleWritten: "边写边显示",
      speedLock: "速度测试模式已开启，所以回复会边写边显示。",
      errNoServer: "门户无法连接到它的服务器。请检查网络连接后重试。",
      errGeneric: "抱歉，出了点问题。详情请查看控制台。",
      errSignedOut: "你已退出登录。请刷新页面并重新输入门户密码。",
      errCutOff: "回复在任何文字到达之前就中断了。请重试。",
      errEmpty: "{who}返回了空回复。请重试。",
      errBusy: "{who}现在很忙。请稍等后重试。",
      errProvider: "{who}无法回复：{detail}",
      errHttp: "出了点问题（HTTP {status}）。请稍后重试。",
      errUnreachable: "无法连接到{who}。请稍后重试。",
      errTimeout: "回复超过了 Netlify 的 60 秒限制，所以已停止。请重试。",
      headingAzureFlex: "在 Azure 上使用 Flex",
      azureFlexNote: "便宜 50%，但回复更慢，而且 Flex 有时会繁忙。每次重试前都会先问你。如需使用 Standard，请保持关闭。",
      azureFlexUnavailable: "Azure 上的 Flex 目前不可用，所以开启时不会向 Azure 发送消息。关闭它即可使用 Standard。",
      errFlexBusy: "Flex 现在繁忙。这次尝试是免费的。请稍后再试。",
      errFlexCancelled: "已取消。这次 Flex 尝试是免费的。",
      errFlexStillBusy: "Flex 仍然繁忙。这些尝试没有收费。请稍后再试。",
      errOpenaiFlexUnsupported: "这个门户的 OpenAI 模型不能使用 Flex，所以什么都没有发送。关闭 “Use Flex processing” 即可使用 Standard。",
      errAzureFlexUnsupported: "这个门户没有开启 Azure 上的 Flex，所以什么都没有发送。关闭“在 Azure 上使用 Flex”即可使用 Standard。",
      errAzureFlexRefused: "Azure 拒绝了这个部署的 Flex，所以没有收费。在 Azure 上使用 Flex 需要 Global Standard 部署的 GPT-5.6 Sol。关闭“在 Azure 上使用 Flex”即可使用 Standard。",
      errTimeoutFlex: "Flex 回复用时太长，所以已停止。你仍可能为此被收费。重新发送前请先查看用量。",
      errCutOffFlex: "Flex 回复在任何文字到达之前就中断了。你仍可能为此被收费。重新发送前请先查看用量。",
      errUnreachableFlex: "Flex 回复期间无法连接到{who}。你仍可能为此被收费。重新发送前请先查看用量。",
      errLocalUnreachable: "本地模型现在没有响应。运行它的电脑可能处于睡眠状态，或者模型服务器已关闭。请唤醒它后重试，或选择其他引擎。",
      errNotConfigured: "已选择{who}，但还没有设置好（缺少 {missing}）。请在 Netlify 中添加这些设置，或选择其他引擎。",
      errLocalDisabled: "已选择本地模型，但它已关闭（LOCAL_MODEL_ENABLED）。请打开它，或选择其他引擎。",
      errLabEngineUnknown: "实验室无法确认要使用哪个引擎。请稍后重试。",
      errEngineNeedsPassword: "在设置中切换引擎需要门户的 Password + KV 版本。在基础版本中，请在 Netlify 中设置 ESCAPE_POD_ENGINE。",
      errEngineStore: "保存引擎选择需要在 Netlify 中设置 CLOUDFLARE_SYNC_WORKER_URL 和 CLOUDFLARE_SYNC_TOKEN。",
      errEngineSave: "无法保存引擎选择。没有任何更改。",
      errLocalCheck: "无法检查本地模型。",
      nothingChanged: "没有任何更改。{error}",
      noteStopped: "这条回复中途停止了。{error}",
      noteCutOff: "这条回复在完成前中断了。上面的文字已保留。",
      speedFirst: "首字 {s}",
      speedNoFirst: "没有首字",
      speedDone: "完成 {s}",
      speedStoppedAfter: "{s} 后停止",
      speedCutAfter: "{s} 后中断",
      speedDropped: "已移除较早的消息",
      speedLocal: "本地模型：{parts}",
      speedRead: "读取 {s}（新 {fresh}，缓存 {cached}）",
      speedWrote: "写出 {s}（{n} 个 token）",
      speedWroteRate: "写出 {s}（{n} 个 token，{rate}/秒）",
      headingEngine: "引擎",
      headingReplies: "回复",
      headingLabEngine: "实验室引擎",
      headingSpeed: "速度测试模式",
      headingLabPrompt: "实验室提示词",
      headingLocal: "本地模型",
      headingChatWindow: "聊天范围",
      headingChatWindowLocal: "聊天范围（本地模型）",
      windowKeep: "至少保留这么多条你的消息",
      windowDrop: "较早的消息每次移除这么多条",
      windowHelp: "在两次移除之间，聊天的开头保持不变，所以本地模型可以重复使用已经读过的内容。本地模型回复时，它会代替“上下文窗口”。",
      windowOther: "使用这个引擎时，实验室和主聊天一样，使用下面的“上下文窗口”设置。",
      off: "关",
      on: "开",
      editLabPrompt: "编辑实验室提示词",
      checkLocal: "检查本地模型",
      checking: "正在检查…",
      exportSpeed: "导出此聊天的速度测试",
      goToLab: "前往实验室",
      backToMain: "返回主聊天",
      labBadge: "实验室",
      newLabThread: "新的实验室对话",
      labSettings: "实验室设置",
      notSetUpTitle: "此门户尚未设置",
      checkingEngines: "正在检查已设置的引擎…",
      saving: "正在保存…",
      labNoSwitch: "这里的实验室使用门户的引擎。要为实验室单独选择引擎，需要门户的 Password + KV 版本。",
      mainNoSwitch: "由 ESCAPE_POD_ENGINE 设置。在这里切换需要门户的 Password + KV 版本。",
      labChoice: "实验室的选择，保存在此设备上。主聊天保留各自的选择。",
      mainChoice: "你的选择会保存到所有设备。",
      warnStore: "保存引擎选择需要 CLOUDFLARE_SYNC_WORKER_URL 和 CLOUDFLARE_SYNC_TOKEN。",
      warnUnreadable: "无法读取已保存的引擎选择。",
      missingSome: "{name}：尚未设置（缺少 {missing}）",
      missingNone: "{name}：尚未设置",
      missingOff: "{name}：已关闭（LOCAL_MODEL_ENABLED）",
      speedNote: "每条回复都会显示用了多长时间，并随回复一起保存。",
      memfragsOffNote: "实验室的回复不使用 MemFrags 发送。你的主聊天仍然使用它们。",
      promptRevision: "实验室提示词，第 {n} 版。",
      promptUsingMain: "在你写实验室提示词之前，使用你的主伴侣提示词。",
      editorIntro: "在实验室的聊天中代替你的伴侣提示词使用，这样你可以尝试修改而不影响主聊天。它一开始是你的伴侣提示词的副本。保存在此浏览器中；每次保存都会得到新的版本号，并随每条实验室回复一起记录。",
      editorPlaceholder: "在这里写入或粘贴实验室提示词…",
      editorCopy: "你的伴侣提示词的副本。尚未保存为实验室提示词。",
      saveLabPrompt: "保存实验室提示词",
      resetPrompt: "恢复为主提示词",
      confirmReset: "确认恢复",
      cancel: "取消",
      resetDone: "已恢复为你的伴侣提示词 · 第 {n} 版。",
      resetEmpty: "你的伴侣提示词是空的，所以没有可复制的内容。",
      stepAddress: "地址",
      stepKey: "密钥",
      stepServer: "模型服务器",
      stepCheck: "检查",
      chk_not_checked: "未检查：前面的步骤失败了。",
      chk_local_off: "本地模型已关闭（LOCAL_MODEL_ENABLED）。",
      chk_settings_missing: "Netlify 中缺少本地模型设置（{missing}）。",
      chk_no_answer: "{host} 没有响应。运行模型的电脑可能处于睡眠或离线状态，或者它的隧道（例如 Tailscale Funnel）已关闭。",
      chk_answered: "{host} 已响应。",
      chk_key_refused: "门户的密钥被拒绝。请检查 Netlify 中的 LOCAL_MODEL_API_KEY 是否与你的代理或模型服务器要求的密钥一致。",
      chk_key_accepted: "密钥已通过。",
      chk_loading: "正在运行，但仍在加载模型。请一分钟后重试。",
      chk_tunnel_open: "该地址有响应，所以隧道是通的。",
      chk_nothing_behind: "后面没有任何响应。请检查你的代理（例如 Caddy）和模型服务器（例如 llama.cpp）是否都在运行。",
      chk_ready: "就绪。已加载：{models}。",
      chk_ready_no_name: "就绪（未报告模型名称）。",
      chk_unclear: "不明确。",
      chk_unexpected: "意外的响应（状态 {status}{error}）。"
    }),
    ar: Object.freeze({
      engineOpenai: "OpenAI",
      engineAzure: "Azure",
      engineLocal: "النموذج المحلي",
      whoOpenai: "OpenAI",
      whoAzure: "Azure",
      whoLocal: "النموذج المحلي",
      whoEngine: "المحرك",
      styleAll: "دفعة واحدة",
      styleWritten: "أثناء الكتابة",
      speedLock: "وضع اختبار السرعة مفعّل، لذلك تظهر الردود أثناء كتابتها.",
      errNoServer: "تعذّر على البوابة الوصول إلى خادمها. تحقّق من اتصالك وحاول مرة أخرى.",
      errGeneric: "عذرًا، حدث خطأ ما. راجع وحدة التحكم لمعرفة التفاصيل.",
      errSignedOut: "تم تسجيل خروجك. أعد تحميل الصفحة وأدخل كلمة مرور البوابة مرة أخرى.",
      errCutOff: "انقطع الرد قبل وصول أي كلمة. يُرجى المحاولة مرة أخرى.",
      errEmpty: "{who}: وصل رد فارغ. يُرجى المحاولة مرة أخرى.",
      errBusy: "{who}: الضغط كبير الآن. انتظر قليلًا ثم حاول مرة أخرى.",
      errProvider: "{who}: تعذّر الرد: {detail}",
      errHttp: "حدث خطأ ما (HTTP {status}). حاول مرة أخرى بعد قليل.",
      errUnreachable: "{who}: تعذّر الوصول. حاول مرة أخرى بعد قليل.",
      errTimeout: "استغرق الرد أكثر من حد Netlify البالغ 60 ثانية، لذلك أُوقف. يُرجى المحاولة مرة أخرى.",
      headingAzureFlex: "Flex على Azure",
      azureFlexNote: "أرخص بنسبة 50%، لكن الردود أبطأ وFlex مشغول أحيانًا. ستُسأل قبل أي محاولة جديدة. اتركه مُطفأً لاستخدام Standard.",
      azureFlexUnavailable: "Flex على Azure غير متاح الآن، لذلك لن تُرسل الرسائل إلى Azure ما دام مُشغّلًا. أطفئه لاستخدام Standard.",
      errFlexBusy: "Flex مشغول الآن. كانت هذه المحاولة مجانية. حاول مرة أخرى بعد قليل.",
      errFlexCancelled: "أُلغي. كانت محاولة Flex هذه مجانية.",
      errFlexStillBusy: "لا يزال Flex مشغولًا. لم تُحتسب أي رسوم على هذه المحاولات. حاول لاحقًا.",
      errOpenaiFlexUnsupported: "نموذج OpenAI في هذه البوابة لا يدعم Flex، لذلك لم يُرسل شيء. أطفئ “Use Flex processing” لاستخدام Standard.",
      errAzureFlexUnsupported: "Flex على Azure غير مُفعّل في هذه البوابة، لذلك لم يُرسل شيء. أطفئ Flex على Azure لاستخدام Standard.",
      errAzureFlexRefused: "رفض Azure استخدام Flex لهذا النشر، لذلك لم تُحتسب أي رسوم. يتطلب Flex على Azure نموذج GPT-5.6 Sol على نشر Global Standard. أطفئ Flex على Azure لاستخدام Standard.",
      errTimeoutFlex: "استغرق رد Flex وقتًا طويلًا جدًا، لذلك أُوقف. قد تُحتسب عليه رسوم مع ذلك. تحقّق من استهلاكك قبل إعادة الإرسال.",
      errCutOffFlex: "انقطع رد Flex قبل وصول أي كلمة. قد تُحتسب عليه رسوم مع ذلك. تحقّق من استهلاكك قبل إعادة الإرسال.",
      errUnreachableFlex: "تعذّر الوصول إلى {who} أثناء رد Flex. قد تُحتسب عليه رسوم مع ذلك. تحقّق من استهلاكك قبل إعادة الإرسال.",
      errLocalUnreachable: "النموذج المحلي لا يستجيب الآن. قد يكون الحاسوب الذي يشغّله في وضع السكون، أو قد يكون خادم النموذج متوقفًا. أيقظه وحاول مرة أخرى، أو اختر محركًا آخر.",
      errNotConfigured: "{who}: تم اختياره لكنه لم يُعدّ بعد (ينقص {missing}). أضف هذه الإعدادات في Netlify، أو اختر محركًا آخر.",
      errLocalDisabled: "تم اختيار النموذج المحلي لكنه متوقف (LOCAL_MODEL_ENABLED). شغّله، أو اختر محركًا آخر.",
      errLabEngineUnknown: "تعذّر على المختبر التحقق من المحرك الذي يجب استخدامه. حاول مرة أخرى بعد قليل.",
      errEngineNeedsPassword: "يتطلب تبديل المحركات في الإعدادات إصدار Password + KV من البوابة. في الإصدار الأساسي، اضبط ESCAPE_POD_ENGINE في Netlify.",
      errEngineStore: "يتطلب حفظ اختيار المحرك وجود CLOUDFLARE_SYNC_WORKER_URL وCLOUDFLARE_SYNC_TOKEN في Netlify.",
      errEngineSave: "تعذّر حفظ اختيار المحرك. لم يتغيّر شيء.",
      errLocalCheck: "تعذّر فحص النموذج المحلي.",
      nothingChanged: "لم يتغيّر شيء. {error}",
      noteStopped: "توقف هذا الرد في منتصفه. {error}",
      noteCutOff: "انقطع هذا الرد قبل أن ينتهي. الكلمات أعلاه محفوظة.",
      speedFirst: "أول كلمة {s}",
      speedNoFirst: "لا توجد أول كلمة",
      speedDone: "اكتمل {s}",
      speedStoppedAfter: "توقف بعد {s}",
      speedCutAfter: "انقطع بعد {s}",
      speedDropped: "أُزيلت رسائل أقدم",
      speedLocal: "النموذج المحلي: {parts}",
      speedRead: "القراءة {s} ({fresh} جديد، {cached} من الذاكرة المؤقتة)",
      speedWrote: "الكتابة {s} ({n} رمز)",
      speedWroteRate: "الكتابة {s} ({n} رمز، {rate}/ث)",
      headingEngine: "المحرك",
      headingReplies: "الردود",
      headingLabEngine: "محرك المختبر",
      headingSpeed: "وضع اختبار السرعة",
      headingLabPrompt: "موجّه المختبر",
      headingLocal: "النموذج المحلي",
      headingChatWindow: "نافذة المحادثة",
      headingChatWindowLocal: "نافذة المحادثة (النموذج المحلي)",
      windowKeep: "يبقى على الأقل هذا العدد من رسائلك",
      windowDrop: "تُزال الرسائل الأقدم بهذا العدد في كل مرة",
      windowHelp: "تبقى بداية المحادثة كما هي بين كل إزالة وأخرى، لذلك يعيد النموذج المحلي استخدام ما قرأه بالفعل. يحلّ محلّ «نافذة السياق» أثناء رد النموذج المحلي.",
      windowOther: "مع هذا المحرك، يستخدم المختبر إعداد «نافذة السياق» أدناه، مثل محادثاتك الرئيسية.",
      off: "إيقاف",
      on: "تشغيل",
      editLabPrompt: "تعديل موجّه المختبر",
      checkLocal: "فحص النموذج المحلي",
      checking: "جارٍ الفحص…",
      exportSpeed: "تصدير اختبارات السرعة لهذه المحادثة",
      goToLab: "الذهاب إلى المختبر",
      backToMain: "العودة إلى المحادثات الرئيسية",
      labBadge: "المختبر",
      newLabThread: "محادثة مختبر جديدة",
      labSettings: "إعدادات المختبر",
      notSetUpTitle: "لم يُعدّ على هذه البوابة بعد",
      checkingEngines: "جارٍ التحقق من المحركات المُعدّة…",
      saving: "جارٍ الحفظ…",
      labNoSwitch: "يستخدم المختبر هنا محرك البوابة. يتطلب اختيار محرك خاص به إصدار Password + KV من البوابة.",
      mainNoSwitch: "محدد عبر ESCAPE_POD_ENGINE. يتطلب التبديل هنا إصدار Password + KV من البوابة.",
      labChoice: "اختيار المختبر، محفوظ على هذا الجهاز. تحتفظ محادثاتك الرئيسية باختيارها.",
      mainChoice: "يُحفظ اختيارك لكل الأجهزة.",
      warnStore: "يلزم CLOUDFLARE_SYNC_WORKER_URL وCLOUDFLARE_SYNC_TOKEN لحفظ اختيار المحرك.",
      warnUnreadable: "تعذّرت قراءة اختيار المحرك المحفوظ.",
      missingSome: "{name}: لم يُعدّ بعد (ينقص {missing})",
      missingNone: "{name}: لم يُعدّ بعد",
      missingOff: "{name}: متوقف (LOCAL_MODEL_ENABLED)",
      speedNote: "يُظهر كل رد المدة التي استغرقها، ويُحفظ ذلك مع الرد.",
      memfragsOffNote: "تُرسل ردود المختبر بدون MemFrags. ما زالت محادثاتك الرئيسية تستخدمها.",
      promptRevision: "موجّه المختبر، المراجعة {n}.",
      promptUsingMain: "يُستخدم موجّه الرفيق الرئيسي إلى أن تكتب موجّهًا للمختبر.",
      editorIntro: "يُستخدم في محادثات المختبر بدلًا من موجّه الرفيق، لتجرّب التغييرات دون المساس بمحادثاتك الرئيسية. يبدأ كنسخة من موجّه الرفيق. يُحفظ في هذا المتصفح؛ كل حفظ يحصل على رقم مراجعة جديد يُسجَّل مع كل رد في المختبر.",
      editorPlaceholder: "اكتب موجّه المختبر أو الصقه هنا…",
      editorCopy: "نسخة من موجّه الرفيق. لم تُحفظ كموجّه للمختبر بعد.",
      saveLabPrompt: "حفظ موجّه المختبر",
      resetPrompt: "الرجوع إلى الموجّه الرئيسي",
      confirmReset: "تأكيد الرجوع",
      cancel: "إلغاء",
      resetDone: "تمت العودة إلى موجّه الرفيق · المراجعة {n}.",
      resetEmpty: "موجّه الرفيق فارغ، لذلك لم يكن هناك ما يُنسخ.",
      stepAddress: "العنوان",
      stepKey: "المفتاح",
      stepServer: "خادم النموذج",
      stepCheck: "الفحص",
      chk_not_checked: "لم يُفحص: فشلت خطوة سابقة.",
      chk_local_off: "النموذج المحلي متوقف (LOCAL_MODEL_ENABLED).",
      chk_settings_missing: "إعدادات النموذج المحلي ناقصة في Netlify ({missing}).",
      chk_no_answer: "لا رد من {host}. قد يكون الحاسوب الذي يشغّل النموذج في وضع السكون أو غير متصل، أو قد يكون نفقه (مثل Tailscale Funnel) متوقفًا.",
      chk_answered: "ردّ {host}.",
      chk_key_refused: "رُفض مفتاح البوابة. تحقّق من أن LOCAL_MODEL_API_KEY في Netlify يطابق المفتاح الذي ينتظره الوكيل أو خادم النموذج.",
      chk_key_accepted: "قُبل المفتاح.",
      chk_loading: "يعمل، لكنه ما زال يحمّل النموذج. حاول مرة أخرى بعد دقيقة.",
      chk_tunnel_open: "ردّ شيء ما على العنوان، لذلك النفق مفتوح.",
      chk_nothing_behind: "لم يردّ شيء خلفه. تحقّق من أن الوكيل (مثل Caddy) وخادم النموذج (مثل llama.cpp) يعملان كلاهما.",
      chk_ready: "جاهز. المحمّل: {models}.",
      chk_ready_no_name: "جاهز (لم يُذكر اسم النموذج).",
      chk_unclear: "غير واضح.",
      chk_unexpected: "رد غير متوقع (الحالة {status}{error})."
    }),
    hi: Object.freeze({
      engineOpenai: "OpenAI",
      engineAzure: "Azure",
      engineLocal: "लोकल मॉडल",
      whoOpenai: "OpenAI",
      whoAzure: "Azure",
      whoLocal: "लोकल मॉडल",
      whoEngine: "इंजन",
      styleAll: "एक साथ",
      styleWritten: "लिखते-लिखते",
      speedLock: "स्पीड टेस्ट मोड चालू है, इसलिए जवाब लिखते-लिखते दिखते हैं।",
      errNoServer: "पोर्टल अपने सर्वर तक नहीं पहुँच सका। अपना कनेक्शन जाँचें और फिर से कोशिश करें।",
      errGeneric: "माफ़ करें, कुछ गड़बड़ हो गई। जानकारी के लिए कंसोल देखें।",
      errSignedOut: "आप साइन आउट हो गए हैं। पेज को रीलोड करें और पोर्टल का पासवर्ड फिर से डालें।",
      errCutOff: "कोई भी शब्द आने से पहले जवाब कट गया। कृपया फिर से कोशिश करें।",
      errEmpty: "{who}: खाली जवाब आया। कृपया फिर से कोशिश करें।",
      errBusy: "{who}: अभी बहुत व्यस्त है। थोड़ा रुककर फिर से कोशिश करें।",
      errProvider: "{who}: जवाब नहीं दे सका: {detail}",
      errHttp: "कुछ गड़बड़ हो गई (HTTP {status})। थोड़ी देर में फिर से कोशिश करें।",
      errUnreachable: "{who} तक नहीं पहुँचा जा सका। थोड़ी देर में फिर से कोशिश करें।",
      errTimeout: "जवाब में Netlify की 60 सेकंड की सीमा से ज़्यादा समय लगा, इसलिए उसे रोक दिया गया। कृपया फिर से कोशिश करें।",
      headingAzureFlex: "Azure पर Flex",
      azureFlexNote: "50% सस्ता, लेकिन जवाब धीमे आते हैं और Flex कभी-कभी व्यस्त रहता है। हर दोबारा कोशिश से पहले आपसे पूछा जाएगा। Standard के लिए इसे बंद रहने दें।",
      azureFlexUnavailable: "Azure पर Flex अभी उपलब्ध नहीं है, इसलिए जब तक यह चालू है, Azure को संदेश नहीं भेजे जाएँगे। Standard इस्तेमाल करने के लिए इसे बंद करें।",
      errFlexBusy: "Flex अभी व्यस्त है। यह कोशिश मुफ़्त थी। थोड़ी देर में फिर से कोशिश करें।",
      errFlexCancelled: "रद्द किया गया। यह Flex कोशिश मुफ़्त थी।",
      errFlexStillBusy: "Flex अब भी व्यस्त है। इन कोशिशों का कोई शुल्क नहीं लगा। बाद में कोशिश करें।",
      errOpenaiFlexUnsupported: "इस पोर्टल का OpenAI मॉडल Flex इस्तेमाल नहीं कर सकता, इसलिए कुछ नहीं भेजा गया। Standard इस्तेमाल करने के लिए “Use Flex processing” बंद करें।",
      errAzureFlexUnsupported: "इस पोर्टल के लिए Azure पर Flex चालू नहीं है, इसलिए कुछ नहीं भेजा गया। Standard इस्तेमाल करने के लिए Azure पर Flex बंद करें।",
      errAzureFlexRefused: "Azure ने इस डिप्लॉयमेंट के लिए Flex मना कर दिया, इसलिए कोई शुल्क नहीं लगा। Azure पर Flex के लिए Global Standard डिप्लॉयमेंट पर GPT-5.6 Sol चाहिए। Standard इस्तेमाल करने के लिए Azure पर Flex बंद करें।",
      errTimeoutFlex: "Flex जवाब में बहुत ज़्यादा समय लगा, इसलिए उसे रोक दिया गया। फिर भी उसका शुल्क लग सकता है। दोबारा भेजने से पहले अपना इस्तेमाल देख लें।",
      errCutOffFlex: "Flex जवाब कोई भी शब्द आने से पहले ही कट गया। फिर भी उसका शुल्क लग सकता है। दोबारा भेजने से पहले अपना इस्तेमाल देख लें।",
      errUnreachableFlex: "Flex जवाब के दौरान {who} से संपर्क नहीं हो सका। फिर भी उसका शुल्क लग सकता है। दोबारा भेजने से पहले अपना इस्तेमाल देख लें।",
      errLocalUnreachable: "लोकल मॉडल अभी जवाब नहीं दे रहा। जिस कंप्यूटर पर यह चलता है वह स्लीप में हो सकता है, या उसका मॉडल सर्वर बंद हो सकता है। उसे जगाकर फिर से कोशिश करें, या कोई दूसरा इंजन चुनें।",
      errNotConfigured: "{who}: चुना गया है, लेकिन अभी सेट अप नहीं है ({missing} नहीं है)। Netlify में ये सेटिंग्स जोड़ें, या कोई दूसरा इंजन चुनें।",
      errLocalDisabled: "लोकल मॉडल चुना गया है, लेकिन वह बंद है (LOCAL_MODEL_ENABLED)। उसे चालू करें, या कोई दूसरा इंजन चुनें।",
      errLabEngineUnknown: "लैब यह नहीं जाँच सकी कि कौन-सा इंजन इस्तेमाल करना है। थोड़ी देर में फिर से कोशिश करें।",
      errEngineNeedsPassword: "सेटिंग्स में इंजन बदलने के लिए पोर्टल का Password + KV वर्ज़न चाहिए। बेसिक वर्ज़न में Netlify में ESCAPE_POD_ENGINE सेट करें।",
      errEngineStore: "इंजन की पसंद सेव करने के लिए Netlify में CLOUDFLARE_SYNC_WORKER_URL और CLOUDFLARE_SYNC_TOKEN चाहिए।",
      errEngineSave: "इंजन की पसंद सेव नहीं हो सकी। कुछ नहीं बदला।",
      errLocalCheck: "लोकल मॉडल की जाँच नहीं हो सकी।",
      nothingChanged: "कुछ नहीं बदला। {error}",
      noteStopped: "यह जवाब बीच में रुक गया। {error}",
      noteCutOff: "यह जवाब पूरा होने से पहले कट गया। ऊपर के शब्द रखे गए हैं।",
      speedFirst: "पहला शब्द {s}",
      speedNoFirst: "कोई पहला शब्द नहीं",
      speedDone: "पूरा {s}",
      speedStoppedAfter: "{s} बाद रुका",
      speedCutAfter: "{s} बाद कटा",
      speedDropped: "पुराने मैसेज हटाए गए",
      speedLocal: "लोकल मॉडल: {parts}",
      speedRead: "पढ़ा {s} ({fresh} नए, {cached} कैश से)",
      speedWrote: "लिखा {s} ({n} टोकन)",
      speedWroteRate: "लिखा {s} ({n} टोकन, {rate}/s)",
      headingEngine: "इंजन",
      headingReplies: "जवाब",
      headingLabEngine: "लैब इंजन",
      headingSpeed: "स्पीड टेस्ट मोड",
      headingLabPrompt: "लैब प्रॉम्प्ट",
      headingLocal: "लोकल मॉडल",
      headingChatWindow: "चैट विंडो",
      headingChatWindowLocal: "चैट विंडो (लोकल मॉडल)",
      windowKeep: "आपके कम से कम इतने मैसेज रहते हैं",
      windowDrop: "पुराने मैसेज एक बार में इतने हटते हैं",
      windowHelp: "हर बार हटाने के बीच चैट की शुरुआत वैसी ही रहती है, इसलिए लोकल मॉडल पहले पढ़ा हुआ दोबारा इस्तेमाल करता है। जब लोकल मॉडल जवाब देता है, तब यह कॉन्टेक्स्ट विंडो की जगह लेता है।",
      windowOther: "इस इंजन के साथ लैब नीचे दी गई कॉन्टेक्स्ट विंडो सेटिंग इस्तेमाल करती है, आपकी मुख्य चैट की तरह।",
      off: "बंद",
      on: "चालू",
      editLabPrompt: "लैब प्रॉम्प्ट बदलें",
      checkLocal: "लोकल मॉडल जाँचें",
      checking: "जाँच हो रही है…",
      exportSpeed: "इस चैट के स्पीड टेस्ट एक्सपोर्ट करें",
      goToLab: "लैब में जाएँ",
      backToMain: "मुख्य चैट पर वापस जाएँ",
      labBadge: "लैब",
      newLabThread: "नई लैब बातचीत",
      labSettings: "लैब सेटिंग्स",
      notSetUpTitle: "इस पोर्टल पर अभी सेट अप नहीं है",
      checkingEngines: "जाँच रहे हैं कि कौन-से इंजन सेट अप हैं…",
      saving: "सेव हो रहा है…",
      labNoSwitch: "यहाँ लैब पोर्टल का इंजन इस्तेमाल करती है। लैब का अपना इंजन चुनने के लिए पोर्टल का Password + KV वर्ज़न चाहिए।",
      mainNoSwitch: "ESCAPE_POD_ENGINE से तय है। यहाँ बदलने के लिए पोर्टल का Password + KV वर्ज़न चाहिए।",
      labChoice: "लैब की पसंद, इस डिवाइस पर सेव है। आपकी मुख्य चैट अपनी पसंद रखती हैं।",
      mainChoice: "आपकी पसंद हर डिवाइस के लिए सेव होती है।",
      warnStore: "इंजन की पसंद सेव करने के लिए CLOUDFLARE_SYNC_WORKER_URL और CLOUDFLARE_SYNC_TOKEN चाहिए।",
      warnUnreadable: "सेव की हुई इंजन की पसंद पढ़ी नहीं जा सकी।",
      missingSome: "{name}: अभी सेट अप नहीं ({missing} नहीं है)",
      missingNone: "{name}: अभी सेट अप नहीं",
      missingOff: "{name}: बंद (LOCAL_MODEL_ENABLED)",
      speedNote: "हर जवाब दिखाता है कि उसमें कितना समय लगा, और यह जवाब के साथ सेव होता है।",
      memfragsOffNote: "लैब के जवाब MemFrags के बिना भेजे जाते हैं। आपकी मुख्य चैट अब भी उनका इस्तेमाल करती हैं।",
      promptRevision: "लैब प्रॉम्प्ट, संशोधन {n}।",
      promptUsingMain: "जब तक आप लैब प्रॉम्प्ट नहीं लिखते, आपका मुख्य कम्पैनियन प्रॉम्प्ट इस्तेमाल होता है।",
      editorIntro: "लैब की चैट में आपके कम्पैनियन प्रॉम्प्ट की जगह इस्तेमाल होता है, ताकि आप मुख्य चैट को छुए बिना बदलाव आज़मा सकें। यह आपके कम्पैनियन प्रॉम्प्ट की कॉपी के रूप में शुरू होता है। इस ब्राउज़र में सेव होता है; हर सेव को नया संशोधन नंबर मिलता है, जो लैब के हर जवाब के साथ दर्ज होता है।",
      editorPlaceholder: "लैब प्रॉम्प्ट यहाँ लिखें या पेस्ट करें…",
      editorCopy: "आपके कम्पैनियन प्रॉम्प्ट की कॉपी। अभी लैब प्रॉम्प्ट के रूप में सेव नहीं है।",
      saveLabPrompt: "लैब प्रॉम्प्ट सेव करें",
      resetPrompt: "मुख्य प्रॉम्प्ट पर वापस जाएँ",
      confirmReset: "पक्का करें",
      cancel: "रद्द करें",
      resetDone: "आपके कम्पैनियन प्रॉम्प्ट पर वापस · संशोधन {n}।",
      resetEmpty: "आपका कम्पैनियन प्रॉम्प्ट खाली है, इसलिए कॉपी करने को कुछ नहीं था।",
      stepAddress: "पता",
      stepKey: "कुंजी",
      stepServer: "मॉडल सर्वर",
      stepCheck: "जाँच",
      chk_not_checked: "जाँचा नहीं गया: पिछला कदम नाकाम रहा।",
      chk_local_off: "लोकल मॉडल बंद है (LOCAL_MODEL_ENABLED)।",
      chk_settings_missing: "Netlify में लोकल मॉडल की सेटिंग्स नहीं हैं ({missing})।",
      chk_no_answer: "{host} से कोई जवाब नहीं। मॉडल चलाने वाला कंप्यूटर स्लीप में या ऑफ़लाइन हो सकता है, या उसकी टनल (जैसे Tailscale Funnel) बंद हो सकती है।",
      chk_answered: "{host} ने जवाब दिया।",
      chk_key_refused: "पोर्टल की कुंजी अस्वीकार हुई। जाँचें कि Netlify में LOCAL_MODEL_API_KEY उसी कुंजी से मिलती है जो आपका प्रॉक्सी या मॉडल सर्वर चाहता है।",
      chk_key_accepted: "कुंजी स्वीकार हुई।",
      chk_loading: "चल रहा है, लेकिन अभी मॉडल लोड हो रहा है। एक मिनट बाद फिर से कोशिश करें।",
      chk_tunnel_open: "पते पर किसी ने जवाब दिया, तो टनल खुली है।",
      chk_nothing_behind: "उसके पीछे किसी ने जवाब नहीं दिया। जाँचें कि आपका प्रॉक्सी (जैसे Caddy) और मॉडल सर्वर (जैसे llama.cpp) दोनों चल रहे हैं।",
      chk_ready: "तैयार। लोड है: {models}।",
      chk_ready_no_name: "तैयार (मॉडल का नाम नहीं बताया गया)।",
      chk_unclear: "साफ़ नहीं है।",
      chk_unexpected: "अनपेक्षित जवाब (स्थिति {status}{error})।"
    })
  });

  // The language Ellivien's menu is set to, or English.
  function language() {
    const value = storageGet(LANGUAGE_KEY);
    return value && Object.prototype.hasOwnProperty.call(STRINGS, value) ? value : 'en';
  }

  // One of the Pod's texts in the portal's language, with {name} filled in.
  function t(key, values) {
    const table = STRINGS[language()];
    const text = (table && table[key]) || STRINGS.en[key] || key;
    if (!values) return text;
    return text.replace(/\{(\w+)\}/g, (match, name) => (values[name] === undefined || values[name] === null ? match : String(values[name])));
  }

  // "Azure", "The local model"…, as the subject of a sentence.
  function who(engine) {
    const found = ENGINES.find((item) => item.id === engine);
    return t(found ? found.who : 'whoEngine');
  }

  // ── Small helpers ────────────────────────────────────────────────────────

  function storageGet(key) {
    try {
      return root.localStorage ? root.localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  }

  function storageSet(key, value) {
    try {
      if (root.localStorage) root.localStorage.setItem(key, value);
    } catch {
      // Private browsing or a full store: the choice lasts until reload.
    }
  }

  // The Password + KV portal signs every request with its session token
  // (buildPortalAuthHeaders, in its index.html). The basic portal has none.
  function authHeaders(extra) {
    const headers = Object.assign({}, extra || {});
    if (typeof root.buildPortalAuthHeaders === 'function') return root.buildPortalAuthHeaders(headers);
    return headers;
  }

  // ── Failures ─────────────────────────────────────────────────────────────

  class PodError extends Error {
    constructor(info) {
      super((info && info.error) || 'The reply failed');
      this.name = 'PodError';
      this.info = Object.assign({}, info || {});
      // What the page's own code reads from a failure: the HTTP status (the
      // password screen and Ellivien Voice Mode both look for 401), and a
      // plain message (Voice Mode shows error.message).
      const status = Number(this.info.status) || (this.info.errorCode === 'signed_out' ? 401 : 0);
      if (status) this.status = status;
      const plain = errorText(this);
      if (plain) this.message = plain;
    }
  }

  // The Pod's own messages, by their code, in the portal's language. The
  // details a message needs (which settings are missing, a status number)
  // come in `params`. Without them (an older server) the server's English
  // is shown instead.
  function podMessage(code, info) {
    const params = info.params && typeof info.params === 'object' ? info.params : {};
    const list = (value) => (Array.isArray(value) ? value.join(', ') : '');
    const simple = {
      local_unreachable: 'errLocalUnreachable',
      reply_timeout: 'errTimeout',
      local_disabled: 'errLocalDisabled',
      lab_engine_unknown: 'errLabEngineUnknown',
      engine_choice_needs_password: 'errEngineNeedsPassword',
      engine_store_not_configured: 'errEngineStore',
      engine_save_failed: 'errEngineSave',
      local_check_failed: 'errLocalCheck',
      flex_busy: 'errFlexBusy',
      flex_cancelled: 'errFlexCancelled',
      flex_still_busy: 'errFlexStillBusy',
      openai_flex_unsupported: 'errOpenaiFlexUnsupported',
      azure_flex_unsupported: 'errAzureFlexUnsupported',
      azure_flex_refused: 'errAzureFlexRefused'
    };
    if (simple[code]) return t(simple[code]);
    if (/^(openai|azure|local)_unreachable$/.test(code)) return t('errUnreachable', { who: who(code.split('_')[0]) });
    if (/^(openai|azure|local)_not_configured$/.test(code) && list(params.missing)) {
      return t('errNotConfigured', { who: who(code.split('_')[0]), missing: list(params.missing) });
    }
    return '';
  }

  // `fallback`: the page's own words for a failure the Pod didn't explain
  // (her current portal says a reply may still have been charged).
  function errorText(error, fallback) {
    const info = error instanceof PodError ? error.info : error && error.info ? error.info : null;
    if (!info) {
      if (fallback) return String(fallback);
      // fetch() itself failed: no answer from the portal's server at all.
      if (error && error.name === 'TypeError') return t('errNoServer');
      return t('errGeneric');
    }
    const code = String(info.errorCode || '');
    const status = Number(info.status) || 0;
    const label = who(info.engine);
    if (status === 401 || code === 'signed_out') return t('errSignedOut');
    // A Flex reply that stopped without finishing may still be charged, so
    // these say to check usage instead of "try again".
    if (info.flex === true && !info.flexCapacity) {
      if (code === 'reply_timeout' || (code === 'openai_error' && status === 504)) return t('errTimeoutFlex');
      if (code === 'cut_off') return t('errCutOffFlex');
      if (/^(openai|azure)_unreachable$/.test(code)) return t('errUnreachableFlex', { who: label });
    }
    if (code === 'cut_off') return t('errCutOff');
    if (code === 'empty_reply') return t('errEmpty', { who: label });
    const own = podMessage(code, info);
    if (own) return own;
    if (status === 429 || info.providerCode === '429' || /rate|quota|busy/i.test(String(info.providerCode || ''))) {
      return t('errBusy', { who: label });
    }
    // The provider's own words stay as the provider wrote them.
    if (/^(openai|azure|local)_error$/.test(code) && info.error) return t('errProvider', { who: label, detail: String(info.error) });
    if (info.error) return String(info.error);
    return status ? t('errHttp', { status }) : t('errGeneric');
  }

  // ── Reading the stream route ─────────────────────────────────────────────

  // Server-sent events, one block per blank line. Comments (": still
  // reading") keep the connection open and are skipped.
  function createEventReader() {
    let pending = '';
    function parseBlock(block) {
      let event = 'message';
      const data = [];
      for (const line of block.split('\n')) {
        if (!line || line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
        if (field === 'event') event = value;
        else if (field === 'data') data.push(value);
      }
      if (!data.length) return null;
      let parsed;
      try {
        parsed = JSON.parse(data.join('\n'));
      } catch {
        return null;
      }
      return { event, data: parsed };
    }
    function take(final) {
      const events = [];
      const blocks = pending.replace(/\r\n?/g, '\n').split('\n\n');
      pending = final ? '' : blocks.pop();
      for (const block of blocks) {
        const parsed = parseBlock(block);
        if (parsed) events.push(parsed);
      }
      return events;
    }
    return {
      push(text) {
        pending += text;
        return take(false);
      },
      end() {
        pending += '\n\n';
        return take(true);
      }
    };
  }

  // Where a reply goes, given the engine and the reply style.
  function chooseRoute(engine, style) {
    return engine === 'openai' && style === 'all-at-once' ? 'openai' : 'stream';
  }

  // ── State ────────────────────────────────────────────────────────────────

  const state = {
    engineStatus: null, // what escape-pod-engine last said
    engineCheckedAt: 0,
    engineProblem: '',
    engineSaving: '',
    replyStyle: storageGet(STYLE_KEY) === 'as-written' ? 'as-written' : 'all-at-once',
    styleLock: null, // { style, reason } while something (speed-test mode) needs one style
    signInTimer: null,
    openingSide: '', // 'lab' or 'main' while switching sides
    pendingExtras: null, // speed numbers and Lab setup for the reply being saved
    lastWindow: null, // how the last message's chat window was picked
    check: null, // the last "Check the local model" result
    checking: false,
    sendingThreadId: '', // the chat a message is going out in
    drawnSide: '', // the side ('main' or 'lab') the controls were last drawn for
    warmup: { controller: null, threadId: '', signature: '', result: null }, // the latest warm-up
    warmupTimer: null,
    lastWakeAt: 0
  };

  // ── The Lab and the current chat ─────────────────────────────────────────

  // Ellivien's page keeps its chats in top-level `threads` and
  // `currentThreadId`, which other scripts on the page can read.
  function currentThread() {
    try {
      // eslint-disable-next-line no-undef
      if (typeof threads === 'object' && threads && typeof currentThreadId === 'string') return threads[currentThreadId] || null;
    } catch {
      // Not on the portal page (tests).
    }
    return null;
  }

  function inLab(thread) {
    return Boolean((thread || currentThread() || {}).lab);
  }

  // ── PulseTap and the Lab ────────────────────────────────────────────────
  // The Lab is for testing: its chats can use their own prompt and engine,
  // so they may or may not be the companion.
  // PulseTap (Ellivien's notifications) remembers the chat you're in, so
  // without this a Lab chat could shape a PulseTap, and a PulseTap could land
  // in a Lab chat. PulseTap's own code isn't changed: the Pod steps in front
  // of two of its steps, and only for the Lab. It finds them by name:
  // queuePulseTapContextSync (named in PulseTap's guide) and
  // addPulseTapMessageToCurrentThread(pulseTap), which adds a PulseTap to the
  // chat pulseTap.threadId names (PulseTap's guide leaves that one to each
  // install, so integrations/pulsetap/README.md asks for this name). If a
  // portal names them differently, nothing changes.
  function threadById(id) {
    try {
      // eslint-disable-next-line no-undef
      if (id && typeof threads === 'object' && threads && threads[id]) return threads[id];
    } catch {
      // Not on the portal page (tests).
    }
    return null;
  }

  // The most recently used chat that isn't in the Lab.
  function latestMainThreadId() {
    try {
      // eslint-disable-next-line no-undef
      if (typeof threads !== 'object' || !threads) return null;
      // eslint-disable-next-line no-undef
      const main = Object.keys(threads).filter((id) => threads[id] && !threads[id].lab);
      // eslint-disable-next-line no-undef
      main.sort((a, b) => (threads[b].updated || 0) - (threads[a].updated || 0));
      return main[0] || null;
    } catch {
      return null;
    }
  }

  function guardPulseTap() {
    // 1. While you're in the Lab, PulseTap keeps the last normal chat it saw.
    const sync = root.queuePulseTapContextSync;
    if (typeof sync === 'function' && !sync.escapePodLab) {
      const guarded = function (...args) {
        if (inLab()) return undefined;
        return sync.apply(this, args);
      };
      guarded.escapePodLab = true;
      root.queuePulseTapContextSync = guarded;
    }
    // 2. A PulseTap that would land in a Lab chat goes to the latest normal chat.
    const add = root.addPulseTapMessageToCurrentThread;
    if (typeof add === 'function' && !add.escapePodLab) {
      const guarded = function (pulseTap, ...rest) {
        if (pulseTap && typeof pulseTap === 'object') {
          const target = threadById(pulseTap.threadId) || currentThread();
          if (target && target.lab) {
            const mainId = latestMainThreadId();
            if (!mainId) throw new Error('Open a normal chat (not the Lab) to add this PulseTap.');
            pulseTap = { ...pulseTap, threadId: mainId };
          }
        }
        return add.call(this, pulseTap, ...rest);
      };
      guarded.escapePodLab = true;
      root.addPulseTapMessageToCurrentThread = guarded;
    }
  }

  // The thread list shows the main chats or the Lab's, never both.
  function showsThread(thread) {
    return Boolean(thread && thread.lab) === inLab();
  }

  // A chat started from the Lab (or while switching to it) belongs to it.
  // (While switching sides, the new chat is still being made from the
  // chat on the other side, so the side being opened decides.)
  function tagNewThread(thread) {
    const lab = state.openingSide ? state.openingSide === 'lab' : inLab();
    if (thread && lab) thread.lab = true;
    return thread;
  }

  function labSettings() {
    let saved = {};
    try {
      saved = JSON.parse(storageGet(LAB_KEY) || '{}') || {};
    } catch {
      saved = {};
    }
    const settings = Object.assign({}, LAB_DEFAULTS, saved);
    if (!ENGINES.some((e) => e.id === settings.engine)) settings.engine = LAB_DEFAULTS.engine;
    settings.speedTest = settings.speedTest !== false;
    settings.memfrags = settings.memfrags !== false;
    if (!STYLES.some((style) => style.id === settings.replyStyle)) settings.replyStyle = LAB_DEFAULTS.replyStyle;
    Object.assign(settings, windowChoice(settings));
    delete settings.chatWindow;
    return settings;
  }

  function windowChoice(saved) {
    const size = Number(saved && saved.minUser);
    const chunk = Number(saved && saved.windowChunk);
    return {
      minUser: WINDOW_SIZES.includes(size) ? size : WINDOW_DEFAULTS.minUser,
      windowChunk: WINDOW_CHUNKS.includes(chunk) ? chunk : WINDOW_DEFAULTS.windowChunk
    };
  }

  // The chunked-trimming choice for the current chat: the Lab's own in the
  // Lab, otherwise the one for main chats (saved on this device).
  function localWindow() {
    if (inLab()) return windowChoice(labSettings());
    let saved = {};
    try {
      saved = JSON.parse(storageGet(LOCAL_WINDOW_KEY) || '{}') || {};
    } catch {
      saved = {};
    }
    return windowChoice(saved);
  }

  function saveLocalWindow(changes) {
    if (inLab()) return saveLabSettings(changes);
    storageSet(LOCAL_WINDOW_KEY, JSON.stringify(Object.assign(localWindow(), changes || {})));
    render();
    return localWindow();
  }

  function saveLabSettings(changes) {
    const next = Object.assign(labSettings(), changes || {});
    storageSet(LAB_KEY, JSON.stringify(next));
    render();
    return next;
  }

  function labPrompt() {
    return String(storageGet(LAB_PROMPT_KEY) || '').trim();
  }

  function labPromptRevision() {
    return Math.max(0, Math.round(Number(storageGet(LAB_PROMPT_REVISION_KEY)) || 0));
  }

  function saveLabPrompt(prompt) {
    const text = String(prompt || '').trim();
    if (text === labPrompt()) return labPromptRevision();
    storageSet(LAB_PROMPT_KEY, text);
    const revision = labPromptRevision() + 1;
    storageSet(LAB_PROMPT_REVISION_KEY, String(revision));
    render();
    return revision;
  }

  // The prompt a message is sent with: the Lab's own in a Lab chat (until
  // one is written, the main prompt), otherwise the page's.
  function systemPrompt(mainPrompt) {
    if (inLab() && labPrompt()) return labPrompt();
    return mainPrompt;
  }

  // ── Which messages are sent ──────────────────────────────────────────────

  // A message sent again right after itself (a resend after a failed reply)
  // counts once. Anything in between, even a partial reply, breaks the run.
  function withoutResends(messages) {
    const rows = [];
    let previous = null;
    messages.forEach((message, index) => {
      const text = message && message.role === 'user' && typeof message.content === 'string' ? message.content.replace(/\r\n?/g, '\n').trim() || null : null;
      if (text !== null && text === previous) rows.pop();
      rows.push({ message, index });
      previous = text;
    });
    return rows.filter(({ message }) => message && (message.role === 'user' || message.role === 'assistant'));
  }

  // Chunked trimming: instead of the window's start moving one message at a
  // time, it waits, and jumps a whole chunk of your messages at once when the
  // window would otherwise drop below its minimum. Between jumps the start of
  // the chat stays the same, so a local model reuses what it already read
  // instead of re-reading nearly everything on every message. The window is
  // never smaller than the minimum.
  function chunkedMessages(messages, minUser, chunk) {
    const rows = withoutResends(Array.isArray(messages) ? messages : []);
    let start = rows.length;
    let users = 0;
    let replies = 0;
    while (start > 0) {
      const { message } = rows[--start];
      if (message.role === 'user') users += 1;
      else replies += 1;
      if (users >= minUser && replies >= minUser) break;
    }
    if (chunk > 0 && start > 0) {
      const userRows = [];
      rows.forEach((row, index) => {
        if (row.message.role === 'user') userRows.push(index);
      });
      const usersBefore = userRows.filter((index) => index < start).length;
      const snapped = Math.floor(usersBefore / chunk) * chunk;
      start = snapped === 0 ? 0 : userRows[snapped];
    }
    return rows.slice(start).map(({ message }) => message);
  }

  // The messages sendMessage() sends. With the local model: chunked
  // trimming. With any other engine: exactly Ellivien's own window.
  function liveMessages(messages, contextWindowSize) {
    const all = Array.isArray(messages) ? messages : [];
    if (chatEngine() === 'local') {
      const choice = localWindow();
      const window = chunkedMessages(all, choice.minUser, choice.windowChunk);
      // Did this message make older ones drop off? (The window without it
      // started earlier.) Shown as ↻ on Lab speed lines.
      const before = chunkedMessages(all.slice(0, -1), choice.minUser, choice.windowChunk);
      const dropped = before.length > 0 && window[0] !== before[0];
      state.lastWindow = { local: true, ...choice, dropped };
      return window;
    }
    state.lastWindow = { local: false, size: contextWindowSize };
    return contextWindowSize === 0 ? all : all.slice(-contextWindowSize);
  }

  // Speed tests are a Lab thing; main chats don't have them.
  function speedTestOn() {
    return inLab() ? labSettings().speedTest : false;
  }

  function setSpeedTest(on) {
    if (inLab()) saveLabSettings({ speedTest: Boolean(on) });
  }

  // Whether the server has Ellivien MemFrags connected (hooks.cjs says so).
  // Only then does the Lab show its MemFrags switch.
  function memfragsConnected() {
    return Boolean(state.engineStatus && state.engineStatus.memfrags === true);
  }

  // MemFrags in Lab replies: on unless the Lab's switch is off. Main chats
  // always use it.
  function memfragsOn() {
    return labSettings().memfrags;
  }

  function setMemfrags(on) {
    if (inLab()) saveLabSettings({ memfrags: Boolean(on) });
  }

  // ── Flex on Azure ────────────────────────────────────────────────────────
  //
  // Like Ellivien's "Use Flex processing" for OpenAI: off unless chosen, and
  // saved on this device. Offered when the server says the Azure deployment
  // can take Flex (AZURE_OPENAI_FLEX) and the page is Ellivien's current portal,
  // whose "Flex is busy" dialog it shares.

  function azureFlexOn() {
    return storageGet(AZURE_FLEX_KEY) === 'on';
  }

  function azureFlexAvailable() {
    const status = state.engineStatus;
    const azure = status && status.engines ? status.engines.azure : null;
    return Boolean(azure && azure.flex === true) && typeof root.chooseFlexRetry === 'function';
  }

  function setAzureFlex(on) {
    storageSet(AZURE_FLEX_KEY, on ? 'on' : 'off');
    renderSetting();
  }

  // ── Local-model warm-ups ─────────────────────────────────────────────────
  //
  // A local model can skip re-reading the start of a request that matches the
  // one before it. So right after each reply, and when a chat is opened, the
  // chat so far goes to the model ahead of time (escape-pod-local-warmup),
  // asking for one token. When you send, only your new words and the notes
  // that change are left to read.
  //
  // The warm-up is the window your next message will get, as if it were
  // already sent: when that message will make older ones drop off, the drop
  // and its full re-read happen now, while you read and type.
  //
  // A message sent in the same chat lets a warm-up still reading finish (the
  // message needs that same reading, and waits right behind it). A warm-up
  // for another chat is stopped.

  // Always on while the local model answers, in main chats and the Lab.
  function warmupsOn() {
    return chatEngine() === 'local';
  }

  // The window the next message will get, without that message.
  function nextWindow(thread) {
    const all = Array.isArray(thread && thread.messages) ? thread.messages : [];
    const choice = localWindow();
    const next = { role: 'user', content: '' };
    return chunkedMessages(all.concat([next]), choice.minUser, choice.windowChunk).filter((message) => message !== next);
  }

  // What the next message will start with: the prompt as Ellivien's
  // sendMessage() builds it (with the Lab's prompt in the Lab), then the
  // window. Null without a prompt.
  function warmupMessages(thread) {
    const main = mainPrompt();
    if (!main) return null;
    const time = typeof root.getLocalTimeContext === 'function' ? String(root.getLocalTimeContext() || '') : '';
    const prompt = systemPrompt(main);
    return sendable([{ role: 'system', content: time ? `${prompt}\n\n${time}` : prompt }, ...nextWindow(thread)]);
  }

  function warmupSignature(thread, messages) {
    const last = messages[messages.length - 1] || {};
    const lastText = typeof last.content === 'string' ? last.content : JSON.stringify(last.content || '');
    const choice = localWindow();
    return [
      thread.id,
      messages.length,
      (thread.messages || []).length,
      `${lastText.length}:${lastText.slice(-40)}`,
      inLab(thread) ? `lab:${labPromptRevision()}:${labSettings().engine}:${memfragsConnected() ? memfragsOn() : ''}` : 'main',
      `${choice.minUser}/${choice.windowChunk}`,
      String(messages[0].content).replace(/\n\nThe user[’']s device currently reports [^\n]*$/, '').length
    ].join('|');
  }

  function scheduleWarmup() {
    clearTimeout(state.warmupTimer);
    state.warmupTimer = setTimeout(() => {
      state.warmupTimer = null;
      runWarmup();
    }, 0);
  }

  function stopWarmup() {
    if (state.warmup.controller) state.warmup.controller.abort();
    state.warmup = { controller: null, threadId: '', signature: '', result: null };
  }

  async function runWarmup() {
    if (!state.engineStatus || !warmupsOn() || state.sendingThreadId) return;
    if (root.navigator && root.navigator.onLine === false) return;
    const doc = root.document;
    if (doc && doc.visibilityState === 'hidden') return;
    const thread = currentThread();
    if (!thread || !thread.id) return;
    const messages = warmupMessages(thread);
    if (!messages) return;
    const signature = warmupSignature(thread, messages);
    if (state.warmup.signature === signature) return;
    stopWarmup();
    const controller = typeof root.AbortController === 'function' ? new root.AbortController() : null;
    const warmup = { controller, threadId: thread.id, signature, result: null };
    state.warmup = warmup;
    const lab = inLab(thread);
    const labEngine = lab && state.engineStatus.canSwitch ? labSettings().engine : '';
    const memfrags = lab && memfragsConnected() ? memfragsOn() : null;
    try {
      const response = await root.fetch(ROUTES.warmup, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        ...(controller ? { signal: controller.signal } : {}),
        body: JSON.stringify({
          messages,
          ...(labEngine ? { engine: labEngine } : {}),
          ...(memfrags === false ? { memfrags: false } : {})
        })
      });
      warmup.result = await readJson(response);
    } catch {
      // Only a head start: failing or being stopped changes nothing.
      warmup.result = { warmed: false, reason: 'stopped' };
    } finally {
      warmup.controller = null;
    }
  }

  // A message is going out in `thread`: no new warm-up starts, and one for
  // another chat is stopped. One still reading this chat is left to finish.
  function beforeSend(thread) {
    clearTimeout(state.warmupTimer);
    state.warmupTimer = null;
    state.sendingThreadId = (thread && thread.id) || 'sending';
    if (state.warmup.controller && state.warmup.threadId !== (thread && thread.id)) stopWarmup();
  }

  // ── Waking the chat function while you type ──────────────────────────────

  // A function that hasn't run for a while starts cold, which adds a moment
  // to the first reply after a pause. While you type, the Pod's chat
  // function gets a small ping (at most once a minute) so it's already
  // running when you send. Only when the reply will go through the Pod.
  const WAKE_EVERY_MS = 60 * SECOND;

  function wakeChatFunction(now = Date.now()) {
    if (!state.engineStatus || !root.fetch) return false;
    if (now - state.lastWakeAt < WAKE_EVERY_MS) return false;
    if (root.navigator && root.navigator.onLine === false) return false;
    if (!inLab() && chooseRoute(currentEngine(), replyStyle()) === 'openai') return false;
    state.lastWakeAt = now;
    root
      .fetch(ROUTES.stream, { method: 'POST', headers: authHeaders({ 'X-Escape-Pod-Wake': '1' }), keepalive: true })
      .catch(() => {});
    return true;
  }

  // Which engine answers in the current chat: the Lab's own choice in the
  // Lab (Password + KV portals), otherwise the portal's.
  function chatEngine() {
    const status = state.engineStatus;
    if (inLab() && status && status.canSwitch) return labSettings().engine;
    return currentEngine();
  }

  function currentEngine() {
    if (state.engineStatus && state.engineStatus.engine) return state.engineStatus.engine;
    return storageGet(ENGINE_CACHE_KEY) || '';
  }

  // How replies appear: the Lab has its own choice (As it's written unless
  // changed), main chats theirs. Speed tests need the first word, so while
  // speed test mode is on, replies stream as they're written.
  function replyStyle() {
    if (state.styleLock) return state.styleLock.style;
    if (speedTestOn()) return 'as-written';
    return inLab() ? labSettings().replyStyle : state.replyStyle;
  }

  function setReplyStyle(style) {
    if (!STYLES.some((s) => s.id === style)) return replyStyle();
    if (inLab()) {
      saveLabSettings({ replyStyle: style });
      return replyStyle();
    }
    state.replyStyle = style;
    storageSet(STYLE_KEY, style);
    render();
    return replyStyle();
  }

  // For speed-test mode (step 7): holds the reply style on one value and
  // grays out the other button, with a reason shown under them.
  function lockReplyStyle(style, reason) {
    if (!STYLES.some((s) => s.id === style)) return;
    state.styleLock = { style, reason: String(reason || '') };
    render();
  }

  function unlockReplyStyle() {
    state.styleLock = null;
    render();
  }

  // ── Showing a reply ──────────────────────────────────────────────────────

  function nearBottom(container) {
    return container.scrollHeight - container.scrollTop - container.clientHeight < 120;
  }

  function makeBubble(doc, container, render) {
    const div = doc.createElement('div');
    div.className = 'message assistant';
    container.appendChild(div);
    return {
      div,
      show(text) {
        const follow = nearBottom(container);
        div.innerHTML = render(text);
        if (follow) container.scrollTop = container.scrollHeight;
      },
      remove() {
        if (typeof div.remove === 'function') div.remove();
      }
    };
  }

  // Ellivien Voice Mode adds a read-aloud button to each companion reply in
  // the page's displayMessage(). The Pod draws its replies itself, so it adds
  // the button itself, once the whole reply is in. Without Voice Mode there's
  // nothing to add.
  function addReadAloud(div, text) {
    if (typeof root.addVoiceModeReadAloud !== 'function') return;
    try {
      root.addVoiceModeReadAloud(div, text);
    } catch (error) {
      console.warn('[escape-pod] read-aloud button unavailable:', error && error.message);
    }
  }

  function addNote(doc, container, text) {
    const note = doc.createElement('div');
    note.className = 'escape-pod-note';
    note.setAttribute('role', 'status');
    note.textContent = text;
    container.appendChild(note);
    container.scrollTop = container.scrollHeight;
  }

  // Only who said it and what was said go to the engine. Saved messages keep
  // their own notes (Ellivien's Password + KV timestamps, the Lab's speed-test
  // and setup notes), which OpenAI refuses. The server cleans them again
  // (engines.cjs, providerMessages).
  function sendable(messages) {
    return (Array.isArray(messages) ? messages : []).map((message) =>
      message && typeof message === 'object' ? { role: message.role, content: message.content } : message
    );
  }

  async function readJson(response) {
    try {
      return await response.json();
    } catch {
      return {};
    }
  }

  /*
     Gets one reply and shows it. Returns the reply's text, for the thread.
     options: messages, reasoningEffort, verbosity (as Ellivien's page sends
     them); thread (the chat it's for); typing (the typing dots); container
     (#messages); render (the page's renderMessageMarkup); signal (optional,
     Ellivien Voice Mode's cancel); useFlex and chooseFlexRetry (optional,
     from Ellivien's current portal: her "Use Flex processing" choice for this
     message, and her "Flex is busy" dialog). The reply is drawn only if its
     chat is still open; it's returned either way. Throws a PodError when no words arrived;
     words that did arrive are kept, with a note saying what happened. A
     cancelled reply is removed and the cancel is thrown as it came. Speed numbers and the Lab setup wait in
     replyExtras() for the page to save with the reply.
  */
  async function getReply(options) {
    const opts = options || {};
    beforeSend(opts.thread || currentThread());
    try {
      return await sendReply(opts);
    } finally {
      state.sendingThreadId = '';
    }
  }

  /*
     Flex, as on Ellivien's page: Standard unless chosen. Flex being busy
     (nothing charged) never retries by itself: her dialog asks whether to
     try Flex again after the suggested wait, use Standard for this message
     only, or cancel, up to FLEX_MAX_RETRIES times. Ellivien's choice
     (useFlex) is for OpenAI; the Pod's "Flex on Azure" is for Azure. Both
     go with every message and each applies only to its own engine, so the
     choice holds whichever engine answers.
  */
  async function sendReply(opts) {
    const flex = {
      // Sent only when the page is Ellivien's current portal (it passes her
      // choice); an older page sends exactly what it always did.
      openai: typeof opts.useFlex === 'boolean' ? opts.useFlex : undefined,
      azure: azureFlexOn()
    };
    const choose = flexChooser(opts);
    const signal = opts.signal || null;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await sendOnce(opts, flex);
      } catch (error) {
        const info = error instanceof PodError ? error.info : null;
        if (!info || info.flexCapacity !== true || !choose) throw error;
        if (attempt >= FLEX_MAX_RETRIES) throw new PodError({ errorCode: 'flex_still_busy', engine: info.engine });
        const suggested = Number(info.retryMs);
        const delay = info.retryMs !== null && info.retryMs !== undefined && Number.isFinite(suggested) && suggested >= 0
          ? suggested
          : 1000 * 2 ** attempt + Math.random() * 500;
        const choice = await choose(delay);
        if (signal && signal.aborted) throw signal.reason || Object.assign(new Error('The reply was cancelled'), { name: 'AbortError' });
        if (choice === 'retry') continue;
        if (choice === 'standard') {
          // Full price for this message only.
          if (flex.openai !== undefined) flex.openai = false;
          flex.azure = false;
          continue;
        }
        throw new PodError({ errorCode: 'flex_cancelled', engine: info.engine });
      }
    }
  }

  // Ellivien's "Flex is busy" dialog: passed in by the page's edit, or found
  // on the page (a function her index.html defines). null on older pages.
  function flexChooser(opts) {
    if (typeof opts.chooseFlexRetry === 'function') return opts.chooseFlexRetry;
    if (typeof root.chooseFlexRetry === 'function') return (delay) => root.chooseFlexRetry(delay);
    return null;
  }

  async function sendOnce(opts, flex) {
    const doc = opts.document || root.document;
    const fetcher = opts.fetch || root.fetch.bind(root);
    const render = opts.render || ((text) => String(text));
    const container = opts.container;
    const thread = opts.thread || currentThread();
    const lab = inLab(thread);
    const sentAt = Date.now();
    // A slow reply (Flex especially) can arrive after you've opened another
    // chat. It's still saved to its own chat, but drawn only if that chat is
    // the one showing, as on Ellivien's page.
    const stillOpen = () => {
      const open = currentThread();
      return !thread || !open || open === thread || (open.id !== undefined && open.id === thread.id);
    };
    // Ellivien Voice Mode cancels a turn (closing voice mode, talking over
    // the reply) with an AbortSignal. A cancelled reply leaves nothing behind.
    const signal = opts.signal || null;
    const cancelled = () => Boolean(signal && signal.aborted);
    const cancelError = () => signal.reason || Object.assign(new Error('The reply was cancelled'), { name: 'AbortError' });
    state.pendingExtras = null;
    const style = replyStyle();
    const timing = lab ? labSettings().speedTest : speedTestOn();
    // Only Ellivien's OpenAI route depends on the engine being known here.
    // Another device may have switched it, so an old reading is checked
    // again first. If it can't be read, the stream route decides.
    if (style === 'all-at-once' && Date.now() - state.engineCheckedAt > ENGINE_FRESH_MS) {
      await refreshEngine();
    }
    // The Lab's own engine depends on knowing whether this portal can switch.
    if (lab && !state.engineStatus) await refreshEngine();
    if (lab && !state.engineStatus) {
      throw new PodError({ errorCode: 'lab_engine_unknown', error: STRINGS.en.errLabEngineUnknown });
    }
    const engine = state.engineProblem || !state.engineStatus ? '' : state.engineStatus.engine;
    const labEngine = lab && state.engineStatus && state.engineStatus.canSwitch ? labSettings().engine : '';
    // The Lab's MemFrags switch, as it was when this message was sent.
    const memfrags = lab && memfragsConnected() ? memfragsOn() : null;
    const useFlex = flex && flex.openai !== undefined ? { useFlex: flex.openai } : {};
    const messages = sendable(opts.messages);
    const body = JSON.stringify({
      messages,
      reasoningEffort: opts.reasoningEffort,
      verbosity: opts.verbosity,
      ...(labEngine ? { engine: labEngine } : {}),
      ...(memfrags === false ? { memfrags: false } : {}),
      ...useFlex,
      ...(flex && flex.azure ? { azureFlex: true } : {})
    });
    const removeTyping = () => {
      if (opts.typing && typeof opts.typing.remove === 'function') opts.typing.remove();
    };
    if (cancelled()) throw cancelError();
    const keep = (extras) => {
      state.pendingExtras = extras;
    };

    if (!lab && chooseRoute(engine, style) === 'openai') {
      // Ellivien's own route, the same request her page sends (with her
      // Flex choice, on her current portal).
      const flexSent = useFlex.useFlex === true;
      const response = await fetcher(ROUTES.openai, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ messages, reasoningEffort: opts.reasoningEffort, verbosity: opts.verbosity, ...useFlex }),
        ...(signal ? { signal } : {})
      });
      const data = await readJson(response);
      if (cancelled()) throw cancelError();
      if (!response.ok) {
        // Her proxy's word for Flex being busy (nothing charged).
        if (flexSent && response.status === 429 && data.flexCapacity === true) {
          throw new PodError({
            errorCode: 'flex_busy',
            status: 429,
            engine: 'openai',
            flex: true,
            flexCapacity: true,
            retryMs: typeof data.retryMs === 'number' ? data.retryMs : null
          });
        }
        if (flexSent && response.status === 400 && data.error === 'Invalid Flex selection') {
          throw new PodError({ errorCode: 'openai_flex_unsupported', status: 400, engine: 'openai' });
        }
        throw new PodError({
          error: typeof data.error === 'string' ? data.error : '',
          errorCode: response.status === 401 ? 'signed_out' : 'openai_error',
          status: response.status,
          engine: 'openai',
          ...(flexSent ? { flex: true } : {})
        });
      }
      const text = data.message || (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content);
      if (!text) throw new PodError({ errorCode: 'empty_reply', engine: 'openai' });
      removeTyping();
      if (stillOpen()) {
        const shown = makeBubble(doc, container, render);
        shown.show(text);
        addReadAloud(shown.div, text);
      }
      return text;
    }

    const response = await fetcher(ROUTES.stream, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json', Accept: 'text/event-stream' }),
      body,
      ...(signal ? { signal } : {})
    });
    const type = (response.headers && response.headers.get('content-type')) || '';
    if (!response.ok || !type.includes('text/event-stream') || !response.body) {
      const data = await readJson(response);
      throw new PodError(Object.assign({ status: response.status }, data));
    }

    const answeredBy = response.headers.get('x-escape-pod-engine') || labEngine || engine;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const events = createEventReader();
    let text = '';
    let bubble = null;
    let finished = false;
    let cutOff = false;
    let cutOffFlex = false;
    let problem = null;
    let firstWordAt = 0;
    let model = '';
    let timings = null;
    let serviceTier = '';
    let settingsDropped = [];

    const handle = (event) => {
      if (event.event === 'message' && event.data && typeof event.data.text === 'string') {
        if (!firstWordAt && event.data.text) firstWordAt = Date.now();
        text += event.data.text;
        if (style === 'as-written' && text && (bubble || stillOpen())) {
          if (!bubble) {
            removeTyping();
            bubble = makeBubble(doc, container, render);
          }
          bubble.show(text);
        }
      } else if (event.event === 'meta') {
        if (event.data && event.data.model) model = String(event.data.model);
        // Settings Azure refused for this reply (it answered without them).
        if (event.data && Array.isArray(event.data.settingsDropped)) settingsDropped = event.data.settingsDropped.map(String);
      } else if (event.event === 'done') {
        finished = true;
        if (event.data && event.data.model) model = String(event.data.model);
        if (event.data && event.data.timings) timings = event.data.timings;
        if (event.data && event.data.serviceTier) serviceTier = String(event.data.serviceTier);
      } else if (event.event === 'cut-off') {
        cutOff = true;
        if (event.data && event.data.flex === true) cutOffFlex = true;
      }
      else if (event.event === 'pod-error') problem = Object.assign({ engine: answeredBy }, event.data);
    };

    // A cancel stops the reading (fetch does this itself for a real network
    // stream; this covers any other), and takes away the words drawn so far.
    const stopReading = () => {
      Promise.resolve(reader.cancel()).catch(() => {});
    };
    const dropCancelled = () => {
      if (bubble) bubble.remove();
      throw cancelError();
    };
    if (signal) signal.addEventListener('abort', stopReading, { once: true });
    try {
      if (cancelled()) stopReading();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        events.push(decoder.decode(value, { stream: true })).forEach(handle);
      }
    } catch (error) {
      if (cancelled()) dropCancelled();
      throw error;
    } finally {
      if (signal) signal.removeEventListener('abort', stopReading);
    }
    if (cancelled()) dropCancelled();
    events.push(decoder.decode()).forEach(handle);
    events.end().forEach(handle);
    const doneAt = Date.now();

    // A stream that ended without saying it finished lost its connection.
    if (!finished && !problem) cutOff = true;

    if (!text) {
      if (problem) throw new PodError(problem);
      if (cutOff) throw new PodError({ errorCode: 'cut_off', engine: answeredBy, ...(cutOffFlex ? { flex: true } : {}) });
      throw new PodError({ errorCode: 'empty_reply', engine: answeredBy });
    }

    removeTyping();
    const drawn = stillOpen();
    if (!bubble && drawn) {
      bubble = makeBubble(doc, container, render);
    }
    if (drawn) {
      bubble.show(text);
      addReadAloud(bubble.div, text);
    }

    const speedTest = timing
      ? buildSpeedTest({ sentAt, firstWordAt, doneAt, engine: answeredBy, model, timings, serviceTier, failed: problem ? 'stopped' : cutOff ? 'cut off' : '', dropped: Boolean(state.lastWindow && state.lastWindow.local && state.lastWindow.dropped), settingsDropped })
      : null;
    // A Lab chat answered by the local model is named after the model on its
    // first reply ("Gemma 4 26B-A4B #2"), as in the portal the Pod came from.
    if (lab && thread && answeredBy === 'local' && model && !thread.labTitled) {
      const firstReply = !(thread.messages || []).some((message) => message && message.role === 'assistant');
      if (firstReply) {
        thread.title = nextLabTitle(prettyModelName(model));
        thread.labTitled = true;
      }
    }
    const extras = {};
    if (speedTest) extras.speedTest = speedTest;
    if (lab) extras.labSetup = labSetupStamp(answeredBy, model, memfrags);
    if (Object.keys(extras).length) keep(extras);
    if (speedTest && drawn) addSpeedLine(doc, container, speedTest);

    if (drawn && problem) addNote(doc, container, t('noteStopped', { error: errorText(new PodError(problem)) }));
    else if (drawn && cutOff) addNote(doc, container, t('noteCutOff'));
    return text;
  }

  // What the page saves with the reply it just got (speed numbers, the Lab
  // setup), once; {} when there's nothing.
  function replyExtras() {
    const extras = state.pendingExtras || {};
    state.pendingExtras = null;
    // The page saves the reply right after this: then warm up for the next.
    scheduleWarmup();
    return extras;
  }

  // ── Speed tests ──────────────────────────────────────────────────────────

  // The local model's own numbers, from llama.cpp's `timings` (passed on by
  // the stream route): tokens reused from its cache, tokens read fresh, and
  // how long reading and writing took. Other servers send none.
  function localNumbers(timings) {
    if (!timings || typeof timings !== 'object') return null;
    const whole = (value) => (value !== undefined && value !== null && Number.isFinite(Number(value)) ? Math.round(Number(value)) : null);
    const numbers = {
      cached: whole(timings.cache_n),
      uncached: whole(timings.prompt_n),
      readMs: whole(timings.prompt_ms),
      written: whole(timings.predicted_n),
      writeMs: whole(timings.predicted_ms)
    };
    return Object.values(numbers).some((value) => value !== null) ? numbers : null;
  }

  // One reply's numbers, measured from tapping Send.
  function buildSpeedTest({ sentAt, firstWordAt, doneAt, engine, model, timings, serviceTier, failed, dropped, settingsDropped }) {
    const local = localNumbers(timings);
    return {
      ...(dropped ? { dropped: true } : {}),
      ...(settingsDropped && settingsDropped.length ? { settingsDropped: settingsDropped.slice() } : {}),
      firstWordMs: firstWordAt ? Math.round(firstWordAt - sentAt) : null,
      totalMs: Math.round(doneAt - sentAt),
      ...(engine ? { engine } : {}),
      ...(model ? { model } : {}),
      ...(tierName(serviceTier) ? { tier: String(serviceTier) } : {}),
      ...(local ? { local } : {}),
      ...(failed ? { failed } : {})
    };
  }

  function seconds(ms) {
    return `${(Math.max(0, Number(ms) || 0) / 1000).toFixed(1)} s`;
  }

  function count(value) {
    return Number.isFinite(Number(value)) && value !== null ? Number(value).toLocaleString('en-US') : '—';
  }

  // Writing pace in tokens a second, or null.
  function writingSpeed(local) {
    if (!local || !local.written || !local.writeMs) return null;
    return Math.round((local.written / (local.writeMs / 1000)) * 10) / 10;
  }

  // "gemma-4-26b-a4b-it" → "Gemma 4 26B-A4B"; "ministral-3-14b-instruct-2512"
  // → "Ministral 3 14B".
  function prettyModelName(raw) {
    const base = String(raw || '')
      .split('/')
      .pop()
      .replace(/\.gguf$/i, '')
      .replace(/[:@].*$/, '')
      // A quantization tag ("q4_k_m", "iq3_xs", "f16") isn't part of the name.
      .replace(/[-_.](?:i?q\d|bf16|f16|f32)[a-z0-9_]*$/i, '');
    const words = base
      .split(/[-_\s]+/)
      .filter(Boolean)
      .filter((word) => !/^(?:instruct|it|chat|gguf|q\d.*|\d{4,})$/i.test(word));
    const parts = [];
    words.forEach((word) => {
      if (/^a\d+(?:\.\d+)?b$/i.test(word) && parts.length && /B$/.test(parts[parts.length - 1])) {
        parts[parts.length - 1] += `-${word.toUpperCase()}`;
      } else if (/^\d+(?:\.\d+)?[bm]$/i.test(word)) {
        parts.push(word.toUpperCase());
      } else {
        parts.push(word.charAt(0).toUpperCase() + word.slice(1));
      }
    });
    return parts.join(' ') || 'Local model';
  }

  // The tier OpenAI or Azure says answered: Flex or Standard. Names, so the
  // same in every language (as in the Flex settings and messages).
  function tierName(tier) {
    return { flex: 'Flex', default: 'Standard', priority: 'Priority' }[String(tier || '').toLowerCase()] || '';
  }

  // Which engine answered: the local model by its own name when reported.
  function engineName(speedTest) {
    if (!speedTest) return '';
    if (speedTest.engine === 'local') return speedTest.model ? prettyModelName(speedTest.model) : 'local model';
    return { openai: 'OpenAI', azure: 'Azure' }[speedTest.engine] || '';
  }

  // "Local model: read 3.7 s (847 new, 3,415 cached) · wrote 6.2 s (167 tokens, 26.9/s)"
  function formatLocalNumbers(local) {
    if (!local) return '';
    const parts = [];
    if (local.readMs !== null || local.uncached !== null) {
      parts.push(t('speedRead', { s: local.readMs !== null ? seconds(local.readMs) : '—', fresh: count(local.uncached), cached: count(local.cached) }));
    }
    if (local.writeMs !== null || local.written !== null) {
      const speed = writingSpeed(local);
      const wrote = { s: local.writeMs !== null ? seconds(local.writeMs) : '—', n: count(local.written) };
      parts.push(speed !== null ? t('speedWroteRate', Object.assign(wrote, { rate: speed.toFixed(1) })) : t('speedWrote', wrote));
    }
    return parts.length ? t('speedLocal', { parts: parts.join(' · ') }) : '';
  }

  // "⏱ First word 1.2 s · done 4.8 s · Gemma 4 26B-A4B"
  function formatSpeedTest(speedTest) {
    if (!speedTest) return '';
    const parts = [speedTest.firstWordMs === null || speedTest.firstWordMs === undefined ? t('speedNoFirst') : t('speedFirst', { s: seconds(speedTest.firstWordMs) })];
    const total = seconds(speedTest.totalMs);
    // `failed` is saved in English ('stopped' or 'cut off').
    if (speedTest.failed === 'stopped') parts.push(t('speedStoppedAfter', { s: total }));
    else if (speedTest.failed === 'cut off') parts.push(t('speedCutAfter', { s: total }));
    else if (speedTest.failed) parts.push(`${speedTest.failed} ${total}`);
    else parts.push(t('speedDone', { s: total }));
    const name = engineName(speedTest);
    if (name) parts.push(speedTest.engine === 'local' && name === 'Local model' ? t('engineLocal') : name);
    if (tierName(speedTest.tier)) parts.push(tierName(speedTest.tier));
    if (speedTest.dropped) parts.push(`↻ ${t('speedDropped')}`);
    const local = formatLocalNumbers(speedTest.local);
    return `⏱ ${parts.join(' · ')}${local ? `\n${local}` : ''}`;
  }

  function speedLine(doc, speedTest) {
    const line = doc.createElement('div');
    line.className = 'escape-pod-speed';
    line.textContent = formatSpeedTest(speedTest);
    return line;
  }

  function addSpeedLine(doc, container, speedTest) {
    container.appendChild(speedLine(doc, speedTest));
  }

  // After the page draws a chat: the speed line under each timed reply.
  // A fresh device restoring its chats from the cloud opens the newest one,
  // which can be a Lab chat. So the first time this device draws a chat: if
  // it's a Lab chat and this device has never used the Lab, the newest main
  // chat opens instead. After that, the side the device last showed is
  // remembered, and kept on reload.
  let sideSettled = false;
  function settleSide() {
    const thread = currentThread();
    if (!thread) return;
    if (!sideSettled) {
      sideSettled = true;
      const usedLabHere = storageGet(SIDE_KEY) === 'lab' || storageGet(LAB_KEY) !== null || storageGet(LAB_PROMPT_KEY) !== null;
      if (thread.lab && !usedLabHere && typeof root.switchThread === 'function') {
        const all = typeof threads === 'object' && threads ? Object.values(threads) : []; // eslint-disable-line no-undef
        const newestMain = all.filter((item) => item && !item.lab).sort((a, b) => (Number(b.updated) || 0) - (Number(a.updated) || 0))[0];
        if (newestMain) {
          // After the page finishes drawing this chat.
          setTimeout(() => {
            root.switchThread(newestMain.id);
            if (typeof root.renderThreadList === 'function') root.renderThreadList();
            render();
          }, 0);
          return;
        }
      }
    }
    storageSet(SIDE_KEY, inLab() ? 'lab' : 'main');
  }

  function afterRender() {
    guardPulseTap();
    settleSide();
    // The page drew a chat from the other side than the controls show: for
    // example a Lab chat opened just after the password was entered (the
    // controls were first drawn behind the password screen, before any chat
    // was open). Draw them again for this side.
    if (state.drawnSide !== (inLab() ? 'lab' : 'main')) drawControls();
    // A chat was opened (or drawn again): warm it up if it isn't already.
    scheduleWarmup();
    const doc = root.document;
    const thread = currentThread();
    if (!doc || !thread || !Array.isArray(thread.messages)) return;
    thread.messages.forEach((message, index) => {
      if (!message || message.role !== 'assistant' || !message.speedTest) return;
      const div = doc.querySelector(`#messages [data-message-index="${index}"]`);
      if (div && typeof div.insertAdjacentElement === 'function') div.insertAdjacentElement('afterend', speedLine(doc, message.speedTest));
    });
  }

  // The next free "Name #n" among the Lab's chats.
  function nextLabTitle(name) {
    const pattern = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} #(\\d+)$`);
    const all = typeof threads === 'object' && threads ? Object.values(threads) : []; // eslint-disable-line no-undef
    const used = all.filter((thread) => thread && thread.lab).map((thread) => Number((String(thread.title || '').match(pattern) || [])[1] || 0));
    return `${name} #${Math.max(0, ...used) + 1}`;
  }

  // What a Lab reply was made with.
  // `memfrags` is the MemFrags switch when the message was sent (null when
  // MemFrags isn't connected, and then not recorded).
  function labSetupStamp(engine, model, memfrags = null) {
    const window = state.lastWindow || {};
    return {
      engine: engine || '',
      model: model || '',
      promptRevision: labPrompt() ? labPromptRevision() : 0,
      ...(typeof memfrags === 'boolean' ? { memfrags } : {}),
      ...(window.local ? { minUser: window.minUser, windowChunk: window.windowChunk } : { contextWindow: window.size === undefined ? null : window.size }),
      podVersion: VERSION
    };
  }

  function shortText(text, max = 60) {
    const value = String(text || '').replace(/\s+/g, ' ').trim();
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  }

  // The chat's speed tests (and, in the Lab, what each reply was made with)
  // as Markdown, for comparing setups.
  function speedTestMarkdown(thread, exportedAt = new Date()) {
    const rows = [];
    let lastUser = '';
    for (const message of (thread && Array.isArray(thread.messages) ? thread.messages : [])) {
      if (message && message.role === 'user') lastUser = typeof message.content === 'string' ? message.content : '';
      if (message && message.role === 'assistant' && (message.speedTest || message.labSetup)) {
        rows.push({ message: shortText(lastUser) || '(no message)', speed: message.speedTest || null, setup: message.labSetup || null });
      }
    }
    const timed = rows.filter((row) => row.speed);
    const withLocal = timed.some((row) => row.speed.local);
    const cell = (ms) => (ms === null || ms === undefined ? '—' : (Math.max(0, Number(ms) || 0) / 1000).toFixed(1));
    const lines = [
      `# Speed test: ${(thread && thread.title) || 'New conversation'}`,
      '',
      `${thread && thread.lab ? 'Lab chat' : 'Chat'} · exported ${exportedAt.toLocaleString('en-US')} · GPT-5.1, GPT-5.5, & GPT-5.6 Sol Escape Pod ${VERSION}`,
      ''
    ];
    if (!timed.length) {
      lines.push('No timed replies in this chat yet.');
    } else {
      lines.push(
        `| # | Message | Engine | First word (s) | Done (s) |${withLocal ? ' Reading (s) | Writing (s) | Tokens written | Writing speed (tokens/s) | Cached tokens | Uncached tokens |' : ''}`,
        `| --- | --- | --- | --- | --- |${withLocal ? ' --- | --- | --- | --- | --- | --- |' : ''}`
      );
      timed.forEach((row, index) => {
        const s = row.speed;
        const local = s.local;
        const localCells = local
          ? [cell(local.readMs), cell(local.writeMs), count(local.written), writingSpeed(local) === null ? '—' : writingSpeed(local).toFixed(1), count(local.cached), count(local.uncached)]
          : ['—', '—', '—', '—', '—', '—'];
        lines.push(
          `| ${index + 1} | ${row.message.replace(/\|/g, '\\|')} | ${engineName(s) ? `${engineName(s)}${tierName(s.tier) ? ` (${tierName(s.tier)})` : ''}` : '—'} | ${cell(s.firstWordMs)} | ${s.failed ? `${cell(s.totalMs)} (${s.failed})` : cell(s.totalMs)} |${withLocal ? ` ${localCells.join(' | ')} |` : ''}`
        );
      });
      const done = timed.filter((row) => !row.speed.failed);
      const avg = (key) => (done.length ? done.reduce((sum, row) => sum + (Number(row.speed[key]) || 0), 0) / done.length : 0);
      const unfinished = timed.length - done.length;
      lines.push('', `Average: first word ${cell(avg('firstWordMs'))} s, done ${cell(avg('totalMs'))} s (${done.length} ${done.length === 1 ? 'reply' : 'replies'}${unfinished ? `; ${unfinished} without a full reply, not counted` : ''}).`);
      // Azure refused a setting, so that reply used the model's own default.
      const refused = timed.map((row, index) => ({ index, fields: row.speed.settingsDropped })).filter((item) => Array.isArray(item.fields) && item.fields.length);
      if (refused.length) {
        lines.push('', "## Settings Azure didn't accept", '', "Those replies used the model's own default instead.", '');
        for (const item of refused) lines.push(`- Reply ${item.index + 1}: ${item.fields.join(', ')}`);
      }
    }
    const setups = rows.filter((row) => row.setup);
    if (setups.length) {
      lines.push('', '## Lab setup', '');
      const seen = new Set();
      setups.forEach((row, index) => {
        const setup = row.setup;
        const window = setup.minUser
          ? `chunked trimming: at least ${setup.minUser} of your messages, dropping ${setup.windowChunk} at a time`
          : setup.contextWindow === 0
            ? 'context window: all messages'
            : setup.contextWindow
              ? `context window: ${setup.contextWindow} messages`
              : 'context window: —';
        const memfrags = typeof setup.memfrags === 'boolean' ? `, MemFrags ${setup.memfrags ? 'on' : 'off'}` : '';
        const text = `engine ${setup.engine || '—'}${setup.model ? ` (${setup.model})` : ''}, ${setup.promptRevision ? `Lab prompt revision ${setup.promptRevision}` : 'main prompt'}, ${window}${memfrags}`;
        if (seen.has(text)) return;
        seen.add(text);
        lines.push(`- From reply ${index + 1}: ${text}`);
      });
    }
    return `${lines.join('\n')}\n`;
  }

  function downloadText(doc, filename, text) {
    const blob = new Blob([text], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const link = doc.createElement('a');
    link.href = url;
    link.download = filename;
    // Keeps Ellivien's page from treating the click as one outside the menu.
    link.addEventListener('click', (event) => event.stopPropagation());
    doc.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportSpeedTests() {
    const doc = root.document;
    const thread = currentThread();
    if (!doc || !thread) return;
    const name = String(thread.title || 'chat')
      .replace(/[\\/:*?"<>|]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);
    downloadText(doc, `Speed test - ${name || 'chat'}.md`, speedTestMarkdown(thread));
  }

  // ── Going to the Lab and back ────────────────────────────────────────────

  // Opens the newest chat on the other side, or starts one there.
  function toggleLab(event) {
    if (event && typeof event.preventDefault === 'function') {
      event.preventDefault();
      event.stopPropagation();
    }
    const goingToLab = !inLab();
    const all = typeof threads === 'object' && threads ? Object.values(threads) : []; // eslint-disable-line no-undef
    const newest = all
      .filter((thread) => Boolean(thread && thread.lab) === goingToLab)
      .sort((a, b) => (Number(b.updated) || 0) - (Number(a.updated) || 0))[0];
    state.openingSide = goingToLab ? 'lab' : 'main';
    try {
      if (newest && typeof root.switchThread === 'function') root.switchThread(newest.id);
      else if (typeof root.createNewThread === 'function') root.createNewThread();
    } finally {
      state.openingSide = '';
    }
    if (typeof root.renderThreadList === 'function') root.renderThreadList();
    render();
    return false;
  }

  // ── Check the local model ────────────────────────────────────────────────

  async function checkLocalModel() {
    if (state.checking) return;
    state.checking = true;
    state.check = null;
    render();
    try {
      state.check = await requestJson(ROUTES.localCheck);
    } catch (error) {
      state.check = { ok: false, steps: [{ id: 'check', name: 'Check', state: 'fail', detail: errorText(error), translated: true }] };
    }
    state.checking = false;
    render();
  }

  // ── Talking to the Pod's settings routes ─────────────────────────────────

  async function requestJson(url, init) {
    const options = Object.assign({ cache: 'no-store' }, init || {});
    options.headers = authHeaders(options.body ? { 'Content-Type': 'application/json' } : {});
    const response = await root.fetch(url, options);
    const data = await readJson(response);
    if (!response.ok) throw new PodError(Object.assign({ status: response.status }, data));
    return data;
  }

  // The Password + KV page shows its password screen until you sign in.
  function passwordScreenShowing() {
    const doc = root.document;
    const gate = doc && typeof doc.getElementById === 'function' ? doc.getElementById('auth-gate') : null;
    return Boolean(gate && gate.style && gate.style.display && gate.style.display !== 'none');
  }

  async function refreshEngine() {
    clearTimeout(state.signInTimer);
    try {
      state.engineStatus = await requestJson(ROUTES.engine);
      state.engineCheckedAt = Date.now();
      state.engineProblem = '';
      if (state.engineStatus.engine) storageSet(ENGINE_CACHE_KEY, state.engineStatus.engine);
    } catch (error) {
      if (error.info && error.info.status === 401 && passwordScreenShowing()) {
        // Not signed in yet: check again once the password is in.
        state.engineProblem = '';
        state.signInTimer = setTimeout(() => refreshEngine(), 2 * SECOND);
        render();
        return;
      }
      state.engineProblem = errorText(error);
    }
    render();
  }

  async function chooseEngine(engine) {
    if (!state.engineStatus || state.engineSaving || engine === currentEngine()) return;
    state.engineSaving = engine;
    state.engineProblem = '';
    render();
    try {
      state.engineStatus = await requestJson(ROUTES.engine, { method: 'POST', body: JSON.stringify({ engine }) });
      state.engineCheckedAt = Date.now();
      storageSet(ENGINE_CACHE_KEY, state.engineStatus.engine);
      if (root.dispatchEvent && typeof root.CustomEvent === 'function') {
        root.dispatchEvent(new root.CustomEvent('escape-pod-engine-changed', { detail: { engine: state.engineStatus.engine } }));
      }
    } catch (error) {
      state.engineProblem = t('nothingChanged', { error: errorText(error) });
    }
    state.engineSaving = '';
    render();
  }

  // ── What the controls say ────────────────────────────────────────────────

  // Which engines aren't set up, and what each is missing.
  function missingLines(status) {
    if (!status || !status.engines) return [];
    return ENGINES.filter((engine) => status.engines[engine.id] && !status.engines[engine.id].configured).map((engine) => {
      const info = status.engines[engine.id];
      const missing = Array.isArray(info.missing) && info.missing.length ? info.missing.join(', ') : '';
      if (engine.id === 'local' && info.enabled === false) return t('missingOff', { name: t(engine.label) });
      return missing ? t('missingSome', { name: t(engine.label), missing }) : t('missingNone', { name: t(engine.label) });
    });
  }

  // The server's warning about the engine choice, in the portal's language.
  function warningText(status) {
    if (status.warningCode === 'store_not_configured') return t('warnStore');
    if (status.warningCode === 'saved_choice_unreadable') return t('warnUnreadable');
    return String(status.warning || '');
  }

  // The engine buttons. In the Lab they choose the Lab's own engine (saved
  // on this device); elsewhere, the portal's (saved for every device).
  function engineView(options) {
    const lab = Boolean(options && options.lab);
    const status = state.engineStatus;
    const chosen = lab ? (status && status.canSwitch ? labSettings().engine : currentEngine()) : currentEngine();
    const buttons = ENGINES.map((engine) => {
      const info = status && status.engines ? status.engines[engine.id] : null;
      const ready = Boolean(info && info.configured);
      return {
        id: engine.id,
        label: t(engine.label),
        selected: engine.id === chosen,
        saving: !lab && engine.id === state.engineSaving,
        disabled: !status || !status.canSwitch || !ready || (!lab && Boolean(state.engineSaving)),
        title: ready ? '' : t('notSetUpTitle')
      };
    });
    let note = '';
    if (state.engineProblem) note = state.engineProblem;
    else if (!status) note = t('checkingEngines');
    else if (!lab && state.engineSaving) note = t('saving');
    else if (!lab && status.warning) note = warningText(status);
    else if (!status.canSwitch) note = lab ? t('labNoSwitch') : t('mainNoSwitch');
    else note = lab ? t('labChoice') : t('mainChoice');
    return { buttons, note, problem: Boolean(state.engineProblem), missing: status ? missingLines(status) : [] };
  }

  function speedView() {
    const on = speedTestOn();
    return {
      buttons: [
        { id: 'off', label: t('off'), selected: !on, disabled: false },
        { id: 'on', label: t('on'), selected: on, disabled: false }
      ],
      note: on ? t('speedNote') : ''
    };
  }

  // The Lab's MemFrags switch, as data. Shown only when MemFrags is connected.
  function memfragsView() {
    const on = memfragsOn();
    return {
      shown: memfragsConnected(),
      buttons: [
        { id: 'off', label: t('off'), selected: !on, disabled: false },
        { id: 'on', label: t('on'), selected: on, disabled: false }
      ],
      note: on ? '' : t('memfragsOffNote')
    };
  }

  // The Flex on Azure switch, as data. Shown while Azure answers and Flex is
  // offered for it, and also whenever it's on but Flex isn't offered any
  // more, so it can be turned off (Azure replies are refused until then,
  // never quietly sent at full price).
  function azureFlexView(options) {
    const lab = Boolean(options && options.lab);
    const status = state.engineStatus;
    const on = azureFlexOn();
    const available = azureFlexAvailable();
    const engine = lab ? (status && status.canSwitch ? labSettings().engine : currentEngine()) : currentEngine();
    const unavailable = on && Boolean(status) && !available;
    return {
      shown: (available && engine === 'azure') || unavailable,
      buttons: [
        { id: 'off', label: t('off'), selected: !on, disabled: false },
        { id: 'on', label: t('on'), selected: on, disabled: !available && !on }
      ],
      note: unavailable ? t('azureFlexUnavailable') : t('azureFlexNote'),
      problem: unavailable
    };
  }

  // The chunked-trimming choice, as data.
  function windowView() {
    const choice = localWindow();
    return {
      sizes: { buttons: WINDOW_SIZES.map((n) => ({ id: n, label: String(n), selected: n === choice.minUser, disabled: false })) },
      chunks: { buttons: WINDOW_CHUNKS.map((n) => ({ id: n, label: String(n), selected: n === choice.windowChunk, disabled: false })) },
      shown: chatEngine() === 'local'
    };
  }

  // The Lab's own settings, as data.
  function labView() {
    const prompt = labPrompt();
    return {
      promptNote: prompt ? t('promptRevision', { n: labPromptRevision() }) : t('promptUsingMain'),
      checking: state.checking,
      check: state.check
    };
  }

  function styleView() {
    const lock = state.styleLock || (speedTestOn() ? { style: 'as-written', reason: t('speedLock') } : null);
    return {
      buttons: STYLES.map((style) => ({
        id: style.id,
        label: t(style.label),
        selected: style.id === replyStyle(),
        disabled: Boolean(lock) && style.id !== lock.style
      })),
      note: lock ? lock.reason : ''
    };
  }

  // ── Drawing ──────────────────────────────────────────────────────────────

  const CSS = `
.sidebar-settings > .escape-pod-setting { margin: 10px 0 0; padding: 14px; border: 1px solid var(--border); border-left: 4px solid var(--secondary); border-radius: 8px; background: var(--bg-main); box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04); }
.escape-pod-pane[hidden] { display: none; }
.escape-pod-heading { font-size: 13px; color: var(--text-main); font-weight: 600; margin: 0 0 8px; line-height: 1.5; }
.escape-pod-pane > .escape-pod-heading:not(:first-child), .escape-pod-pane > div > .escape-pod-heading:first-child { margin-top: 16px; }
.escape-pod-options { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.escape-pod-options.four { grid-template-columns: repeat(4, 1fr); }
/* OpenAI and Azure side by side; Local model full-width underneath. */
.escape-pod-engines .escape-pod-option[data-escape-pod-option="local"] { grid-column: 1 / -1; }
.escape-pod-options.three { grid-template-columns: repeat(3, 1fr); }
.escape-pod-label { font-size: 12px; color: var(--text-main); margin: 8px 0 6px; line-height: 1.4; }
.escape-pod-window[hidden] { display: none; }
.escape-pod-option, .escape-pod-action { font: inherit; font-size: 13px; padding: 8px 6px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-chat); color: var(--text-main); cursor: pointer; touch-action: manipulation; }
.escape-pod-action { width: 100%; margin-top: 6px; }
.escape-pod-option[aria-pressed="true"] { background: var(--primary); border-color: var(--primary); color: #fff; font-weight: 600; }
/* Longer names (other languages) wrap rather than being cut off. */
.escape-pod-option { overflow-wrap: anywhere; line-height: 1.3; }
/* Each line sets its own direction, so Arabic reads right to left. */
.escape-pod-setting p, .escape-pod-setting li, .escape-pod-option, .escape-pod-action, .escape-pod-note, .escape-pod-speed { unicode-bidi: plaintext; }
.escape-pod-option:disabled, .escape-pod-action:disabled { opacity: 0.5; cursor: default; }
.escape-pod-option[aria-pressed="true"]:disabled { opacity: 1; }
.escape-pod-status { font-size: 12px; color: var(--text-dim); line-height: 1.45; margin: 8px 0 0; }
.escape-pod-status.problem { color: #dc2626; }
.escape-pod-status:empty { display: none; }
.escape-pod-missing { list-style: none; margin: 6px 0 0; padding: 0; font-size: 12px; color: var(--text-dim); line-height: 1.45; }
.escape-pod-missing:empty { display: none; }
.escape-pod-check { list-style: none; margin: 8px 0 0; padding: 0; font-size: 12px; line-height: 1.45; color: var(--text-main); }
.escape-pod-check li { display: flex; gap: 6px; margin-top: 4px; }
.escape-pod-check .mark { flex: 0 0 auto; width: 1em; text-align: center; font-weight: 700; }
.escape-pod-check .ok .mark { color: var(--primary); }
.escape-pod-check .fail .mark { color: #dc2626; }
.escape-pod-check .wait .mark, .escape-pod-check .unknown .mark { color: var(--text-dim); }
.sidebar-action-btn.escape-pod-lab-btn { background: var(--secondary); }
.escape-pod-lab-badge { margin-left: 8px; padding: 2px 8px; border-radius: 999px; background: var(--secondary); color: #fff; font-size: 12px; font-weight: 600; vertical-align: middle; }
.escape-pod-lab-badge[hidden] { display: none; }
.escape-pod-note { align-self: flex-start; max-width: 80%; margin: -4px 0 12px; font-size: 12px; color: var(--text-dim); font-style: italic; }
.escape-pod-speed { align-self: flex-start; max-width: 80%; margin: -4px 0 12px; font-size: 11px; color: var(--text-dim); white-space: pre-line; font-variant-numeric: tabular-nums; }
`;

  const CHECK_MARKS = { ok: '✓', fail: '✕', wait: '…', unknown: '–' };

  let settingEl = null;
  let labButton = null;
  let labBadge = null;

  function el(doc, tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function part(name) {
    return settingEl ? settingEl.querySelector(`[data-escape-pod="${name}"]`) : null;
  }

  // Buttons are made once and then updated in place. (Ellivien's page closes
  // the menu when a click lands outside it, and a button replaced mid-click
  // no longer counts as inside.)
  function renderOptions(doc, container, view, onPick) {
    if (!container) return;
    if (!container.escapePodButtons) container.escapePodButtons = new Map();
    const made = container.escapePodButtons;
    for (const button of view.buttons) {
      let node = made.get(button.id);
      if (!node) {
        node = el(doc, 'button', 'escape-pod-option');
        node.type = 'button';
        node.dataset.escapePodOption = String(button.id);
        node.addEventListener('click', () => onPick(button.id));
        made.set(button.id, node);
        container.appendChild(node);
      }
      node.textContent = button.saving ? `${button.label}…` : button.label;
      node.setAttribute('aria-pressed', String(button.selected));
      node.disabled = button.disabled;
      node.title = button.title || '';
    }
  }

  function setText(name, text, problem) {
    const node = part(name);
    if (!node) return;
    node.textContent = text || '';
    if (problem !== undefined) node.classList.toggle('problem', Boolean(problem));
  }

  function setList(name, lines) {
    const node = part(name);
    if (!node) return;
    node.textContent = '';
    for (const line of lines) node.appendChild(el(node.ownerDocument, 'li', '', line));
  }

  function renderSetting() {
    if (!settingEl) return;
    const doc = settingEl.ownerDocument;
    const lab = inLab();
    part('main').hidden = lab;
    part('lab').hidden = !lab;

    const pickSpeed = (id) => setSpeedTest(id === 'on');
    const pickMemfrags = (id) => setMemfrags(id === 'on');
    // While the local model answers, chunked trimming replaces Ellivien's
    // Context window (her saved number is kept, and comes back with any
    // other engine).
    const windows = windowView();
    const herWindow = doc.querySelector('.sidebar-settings > .context-window-setting');
    if (herWindow) herWindow.style.display = windows.shown ? 'none' : '';
    const prefix = lab ? 'lab' : 'main';
    part(`${prefix}-window`).hidden = !windows.shown;
    renderOptions(doc, part(`${prefix}-sizes`), windows.sizes, (n) => saveLocalWindow({ minUser: n }));
    renderOptions(doc, part(`${prefix}-chunks`), windows.chunks, (n) => saveLocalWindow({ windowChunk: n }));
    if (lab) part('lab-window-other').hidden = windows.shown;
    const azureFlex = azureFlexView({ lab });
    part(`${prefix}-azure-flex`).hidden = !azureFlex.shown;
    renderOptions(doc, part(`${prefix}-azure-flex-options`), azureFlex, (id) => setAzureFlex(id === 'on'));
    setText(`${prefix}-azure-flex-note`, azureFlex.note, azureFlex.problem);
    if (!lab) {
      const engines = engineView();
      renderOptions(doc, part('engines'), engines, chooseEngine);
      setText('engine-note', engines.note, engines.problem);
      setList('missing', engines.missing);
      const styles = styleView();
      renderOptions(doc, part('styles'), styles, setReplyStyle);
      setText('style-note', styles.note);
      return;
    }

    const engines = engineView({ lab: true });
    renderOptions(doc, part('lab-engines'), engines, (id) => saveLabSettings({ engine: id }));
    setText('lab-engine-note', engines.note, engines.problem);
    setList('lab-missing', engines.missing);
    const labStyles = styleView();
    renderOptions(doc, part('lab-styles'), labStyles, setReplyStyle);
    setText('lab-style-note', labStyles.note);
    const speed = speedView();
    renderOptions(doc, part('lab-speed'), speed, pickSpeed);
    setText('lab-speed-note', speed.note);
    const memfragsSwitch = memfragsView();
    part('lab-memfrags').hidden = !memfragsSwitch.shown;
    renderOptions(doc, part('lab-memfrags-options'), memfragsSwitch, pickMemfrags);
    setText('lab-memfrags-note', memfragsSwitch.note);
    const view = labView();
    setText('lab-prompt-note', view.promptNote);
    const checkButton = part('lab-check');
    checkButton.disabled = view.checking;
    checkButton.textContent = view.checking ? t('checking') : t('checkLocal');
    const results = part('lab-check-results');
    results.textContent = '';
    for (const step of (view.check && view.check.steps) || []) {
      const row = el(doc, 'li', String(step.state || 'unknown'));
      row.appendChild(el(doc, 'span', 'mark', CHECK_MARKS[step.state] || '–'));
      const text = el(doc, 'span');
      const words = checkStepText(step);
      text.appendChild(el(doc, 'strong', '', `${words.name}: `));
      text.appendChild(doc.createTextNode(words.detail));
      row.appendChild(text);
      results.appendChild(row);
    }
  }

  // One step of "Check the local model", in the portal's language (the
  // server sends a code and its details along with the English).
  const STEP_NAMES = { address: 'stepAddress', key: 'stepKey', server: 'stepServer', check: 'stepCheck' };
  function checkStepText(step) {
    const name = STEP_NAMES[step.id] ? t(STEP_NAMES[step.id]) : String(step.name || '');
    if (step.translated) return { name, detail: String(step.detail || '') };
    const params = step.params && typeof step.params === 'object' ? step.params : {};
    const values = {
      host: params.host,
      missing: Array.isArray(params.missing) ? params.missing.join(', ') : undefined,
      models: Array.isArray(params.models) ? params.models.join(', ') : undefined,
      status: params.status,
      error: params.error ? `: ${params.error}` : ''
    };
    const key = step.code ? `chk_${step.code}` : '';
    const detail = key && Object.prototype.hasOwnProperty.call(STRINGS.en, key) ? t(key, values) : String(step.detail || '');
    return { name, detail };
  }

  // Ellivien's "New thread" and "Display & context" say "New Lab thread"
  // and "Lab settings" while the Lab is open. Her own words are kept and put
  // back on the way out; her page rewrites them when the language changes,
  // so this runs again after that.
  const HER_LABELS = [
    { selector: '.sidebar-action-btn[onclick*="createNewThread"]', key: 'newLabThread' },
    { selector: '.sidebar-settings > summary [data-i18n="displayContext"]', key: 'labSettings' }
  ];
  function renderHerLabels(doc) {
    if (!doc || typeof doc.querySelector !== 'function') return;
    const lab = inLab();
    for (const label of HER_LABELS) {
      const node = doc.querySelector(label.selector);
      if (!node) continue;
      const ours = t(label.key);
      if (lab) {
        if (node.textContent !== ours) {
          if (node.dataset.escapePodLab !== node.textContent) node.dataset.escapePodHers = node.textContent;
          node.textContent = ours;
          node.dataset.escapePodLab = ours;
        }
      } else if (node.dataset.escapePodLab !== undefined) {
        // Only put hers back if the text is still ours (her page may have
        // rewritten it already).
        if (node.textContent === node.dataset.escapePodLab && node.dataset.escapePodHers !== undefined) node.textContent = node.dataset.escapePodHers;
        delete node.dataset.escapePodLab;
        delete node.dataset.escapePodHers;
      }
    }
  }

  function renderLabButton() {
    if (labButton) labButton.textContent = inLab() ? t('backToMain') : t('goToLab');
    if (labBadge) {
      labBadge.hidden = !inLab();
      labBadge.textContent = t('labBadge');
    }
    renderHerLabels((labButton || labBadge || settingEl || {}).ownerDocument || root.document);
  }

  // After the portal's language changes.
  function applyLanguage() {
    renderWords();
    render();
  }

  function render() {
    drawControls();
    // A changed engine, window or prompt may need a fresh warm-up.
    scheduleWarmup();
  }

  // The Pod's own controls, for the side (main or Lab) of the chat showing.
  function drawControls() {
    renderSetting();
    renderLabButton();
    state.drawnSide = inLab() ? 'lab' : 'main';
  }

  function mainPrompt() {
    return typeof root.getCompanionSystemPrompt === 'function' ? String(root.getCompanionSystemPrompt() || '') : '';
  }

  // The Lab prompt editor, in the same style as Ellivien's prompt editor.
  // It starts as a copy of the main prompt; "Reset to main prompt" copies
  // it in again (a second tap confirms), saved as a new revision.
  function showLabPromptEditor() {
    const doc = root.document;
    if (!doc) return;
    const overlay = el(doc, 'div', 'modal-overlay active');
    overlay.style.cssText = 'align-items:flex-start;overflow-y:auto;padding:max(16px,env(safe-area-inset-top)) 12px max(16px,env(safe-area-inset-bottom))';
    const modal = el(doc, 'div', 'modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.style.cssText = 'box-sizing:border-box;width:min(100%,680px);max-width:680px;margin:0 auto;padding:20px';
    const title = el(doc, 'h3', '', t('headingLabPrompt'));
    title.style.cssText = 'margin:0 0 10px';
    const intro = el(doc, 'p', '', t('editorIntro'));
    intro.style.cssText = 'margin:0 0 12px;font-size:14px;line-height:1.45';
    const textarea = el(doc, 'textarea');
    textarea.setAttribute('aria-label', t('headingLabPrompt'));
    textarea.placeholder = t('editorPlaceholder');
    textarea.style.cssText = 'box-sizing:border-box;width:100%;min-height:min(48vh,420px);max-height:60vh;resize:vertical;padding:12px;border:1px solid var(--border);border-radius:8px;background:var(--bg-main);color:var(--text-main);font:inherit;line-height:1.45';
    textarea.value = labPrompt() || mainPrompt();
    const status = el(doc, 'p', '', labPrompt() ? t('promptRevision', { n: labPromptRevision() }) : t('editorCopy'));
    status.setAttribute('aria-live', 'polite');
    status.style.cssText = 'margin:8px 0 0;font-size:13px;color:var(--text-dim)';
    const row = el(doc, 'div');
    row.style.cssText = 'display:flex;flex-wrap:wrap;gap:10px;margin-top:14px';
    const save = el(doc, 'button', 'sidebar-action-btn', t('saveLabPrompt'));
    save.type = 'button';
    save.style.cssText = 'margin:0;flex:1 1 150px';
    const RESET_LABEL = t('resetPrompt');
    const reset = el(doc, 'button', 'sidebar-action-btn secondary', RESET_LABEL);
    reset.type = 'button';
    reset.style.cssText = 'margin:0;flex:1 1 150px';
    const cancel = el(doc, 'button', 'sidebar-action-btn secondary', t('cancel'));
    cancel.type = 'button';
    cancel.style.cssText = 'margin:0;flex:1 1 110px';
    row.append(save, reset, cancel);
    modal.append(title, intro, textarea, status, row);
    let resetArmed = false;
    let resetTimer = null;
    reset.addEventListener('click', () => {
      if (!resetArmed) {
        resetArmed = true;
        reset.textContent = t('confirmReset');
        resetTimer = setTimeout(() => {
          resetArmed = false;
          reset.textContent = RESET_LABEL;
        }, 4000);
        return;
      }
      clearTimeout(resetTimer);
      resetArmed = false;
      reset.textContent = RESET_LABEL;
      const main = mainPrompt();
      textarea.value = main;
      const revision = saveLabPrompt(main);
      status.textContent = main ? t('resetDone', { n: revision }) : t('resetEmpty');
    });
    overlay.appendChild(modal);
    doc.body.appendChild(overlay);
    textarea.focus();
    save.addEventListener('click', () => {
      saveLabPrompt(textarea.value);
      overlay.remove();
    });
    cancel.addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', (event) => {
      // Ellivien's page closes the menu on a click outside it; the editor
      // was opened from the menu, so it stays open behind it.
      event.stopPropagation();
      if (event.target === overlay) overlay.remove();
    });
    overlay.addEventListener('touchend', (event) => event.stopPropagation(), { passive: true });
  }

  // `key` is the group's name in STRINGS (read out by screen readers).
  function buildOptions(doc, name, key, extraClass) {
    const node = el(doc, 'div', `escape-pod-options${extraClass ? ` ${extraClass}` : ''}`);
    node.setAttribute('role', 'group');
    node.setAttribute('aria-label', t(key));
    node.dataset.escapePodLabel = key;
    node.dataset.escapePod = name;
    return node;
  }

  // A fixed text, marked with its key so a language change can rewrite it.
  function words(doc, tag, className, key) {
    const node = el(doc, tag, className, t(key));
    node.dataset.escapePodText = key;
    return node;
  }

  function renderWords() {
    if (!settingEl) return;
    settingEl.querySelectorAll('[data-escape-pod-text]').forEach((node) => {
      node.textContent = t(node.dataset.escapePodText);
    });
    settingEl.querySelectorAll('[data-escape-pod-label]').forEach((node) => {
      node.setAttribute('aria-label', t(node.dataset.escapePodLabel));
    });
  }

  function buildPart(doc, tag, className, name, text) {
    const node = el(doc, tag, className, text);
    node.dataset.escapePod = name;
    return node;
  }

  function buildWindow(doc, prefix) {
    const section = buildPart(doc, 'div', 'escape-pod-window', `${prefix}-window`);
    section.hidden = true;
    section.append(
      words(doc, 'p', 'escape-pod-heading', 'headingChatWindowLocal'),
      words(doc, 'p', 'escape-pod-label', 'windowKeep'),
      buildOptions(doc, `${prefix}-sizes`, 'windowKeep', 'four'),
      words(doc, 'p', 'escape-pod-label', 'windowDrop'),
      buildOptions(doc, `${prefix}-chunks`, 'windowDrop', 'three'),
      words(doc, 'p', 'escape-pod-status', 'windowHelp')
    );
    return section;
  }

  // Flex on Azure: heading, Off/On and a note, under the engine buttons.
  function buildAzureFlex(doc, prefix) {
    const section = buildPart(doc, 'div', '', `${prefix}-azure-flex`);
    section.hidden = true;
    section.append(
      words(doc, 'p', 'escape-pod-heading', 'headingAzureFlex'),
      buildOptions(doc, `${prefix}-azure-flex-options`, 'headingAzureFlex'),
      buildPart(doc, 'p', 'escape-pod-status', `${prefix}-azure-flex-note`)
    );
    return section;
  }

  function buildSetting(doc) {
    const setting = el(doc, 'div', 'escape-pod-setting');

    const main = buildPart(doc, 'div', 'escape-pod-pane', 'main');
    main.append(
      words(doc, 'p', 'escape-pod-heading', 'headingEngine'),
      buildOptions(doc, 'engines', 'headingEngine', 'escape-pod-engines'),
      buildPart(doc, 'p', 'escape-pod-status', 'engine-note'),
      buildPart(doc, 'ul', 'escape-pod-missing', 'missing'),
      buildAzureFlex(doc, 'main'),
      words(doc, 'p', 'escape-pod-heading', 'headingReplies'),
      buildOptions(doc, 'styles', 'headingReplies'),
      buildPart(doc, 'p', 'escape-pod-status', 'style-note'),
      buildWindow(doc, 'main')
    );

    const lab = buildPart(doc, 'div', 'escape-pod-pane', 'lab');
    lab.hidden = true;
    const promptButton = words(doc, 'button', 'escape-pod-action', 'editLabPrompt');
    promptButton.type = 'button';
    promptButton.addEventListener('click', showLabPromptEditor);
    const checkButton = buildPart(doc, 'button', 'escape-pod-action', 'lab-check', t('checkLocal'));
    checkButton.type = 'button';
    checkButton.addEventListener('click', checkLocalModel);
    const results = buildPart(doc, 'ul', 'escape-pod-check', 'lab-check-results');
    results.setAttribute('aria-live', 'polite');
    const labExport = words(doc, 'button', 'escape-pod-action', 'exportSpeed');
    labExport.type = 'button';
    labExport.addEventListener('click', exportSpeedTests);
    // Only for portals with Ellivien MemFrags connected (named as she names it).
    const memfragsBlock = buildPart(doc, 'div', '', 'lab-memfrags');
    memfragsBlock.hidden = true;
    memfragsBlock.append(
      el(doc, 'p', 'escape-pod-heading', 'MemFrags'),
      buildOptions(doc, 'lab-memfrags-options', 'MemFrags'),
      buildPart(doc, 'p', 'escape-pod-status', 'lab-memfrags-note')
    );
    const windowOther = buildPart(doc, 'div', '', 'lab-window-other');
    windowOther.append(
      words(doc, 'p', 'escape-pod-heading', 'headingChatWindow'),
      words(doc, 'p', 'escape-pod-status', 'windowOther')
    );
    lab.append(
      words(doc, 'p', 'escape-pod-heading', 'headingLabEngine'),
      buildOptions(doc, 'lab-engines', 'headingLabEngine', 'escape-pod-engines'),
      buildPart(doc, 'p', 'escape-pod-status', 'lab-engine-note'),
      buildPart(doc, 'ul', 'escape-pod-missing', 'lab-missing'),
      buildAzureFlex(doc, 'lab'),
      words(doc, 'p', 'escape-pod-heading', 'headingReplies'),
      buildOptions(doc, 'lab-styles', 'headingReplies'),
      buildPart(doc, 'p', 'escape-pod-status', 'lab-style-note'),
      memfragsBlock,
      words(doc, 'p', 'escape-pod-heading', 'headingSpeed'),
      buildOptions(doc, 'lab-speed', 'headingSpeed'),
      buildPart(doc, 'p', 'escape-pod-status', 'lab-speed-note'),
      labExport,
      buildWindow(doc, 'lab'),
      windowOther,
      words(doc, 'p', 'escape-pod-heading', 'headingLabPrompt'),
      buildPart(doc, 'p', 'escape-pod-status', 'lab-prompt-note'),
      promptButton,
      words(doc, 'p', 'escape-pod-heading', 'headingLocal'),
      checkButton,
      results
    );
    setting.append(main, lab);
    return setting;
  }

  function mount(doc) {
    if (!doc.getElementById('escape-pod-style')) {
      const style = el(doc, 'style');
      style.id = 'escape-pod-style';
      style.textContent = CSS;
      doc.head.appendChild(style);
    }
    const details = doc.querySelector('.sidebar-settings');
    if (details && !settingEl) {
      settingEl = buildSetting(doc);
      const summary = details.querySelector('summary');
      details.insertBefore(settingEl, summary ? summary.nextSibling : details.firstChild);
      // Opening the settings shows the latest choice (another device may
      // have changed it).
      details.addEventListener('toggle', () => {
        if (details.open) refreshEngine();
      });
    }
    // "Go to the Lab", with Ellivien's sidebar buttons, above the search.
    const search = doc.getElementById('thread-search');
    if (search && !labButton) {
      labButton = el(doc, 'button', 'sidebar-action-btn escape-pod-lab-btn', t('goToLab'));
      labButton.type = 'button';
      labButton.addEventListener('click', toggleLab);
      search.parentNode.insertBefore(labButton, search);
    }
    const title = doc.getElementById('title');
    if (title && !labBadge) {
      labBadge = el(doc, 'span', 'escape-pod-lab-badge', t('labBadge'));
      labBadge.hidden = true;
      title.insertAdjacentElement('afterend', labBadge);
    }
    const box = doc.getElementById('input');
    if (box && !box.dataset.escapePodWake) {
      box.dataset.escapePodWake = '1';
      box.addEventListener('input', () => {
        if (String(box.value || '').trim()) wakeChatFunction();
      });
    }
    // Ellivien's Interface language menu: her page saves the choice and
    // rewrites her labels; then the Pod redraws its own (and the Lab ones).
    const languageSelect = doc.getElementById('interface-language-select');
    if (languageSelect && !languageSelect.dataset.escapePodLanguage) {
      languageSelect.dataset.escapePodLanguage = '1';
      languageSelect.addEventListener('change', () => setTimeout(applyLanguage, 0));
    }
    render();
    refreshEngine();
    doc.addEventListener('visibilitychange', () => {
      if (doc.visibilityState === 'visible') refreshEngine();
    });
  }

  guardPulseTap();

  root.EscapePod = Object.freeze({
    VERSION,
    getReply,
    errorText,
    currentEngine,
    replyStyle,
    setReplyStyle,
    lockReplyStyle,
    unlockReplyStyle,
    refresh: () => refreshEngine(),
    // Called by index.html for the Lab and speed tests.
    systemPrompt,
    liveMessages,
    replyExtras,
    showsThread,
    tagNewThread,
    afterRender,
    // The Lab.
    inLab: () => inLab(),
    toggleLab,
    // For tests.
    _internals: Object.freeze({
      PodError,
      createEventReader,
      chooseRoute,
      sendable,
      engineView,
      styleView,
      speedView,
      labView,
      labSettings,
      saveLabSettings,
      localWindow,
      saveLocalWindow,
      chunkedMessages,
      windowView,
      saveLabPrompt,
      setSpeedTest,
      memfragsView,
      setMemfrags,
      azureFlexView,
      setAzureFlex,
      warmupMessages,
      runWarmup,
      wakeChatFunction,
      labSetupStamp,
      formatSpeedTest,
      speedTestMarkdown,
      prettyModelName,
      checkStepText,
      renderHerLabels,
      STRINGS,
      t,
      state,
      ROUTES
    })
  });

  const doc = root.document;
  if (doc && typeof doc.getElementById === 'function') {
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', () => mount(doc), { once: true });
    else mount(doc);
  }
})(typeof window !== 'undefined' ? window : globalThis);
