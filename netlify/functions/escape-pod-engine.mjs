// netlify/functions/escape-pod-engine.mjs
// GPT-5.1, GPT-5.5, & GPT-5.6 Sol Escape Pod: reads and saves which engine the companion's replies use.
// The work is in _escape-pod/engine-handler.cjs.
import { createRequire } from 'node:module';

// The shared Escape Pod modules are CommonJS, like the portal's functions.
const require = createRequire(import.meta.url);
const { handleEngine } = require('./_escape-pod/engine-handler.cjs');

export default (req) => handleEngine(req);
