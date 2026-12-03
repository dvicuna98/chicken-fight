// Brain of ONE rooster. Runs in its own Web Worker: it does not see the simulation, nor the
// scene, nor the other agent. It only receives observations and returns decisions.
// Its memory (note + history) lives here and never leaves the worker except towards
// its own request to the model.
//
// There are two ways to think:
//  - By default: the game server, which keeps its key and talks to Claude.
//  - With your own key: the user pastes their Anthropic, OpenAI, Google (Gemini), xAI (Grok) or DeepSeek key and this worker calls
//    the provider directly. That key only exists in this tab's memory: it is not
//    saved to disk and does not go through the game server.

import { instinct } from './instinct.js';

let cfg = { index: 0, style: 'aggressive', own: null };   // own: { provider: 'anthropic' | 'openai' | 'gemini' | 'grok' | 'deepseek', key, model }
let llm = false, model = null;
let pausedUntil = 0;         // after an error, instinct is used until this time
let currentError = null;     // the reason for that pause: it keeps being shown while it lasts
let note = '';
const decisionHistory = [];
let guide = null;            // { systems: [text, text], schema }: the game rules, the same for any model
const unsupported = new Set();   // optional parameters this model rejected: they are not sent again

async function queryServer() {
  try {
    const r = await fetch('/api/status');
    const e = await r.json();
    llm = !!e.llm; model = e.model ?? null;
  } catch { llm = false; }
}

async function loadGuide() {
  if (guide) return guide;
  const r = await fetch('/api/system');
  if (!r.ok) throw new Error('No se pudieron cargar las reglas del juego.');
  return (guide = await r.json());
}

function fail(message, status, permanent = false) {
  const e = new Error(message); e.status = status; e.permanent = permanent;
  return e;
}

async function request(url, headers, body) {
  const r = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body), signal: AbortSignal.timeout(25000), referrerPolicy: 'no-referrer',
  });
  let data = null; try { data = await r.json(); } catch { /* response without JSON */ }
  return { r, data, message: String(data?.error?.message ?? data?.error ?? '').slice(0, 160) };
}

function errorFrom({ r, message }) {
  if (r.status === 401 || r.status === 403) return fail('La API rechazó la clave.', r.status, true);
  if (r.status === 404) return fail(`Ese modelo no existe para esta clave: ${cfg.own.model}`, 404, true);
  if (r.status === 429) return fail('Límite de peticiones de la API.', 429);
  return fail(message || `Error ${r.status} de la API.`, r.status, r.status === 400);
}

const readJSON = (text) => { try { return JSON.parse(text ?? ''); } catch { throw fail('El modelo no devolvió JSON.', 502); } };

