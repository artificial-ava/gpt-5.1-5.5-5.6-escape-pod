// netlify/functions/escape-pod-local-check.mjs
// GPT-5.1, GPT-5.5, & GPT-5.6 Sol Escape Pod: "Check the local model" in the Lab's settings. Says
// which link to the local model is broken. The work is in
// _escape-pod/local-check.cjs.
import { createRequire } from 'node:module';

// The shared Escape Pod modules are CommonJS, like the portal's functions.
const require = createRequire(import.meta.url);
const { handleLocalCheck } = require('./_escape-pod/local-check-handler.cjs');

export default (req) => handleLocalCheck(req);
