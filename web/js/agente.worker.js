// Cerebro de UN gallo. Corre en su propio Web Worker: no ve la simulación, ni la
// escena, ni al otro agente. Solo recibe observaciones y devuelve decisiones.
// Su memoria (nota + historial) vive aquí y nunca sale del worker salvo hacia
// su propia petición al modelo.
//
// Hay dos caminos para pensar:
//  - Por defecto: el servidor del juego, que guarda su clave y habla con Claude.
//  - Con clave propia: el usuario pega su clave de Anthropic, OpenAI, Google (Gemini), xAI (Grok) o DeepSeek y este worker llama
//    directo al proveedor. Esa clave solo existe en la memoria de esta pestaña: no se
//    guarda en disco ni pasa por el servidor del juego.

import { instinto } from './instinto.js';

let cfg = { indice: 0, estilo: 'agresivo', propio: null };   // propio: { proveedor: 'anthropic' | 'openai' | 'gemini' | 'grok' | 'deepseek', clave, modelo }
let llm = false, modelo = null;
let pausaHasta = 0;          // tras un error, se usa el instinto hasta esta hora
let errorVigente = null;     // el motivo de esa pausa: se sigue mostrando mientras dura
let nota = '';
const historial = [];
let guia = null;             // { sistemas: [texto, texto], esquema }: las reglas del juego, las mismas para cualquier modelo
const sin = new Set();       // parámetros opcionales que este modelo rechazó: no se vuelven a mandar

async function consultarServidor() {
  try {
    const r = await fetch('/api/estado');
    const e = await r.json();
    llm = !!e.llm; modelo = e.modelo ?? null;
  } catch { llm = false; }
}

async function cargarGuia() {
  if (guia) return guia;
  const r = await fetch('/api/sistema');
  if (!r.ok) throw new Error('No se pudieron cargar las reglas del juego.');
  return (guia = await r.json());
}

function fallo(mensaje, estado, definitivo = false) {
  const e = new Error(mensaje); e.estado = estado; e.definitivo = definitivo;
  return e;
}

async function pedir(url, cabeceras, cuerpo) {
  const r = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...cabeceras },
    body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(25000), referrerPolicy: 'no-referrer',
  });
  let datos = null; try { datos = await r.json(); } catch { /* respuesta sin JSON */ }
  return { r, datos, mensaje: String(datos?.error?.message ?? datos?.error ?? '').slice(0, 160) };
}

function errorDe({ r, mensaje }) {
  if (r.status === 401 || r.status === 403) return fallo('La API rechazó la clave.', r.status, true);
  if (r.status === 404) return fallo(`Ese modelo no existe para esta clave: ${cfg.propio.modelo}`, 404, true);
  if (r.status === 429) return fallo('Límite de peticiones de la API.', 429);
  return fallo(mensaje || `Error ${r.status} de la API.`, r.status, r.status === 400);
}

const leerJSON = (texto) => { try { return JSON.parse(texto ?? ''); } catch { throw fallo('El modelo no devolvió JSON.', 502); } };