// Claude, straight from the browser. The "dangerous-direct-browser-access" header is the official
// way to allow it when the key belongs to the user.
async function decideAnthropic(input) {
  const { systems, schema } = await loadGuide(), p = cfg.own;
  const body = () => ({
    model: p.model,
    max_tokens: 4000,   // generous: in models that always reason, that reasoning counts too
    system: [{ type: 'text', text: systems[cfg.index], cache_control: { type: 'ephemeral' } }],   // the rules do not change: they are billed cheaper when repeated
    messages: [{ role: 'user', content: JSON.stringify(input) }],
    // No `thinking`: each model uses its default mode (several no longer accept turning it off). Low effort keeps it fast.
    output_config: { ...(unsupported.has('effort') ? {} : { effort: 'low' }), format: { type: 'json_schema', schema: schema } },
  });
  const headers = { 'x-api-key': p.key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' };
  let resp = await request('https://api.anthropic.com/v1/messages', headers, body());
  if (resp.r.status === 400 && !unsupported.has('effort') && /effort/i.test(resp.message)) {   // older models without `effort`
    unsupported.add('effort'); resp = await request('https://api.anthropic.com/v1/messages', headers, body());
  }
  if (!resp.r.ok) throw errorFrom(resp);
  const d = resp.data;
  if (d.stop_reason === 'refusal') throw fail('El modelo se negó a responder.', 502);
  if (d.stop_reason !== 'end_turn') throw fail(`Respuesta incompleta (${d.stop_reason}).`, 502);
  return readJSON(d.content?.find((b) => b.type === 'text')?.text);
}

// ChatGPT (OpenAI), Grok (xAI) and DeepSeek speak the same "chat completions" format; only the address changes.
// Not all of them accept the same things: if a provider rejects the strict schema, it is asked for "a JSON object" and the schema
// goes written in the instructions (the decision is validated on arrival all the same).
const COMPATIBLE = {
  openai: 'https://api.openai.com/v1/chat/completions', grok: 'https://api.x.ai/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/chat/completions',
};
async function decideCompatible(input) {
  const { systems, schema } = await loadGuide(), p = cfg.own, url = COMPATIBLE[p.provider];
  const body = () => {
    const strict = !unsupported.has('schema');
    const system = systems[cfg.index] + (strict ? '' : `\n\nResponde solo con un objeto JSON que cumpla este esquema:\n${JSON.stringify(schema)}`);
    return {
      model: p.model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(input) }],
      response_format: strict ? { type: 'json_schema', json_schema: { name: 'decision', strict: true, schema: schema } } : { type: 'json_object' },
      ...(unsupported.has('cap') ? {} : { max_completion_tokens: 4000 }),
      ...(unsupported.has('reasoning_effort') ? {} : { reasoning_effort: 'low' }),
    };
  };
  const headers = { Authorization: `Bearer ${p.key}` }, keyError = (x) => /api key/i.test(x.message);
  let resp = await request(url, headers, body());
  // A 400 or 422 that is not about the key is usually a parameter this model does not accept: the one the error names
  // is removed (or, if it names none, the next one on the list) and the request is retried.
  for (let k = 0; k < 3 && (resp.r.status === 400 || resp.r.status === 422) && !keyError(resp); k++) {
    const free = (n) => !unsupported.has(n), m = resp.message;
    const drop = /reasoning/i.test(m) && free('reasoning_effort') ? 'reasoning_effort'
      : /max_completion_tokens/i.test(m) && free('cap') ? 'cap'
      : /response_format|json_schema|schema/i.test(m) && free('schema') ? 'schema'
      : ['schema', 'reasoning_effort', 'cap'].find(free);
    if (!drop) break;
    unsupported.add(drop); resp = await request(url, headers, body());
  }
  if (resp.r.status === 400 && keyError(resp)) throw fail('La API rechazó la clave.', 401, true);   // xAI answers 400, not 401
  if (!resp.r.ok) throw errorFrom(resp);
  const op = resp.data.choices?.[0];
  if (op?.message?.refusal) throw fail('El modelo se negó a responder.', 502);
  if (op?.finish_reason !== 'stop') throw fail(`Respuesta incompleta (${op?.finish_reason}).`, 502);
  return readJSON(op.message.content);
}

// Gemini (Google's API), straight from the browser. The output format is requested in the strictest way
// the model accepts: full JSON schema, then Gemini's classic schema and, failing that, just "answer JSON"
// (the rules already describe the fields and the decision is validated on arrival).
const stripExtras = (v) => Array.isArray(v) ? v.map(stripExtras)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'additionalProperties').map(([k, x]) => [k, stripExtras(x)])) : v;
async function decideGemini(input) {
  const { systems, schema } = await loadGuide(), p = cfg.own;
  const format = () => unsupported.has('schema_json')
    ? (unsupported.has('schema') ? {} : { responseSchema: stripExtras(schema) })
    : { responseJsonSchema: schema };
  const body = () => ({
    systemInstruction: { parts: [{ text: systems[cfg.index] }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify(input) }] }],
    generationConfig: {
      responseMimeType: 'application/json', maxOutputTokens: 4000, ...format(),
      ...(unsupported.has('thinking') ? {} : { thinkingConfig: { thinkingLevel: 'low' } }),
    },
  });
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(p.model.replace(/^models\//, ''))}:generateContent`;
  const headers = { 'x-goog-api-key': p.key };
  let resp = await request(url, headers, body());
  // A 400 that is not about the key is usually an optional parameter this model does not accept: it is removed and the request retried.
  for (let k = 0; k < 3 && resp.r.status === 400 && !/api key/i.test(resp.message); k++) {
    const drop = /thinking/i.test(resp.message) && !unsupported.has('thinking') ? 'thinking'
      : !unsupported.has('schema_json') ? 'schema_json' : !unsupported.has('schema') ? 'schema' : !unsupported.has('thinking') ? 'thinking' : null;
    if (!drop) break;
    unsupported.add(drop); resp = await request(url, headers, body());
  }
  if (resp.r.status === 400 && /api key/i.test(resp.message)) throw fail('La API rechazó la clave.', 401, true);   // Google answers 400, not 401
  if (!resp.r.ok) throw errorFrom(resp);
  const op = resp.data.candidates?.[0];
  if (!op) throw fail(`El modelo no respondió (${resp.data.promptFeedback?.blockReason ?? 'sin candidatos'}).`, 502);
  if (op.finishReason && op.finishReason !== 'STOP') throw fail(`Respuesta incompleta (${op.finishReason}).`, 502);
  return readJSON((op.content?.parts ?? []).filter((x) => !x.thought && typeof x.text === 'string').map((x) => x.text).join(''));
}

async function decideServer(input) {
  const r = await fetch('/api/decide', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rooster: cfg.index, input }),
    signal: AbortSignal.timeout(7000),
  });
  const body = await r.json();
  if (!r.ok) throw fail(body.error || `Error ${r.status}`, r.status, !!body.permanent);
  return body.decision;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function decide(obs) {
  const t0 = performance.now();
  let decision = null, brain = 'instinct', error = null;
  if (llm && Date.now() >= pausedUntil) {
    try {
      const input = { ...obs, my_note: note, my_last_decisions: decisionHistory.slice(-3) };
      const via = cfg.own ? (COMPATIBLE[cfg.own.provider] ? decideCompatible : cfg.own.provider === 'gemini' ? decideGemini : decideAnthropic) : decideServer;
      decision = await via(input);
      brain = 'llm'; currentError = null;
    } catch (e) {
      error = currentError = (e.name === 'TimeoutError' ? 'El modelo tardó demasiado en responder.' : String(e.message || e)).slice(0, 160);
      // Key missing or rejected: do not insist. Other errors: brief pause on instinct.
      pausedUntil = Date.now() + (e.permanent ? 60000 : e.status === 429 ? 5000 : 2000);
    }
  }
  else if (llm) error = currentError;   // paused: the panel keeps saying why
  if (!decision) {
    decision = instinct(obs, cfg.style);
    await sleep(350 + Math.random() * 300);   // instinct has a reaction time too
  }
  if (typeof decision.note === 'string') note = decision.note.slice(0, 300);
  decisionHistory.push({ movement: decision.movement, attack: decision.attack, defense: decision.defense, dash: decision.dash, ability: decision.ability });
  if (decisionHistory.length > 6) decisionHistory.shift();
  return { decision, brain, error, ms: Math.round(performance.now() - t0) };
}

self.onmessage = async (ev) => {
  const m = ev.data;
  if (m.type === 'config') {
    cfg = { ...cfg, ...m.cfg }; pausedUntil = 0; currentError = null; unsupported.clear();
    if (cfg.own) { llm = true; model = cfg.own.model; } else await queryServer();
    self.postMessage({ type: 'status', llm, model, own: cfg.own ? cfg.own.provider : null });
  } else if (m.type === 'reset') { note = ''; decisionHistory.length = 0; }
  else if (m.type === 'observe') {
    const r = await decide(m.obs);
    self.postMessage({ type: 'decision', id: m.id, ...r });
  }
};