// Claude, directo desde el navegador. La cabecera «dangerous-direct-browser-access» es la forma
// oficial de permitirlo cuando la clave es del propio usuario.
async function decidirAnthropic(entrada) {
  const { sistemas, esquema } = await cargarGuia(), p = cfg.propio;
  const cuerpo = () => ({
    model: p.modelo,
    max_tokens: 4000,   // holgado: en los modelos que siempre razonan, ese razonamiento también cuenta
    system: [{ type: 'text', text: sistemas[cfg.indice], cache_control: { type: 'ephemeral' } }],   // las reglas no cambian: se cobran más barato al repetirse
    messages: [{ role: 'user', content: JSON.stringify(entrada) }],
    // Sin `thinking`: cada modelo usa su modo por defecto (varios ya no aceptan apagarlo). El esfuerzo bajo lo mantiene rápido.
    output_config: { ...(sin.has('effort') ? {} : { effort: 'low' }), format: { type: 'json_schema', schema: esquema } },
  });
  const cabeceras = { 'x-api-key': p.clave, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' };
  let resp = await pedir('https://api.anthropic.com/v1/messages', cabeceras, cuerpo());
  if (resp.r.status === 400 && !sin.has('effort') && /effort/i.test(resp.mensaje)) {   // modelos antiguos sin `effort`
    sin.add('effort'); resp = await pedir('https://api.anthropic.com/v1/messages', cabeceras, cuerpo());
  }
  if (!resp.r.ok) throw errorDe(resp);
  const d = resp.datos;
  if (d.stop_reason === 'refusal') throw fallo('El modelo se negó a responder.', 502);
  if (d.stop_reason !== 'end_turn') throw fallo(`Respuesta incompleta (${d.stop_reason}).`, 502);
  return leerJSON(d.content?.find((b) => b.type === 'text')?.text);
}

// ChatGPT (OpenAI), Grok (xAI) y DeepSeek hablan el mismo formato de «chat completions»; solo cambia la dirección.
// No todos admiten lo mismo: si un proveedor rechaza el esquema estricto, se le pide «un objeto JSON» y el esquema
// va escrito en las instrucciones (la decisión se valida igual al llegar).
const COMPATIBLES = {
  openai: 'https://api.openai.com/v1/chat/completions', grok: 'https://api.x.ai/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/chat/completions',
};
async function decidirCompatible(entrada) {
  const { sistemas, esquema } = await cargarGuia(), p = cfg.propio, url = COMPATIBLES[p.proveedor];
  const cuerpo = () => {
    const estricto = !sin.has('esquema');
    const sistema = sistemas[cfg.indice] + (estricto ? '' : `\n\nResponde solo con un objeto JSON que cumpla este esquema:\n${JSON.stringify(esquema)}`);
    return {
      model: p.modelo,
      messages: [{ role: 'system', content: sistema }, { role: 'user', content: JSON.stringify(entrada) }],
      response_format: estricto ? { type: 'json_schema', json_schema: { name: 'decision', strict: true, schema: esquema } } : { type: 'json_object' },
      ...(sin.has('tope') ? {} : { max_completion_tokens: 4000 }),
      ...(sin.has('reasoning_effort') ? {} : { reasoning_effort: 'low' }),
    };
  };
  const cabeceras = { Authorization: `Bearer ${p.clave}` }, clave = (x) => /api key/i.test(x.mensaje);
  let resp = await pedir(url, cabeceras, cuerpo());
  // Un 400 o 422 que no es por la clave suele ser un parámetro que este modelo no admite: se quita el que nombra el
  // error (o, si no nombra ninguno, el siguiente de la lista) y se reintenta.
  for (let k = 0; k < 3 && (resp.r.status === 400 || resp.r.status === 422) && !clave(resp); k++) {
    const libre = (n) => !sin.has(n), m = resp.mensaje;
    const quitar = /reasoning/i.test(m) && libre('reasoning_effort') ? 'reasoning_effort'
      : /max_completion_tokens/i.test(m) && libre('tope') ? 'tope'
      : /response_format|json_schema|schema/i.test(m) && libre('esquema') ? 'esquema'
      : ['esquema', 'reasoning_effort', 'tope'].find(libre);
    if (!quitar) break;
    sin.add(quitar); resp = await pedir(url, cabeceras, cuerpo());
  }
  if (resp.r.status === 400 && clave(resp)) throw fallo('La API rechazó la clave.', 401, true);   // xAI responde 400, no 401
  if (!resp.r.ok) throw errorDe(resp);
  const op = resp.datos.choices?.[0];
  if (op?.message?.refusal) throw fallo('El modelo se negó a responder.', 502);
  if (op?.finish_reason !== 'stop') throw fallo(`Respuesta incompleta (${op?.finish_reason}).`, 502);
  return leerJSON(op.message.content);
}

// Gemini (API de Google), directo desde el navegador. El formato de salida se pide de la forma más estricta
// que el modelo acepte: esquema JSON completo, luego el esquema clásico de Gemini y, si no, solo «responde JSON»
// (las reglas ya describen los campos y la decisión se valida al llegar).
const sinExtras = (v) => Array.isArray(v) ? v.map(sinExtras)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'additionalProperties').map(([k, x]) => [k, sinExtras(x)])) : v;
async function decidirGemini(entrada) {
  const { sistemas, esquema } = await cargarGuia(), p = cfg.propio;
  const formato = () => sin.has('esquema_json')
    ? (sin.has('esquema') ? {} : { responseSchema: sinExtras(esquema) })
    : { responseJsonSchema: esquema };
  const cuerpo = () => ({
    systemInstruction: { parts: [{ text: sistemas[cfg.indice] }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify(entrada) }] }],
    generationConfig: {
      responseMimeType: 'application/json', maxOutputTokens: 4000, ...formato(),
      ...(sin.has('thinking') ? {} : { thinkingConfig: { thinkingLevel: 'low' } }),
    },
  });
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(p.modelo.replace(/^models\//, ''))}:generateContent`;
  const cabeceras = { 'x-goog-api-key': p.clave };
  let resp = await pedir(url, cabeceras, cuerpo());
  // Un 400 que no es por la clave suele ser un parámetro opcional que este modelo no admite: se quita y se reintenta.
  for (let k = 0; k < 3 && resp.r.status === 400 && !/api key/i.test(resp.mensaje); k++) {
    const quitar = /thinking/i.test(resp.mensaje) && !sin.has('thinking') ? 'thinking'
      : !sin.has('esquema_json') ? 'esquema_json' : !sin.has('esquema') ? 'esquema' : !sin.has('thinking') ? 'thinking' : null;
    if (!quitar) break;
    sin.add(quitar); resp = await pedir(url, cabeceras, cuerpo());
  }
  if (resp.r.status === 400 && /api key/i.test(resp.mensaje)) throw fallo('La API rechazó la clave.', 401, true);   // Google responde 400, no 401
  if (!resp.r.ok) throw errorDe(resp);
  const op = resp.datos.candidates?.[0];
  if (!op) throw fallo(`El modelo no respondió (${resp.datos.promptFeedback?.blockReason ?? 'sin candidatos'}).`, 502);
  if (op.finishReason && op.finishReason !== 'STOP') throw fallo(`Respuesta incompleta (${op.finishReason}).`, 502);
  return leerJSON((op.content?.parts ?? []).filter((x) => !x.thought && typeof x.text === 'string').map((x) => x.text).join(''));
}

async function decidirServidor(entrada) {
  const r = await fetch('/api/decidir', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gallo: cfg.indice, entrada }),
    signal: AbortSignal.timeout(7000),
  });
  const cuerpo = await r.json();
  if (!r.ok) throw fallo(cuerpo.error || `Error ${r.status}`, r.status, !!cuerpo.definitivo);
  return cuerpo.decision;
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

async function decidir(obs) {
  const t0 = performance.now();
  let decision = null, cerebro = 'instinto', error = null;
  if (llm && Date.now() >= pausaHasta) {
    try {
      const entrada = { ...obs, mi_nota: nota, mis_ultimas_decisiones: historial.slice(-3) };
      const via = cfg.propio ? (COMPATIBLES[cfg.propio.proveedor] ? decidirCompatible : cfg.propio.proveedor === 'gemini' ? decidirGemini : decidirAnthropic) : decidirServidor;
      decision = await via(entrada);
      cerebro = 'llm'; errorVigente = null;
    } catch (e) {
      error = errorVigente = (e.name === 'TimeoutError' ? 'El modelo tardó demasiado en responder.' : String(e.message || e)).slice(0, 160);
      // Clave ausente o rechazada: no insistir. Otros errores: breve pausa con instinto.
      pausaHasta = Date.now() + (e.definitivo ? 60000 : e.estado === 429 ? 5000 : 2000);
    }
  }
  else if (llm) error = errorVigente;   // en pausa: el panel sigue diciendo por qué
  if (!decision) {
    decision = instinto(obs, cfg.estilo);
    await dormir(350 + Math.random() * 300);   // el instinto también tiene tiempo de reacción
  }
  if (typeof decision.nota === 'string') nota = decision.nota.slice(0, 300);
  historial.push({ movimiento: decision.movimiento, ataque: decision.ataque, defensa: decision.defensa, dash: decision.dash, habilidad: decision.habilidad });
  if (historial.length > 6) historial.shift();
  return { decision, cerebro, error, ms: Math.round(performance.now() - t0) };
}

self.onmessage = async (ev) => {
  const m = ev.data;
  if (m.tipo === 'config') {
    cfg = { ...cfg, ...m.cfg }; pausaHasta = 0; errorVigente = null; sin.clear();
    if (cfg.propio) { llm = true; modelo = cfg.propio.modelo; } else await consultarServidor();
    self.postMessage({ tipo: 'estado', llm, modelo, propio: cfg.propio ? cfg.propio.proveedor : null });
  } else if (m.tipo === 'reiniciar') { nota = ''; historial.length = 0; }
  else if (m.tipo === 'observar') {
    const r = await decidir(m.obs);
    self.postMessage({ tipo: 'decision', id: m.id, ...r });
  }
};
