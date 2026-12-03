// Game server: serves the web, keeps the rooms and runs each fight at 30 Hz with the
// SAME simulation the browser uses (web/js/sim.js). Clients only send their
// controls and receive the state. The API key does not live here: the AI's
// decisions are requested from the internal `ai` service.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Simulation, CFG, ATTACKS, ABILITIES, PROFILES, ARENA, EVENTS } from '../../web/js/sim.js';
import { observe, validateDecision, describeEvent } from '../../web/js/protocol.js';
import { instinct } from '../../web/js/instinct.js';

const PORT = +(process.env.PORT || 8787);
const AI_URL = process.env.AI_URL || process.env.IA_URL || 'http://ai:8787';
// Global admin key (optional, in .env): with it you enter any room as admin. Too short = disabled.
const ADMIN_KEY = ((k) => (k.length >= 8 ? k : ''))(process.env.ADMIN_KEY || process.env.ADMIN_CLAVE || '');
const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web');
const MAX_ROOMS = 12, MAX_PER_ROOM = 60, EMPTY_MS = 60_000;

// ───────────── Defenses: where the request comes from and how much each one may ask for ─────────────
const positive = (v, def) => { const n = +v; return Number.isFinite(n) && n > 0 ? n : def; };
// Names the game can be reached by. Any other (e.g. a foreign domain pointing at this machine) is rejected.
const HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', ...(process.env.ALLOWED_HOSTS || process.env.HOSTS_PERMITIDOS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)]);
// Behind your own tunnel or proxy (TRUSTED_PROXY=1) the real IP comes in X-Forwarded-For; otherwise it is the socket's.
const PROXY = (process.env.TRUSTED_PROXY || process.env.PROXY_CONFIABLE) === '1';
const MAX_WS = 800, MAX_WS_IP = positive(process.env.MAX_CONNECTIONS_PER_IP || process.env.MAX_CONEXIONES_IP, 80), MAX_ROOMS_IP = positive(process.env.MAX_ROOMS_PER_IP || process.env.MAX_SALAS_IP, 6);
const ipOf = (req) => {
  if (PROXY) { const x = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim(); if (x) return x.slice(0, 64); }
  return req.socket.remoteAddress || '?';
};
const hostOf = (v) => { try { return new URL(`http://${v}`).hostname.toLowerCase(); } catch { return ''; } };
// A request is only served if it arrived through an allowed name and, when the browser says which site the
// request is made from (Origin), that site is this very one. So another page open in the browser cannot use the game.
function validOrigin(req) {
  const host = String(req.headers.host || '').toLowerCase();
  if (!HOSTS.has(hostOf(host))) return false;
  const o = req.headers.origin;
  if (o === undefined) return true;                       // clients that are not a browser (bots with a key)
  try { return new URL(o).host.toLowerCase() === host; } catch { return false; }
}
// Counters per time window: `allowed` adds one use and says whether it still fits; `count` only looks.
const buckets = new Map();
function allowed(key, max, windowMs) {
  const now = Date.now(); let c = buckets.get(key);
  if (!c || now - c.t > c.v) { if (buckets.size > 50_000) buckets.clear(); c = { t: now, n: 0, v: windowMs }; buckets.set(key, c); }
  return ++c.n <= max;
}
const count = (key) => { const c = buckets.get(key); return c && Date.now() - c.t <= c.v ? c.n : 0; };
setInterval(() => { const a = Date.now(); for (const [k, c] of buckets) if (a - c.t > c.v) buckets.delete(k); }, 60_000).unref();
const wsByIp = new Map();
const STYLES = ['aggressive', 'tactical'];
const SEAT_TYPES = new Set(['host', 'link', 'open']);   // online only people fight: there are no AI seats

// ───────────── Balance: code + web/balance.json ─────────────
const NOT_TUNABLE = new Set(['R', 'RADIUS', 'DT', 'MAX_JUMPS', 'ROUNDS_TO_WIN', 'name']);
function merge(target, source) {
  if (!source || typeof source !== 'object') return;
  for (const k of Object.keys(source)) {
    if (!Object.hasOwn(target, k) || NOT_TUNABLE.has(k)) continue;
    if (typeof target[k] === 'object') merge(target[k], source[k]);
    else if (typeof target[k] === 'number' && Number.isFinite(source[k])) target[k] = source[k];
  }
}
try {
  merge({ general: CFG, attacks: ATTACKS, abilities: ABILITIES, roosters: PROFILES, arena: ARENA }, JSON.parse(await readFile(path.join(WEB, 'balance.json'), 'utf8')));
} catch { /* no file: default values */ }

// ───────────── AI service (internal) ─────────────
const ai = { llm: false, model: null };
async function queryAI() {
  try {
    const e = await (await fetch(`${AI_URL}/api/status`, { signal: AbortSignal.timeout(3000) })).json();
    ai.llm = !!e.llm; ai.model = e.model ?? null;
  } catch { ai.llm = false; }
}
queryAI(); setInterval(queryAI, 30_000).unref();

// ───────────── Rooms ─────────────
const rooms = new Map();
const newId = (n) => randomBytes(n).toString('hex');
const clean = (s, max = 16) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max);
const safeEqual = (a, b) => { const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? '')); return x.length === y.length && x.length > 0 && timingSafeEqual(x, y); };
const emptyInput = () => ({ mx: 0, mz: 0, block: false, charge: false, recharge: false, jump: false, dash: false, attack: null, attackT: 0, ability: null });
const newBrain = () => ({ pending: false, lastEnd: 0, pausedUntil: 0, note: '', history: [], log: [], seq: 0 });

function createRoom(name, types, options = {}) {
  const room = {
    mode: options.tournament ? 'tournament' : 'normal',              // 'tournament': room meant for setting up a championship
    spectators: options.tournament || options.spectators !== false,  // false: only those who come to fight (or the owner) get in
    id: newId(3), key: newId(12), name: clean(name, 28) || 'Sala', ip: options.ip ?? '',
    state: 'waiting', sim: Object.assign(new Simulation((Math.random() * 1e9) | 0), { autoRematch: false }),
    seats: types.map((t) => ({
      type: t === 'ai' ? 'ai' : 'human', open: t === 'open', token: t === 'ai' || t === 'open' ? null : newId(8),
      name: '', ws: null, arrived: false, input: emptyInput(),
    })),
    brains: [newBrain(), newBrain()],
    connections: new Set(), emptySince: Date.now(), lastEvent: 0,
    camera: null,     // who holds the camera: does not fight, gives the start and launches the chaos
    tournament: null, // championship in progress among those present
    endAt: 0,         // when to close the championship match that just ended
  };
  room.sim.events.length = 0;
  room.sim.noChaos = options.chaos === false;
  rooms.set(room.id, room);
  return room;
}

const seatsView = (s) => s.seats.map((p) => ({ type: p.type, name: p.name, connected: p.type === 'ai' || !!p.ws, open: p.open }));
const allReady = (s) => s.seats.every((p) => p.type === 'ai' || p.arrived);
// In charge of the room are its owner (who created it, or who enters with ADMIN_KEY) and whoever holds the camera.
const hasPower = (ws) => ws.host || (ws.room && ws.room.camera === ws);
// If any of them is watching (without a rooster), they are the one who gives the start of the fight.
const someoneInCharge = (s) => { for (const ws of s.connections) if (hasPower(ws)) return true; return false; };
const adminWatching = (s) => { for (const ws of s.connections) if (hasPower(ws) && ws.seat === null) return true; return false; };
const tournamentView = (t) => t && {
  players: t.players.map((j) => ({ name: j.name, gone: !j.ws })),
  rounds: t.rounds.map((r) => r.map((p) => ({ a: p.a, b: p.b, g: p.g }))), current: t.current, champion: t.champion,
};
const roomView = (s) => ({
  id: s.id, name: s.name, state: s.state, seats: seatsView(s), ready: allReady(s), admin: adminWatching(s),
  mode: s.mode, allowsSpectators: s.spectators, chaos: !s.sim.noChaos, people: s.connections.size,
  spectators: s.connections.size - s.seats.filter((p) => p.ws).length,
  members: [...s.connections].map((ws) => ({ id: ws.id, name: ws.name, owner: ws.host, camera: s.camera === ws, seat: ws.seat, watching: !!ws.watching })),
  tournament: tournamentView(s.tournament),
});
const send = (ws, m) => { if (ws.readyState === 1 && ws.bufferedAmount < 262144) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); };
function broadcast(s, m) { const t = JSON.stringify(m); for (const ws of s.connections) send(ws, t); }
function announceRoom(s) {
  const room = roomView(s);
  for (const ws of s.connections) send(ws, { t: 'room', room, seat: ws.seat, host: ws.host, power: hasPower(ws), me: ws.id, llm: ai.llm });
}

// ───────────── Seats and camera: the people in the room organize themselves ─────────────
function clearSeat(s, i, type) {   // type: 'ai' | 'open'
  const p = s.seats[i];
  if (p.ws) p.ws.seat = null;
  Object.assign(p, { type: type === 'ai' ? 'ai' : 'human', open: type !== 'ai', token: null, name: '', ws: null, arrived: false, input: emptyInput() });
}
function sit(s, ws, i) {
  const p = s.seats[i];
  if (s.camera === ws) s.camera = null;   // whoever fights does not hold the camera
  ws.seat = i;
  Object.assign(p, { type: 'human', ws, name: ws.name, arrived: true, input: emptyInput() });
}
function manage(ws, m) {
  const s = ws.room;
  if (m.t === 'participate') ws.watching = m.yes === false;    // "just watching": stays out of the championship draw
  else if (m.t === 'camera') {
    if (ws.host && typeof m.a === 'string') {                 // the owner gives it to someone who is watching
      const target = [...s.connections].find((c) => c.id === m.a && c.seat === null);
      if (target) s.camera = target;
    } else if (m.take === true) { if (!s.camera && ws.seat === null) s.camera = ws; }
    else if (s.camera === ws || ws.host) s.camera = null;
  } else if (s.tournament) return;                             // in a championship the bracket hands out the seats
  else if (m.t === 'sit') {
    const p = s.seats[m.seat];
    if (!p || ws.seat !== null || p.type !== 'human' || !p.open || p.ws) return;
    sit(s, ws, m.seat);
  } else if (m.t === 'stand') {
    if (ws.seat === null) return;
    const p = s.seats[ws.seat];
    Object.assign(p, { ws: null, name: '', input: emptyInput() });
    if (s.state === 'waiting') p.arrived = false;
    ws.seat = null;
  } else if (m.t === 'seat') {
    if (!ws.host || (m.i !== 0 && m.i !== 1) || m.type !== 'open') return;
    clearSeat(s, m.i, m.type);
  }
  checkStart(s); announceRoom(s);
}

// ───────────── Championship: single elimination among those present ─────────────
function createTournament(s) {
  const people = [...s.connections].filter((c) => c !== s.camera && !c.watching);
  if (s.tournament || people.length < 3) return;
  for (let i = people.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [people[i], people[j]] = [people[j], people[i]]; }   // draw
  const players = people.map((ws) => ({ ws, name: ws.name }));
  let n = 1; while (n < players.length) n *= 2;
  // First round: n/2 matches. Whoever has no rival (b = null) goes straight through.
  const first = Array.from({ length: n / 2 }, (_, k) => ({ a: k, b: n / 2 + k < players.length ? n / 2 + k : null, g: undefined }));
  const rounds = [first];
  while (rounds.at(-1).length > 1) rounds.push(Array.from({ length: rounds.at(-1).length / 2 }, () => ({ a: undefined, b: undefined, g: undefined })));
  s.tournament = { players, rounds, current: null, champion: undefined };
  s.endAt = 0;
  advanceTournament(s);
}
// Finds the next playable match; resolves byes and walkovers on its own.
// In a match, a/b/g are player indices; null = nobody (bye or both left).
function advanceTournament(s) {
  const t = s.tournament, present = (i) => i !== null && i !== undefined && !!t.players[i].ws;
  [0, 1].forEach((i) => clearSeat(s, i, 'open'));
  s.state = 'waiting'; t.current = null;
  for (let r = 0; r < t.rounds.length; r++) {
    for (let k = 0; k < t.rounds[r].length; k++) {
      const p = t.rounds[r][k];
      if (r > 0) { p.a = t.rounds[r - 1][2 * k].g; p.b = t.rounds[r - 1][2 * k + 1].g; }
      if (p.g !== undefined) continue;
      if (present(p.a) && present(p.b)) {
        t.current = { r, k };
        sit(s, t.players[p.a].ws, 0); sit(s, t.players[p.b].ws, 1);
        s.seats.forEach((q) => { q.open = false; });          // nobody else can sit down
        return;
      }
      p.g = present(p.a) ? p.a : present(p.b) ? p.b : null;
    }
  }
  t.champion = t.rounds.at(-1)[0].g;                          // it is over: seats free again
}
function closeMatch(s, winner) {   // winner: player index
  const t = s.tournament;
  if (!t?.current) return;
  t.rounds[t.current.r][t.current.k].g = winner;
  s.endAt = 0;
  advanceTournament(s);
  checkStart(s);
}
function cancelTournament(s) {
  if (!s.tournament) return;
  s.tournament = null; s.endAt = 0; s.state = 'waiting';
  [0, 1].forEach((i) => clearSeat(s, i, 'open'));
}

function start(s) {
  s.state = 'fight'; s.finished = false; s.endAt = 0;
  s.brains = [newBrain(), newBrain()];
  s.sim.newFight();
}
// With all the players in, the fight starts on its own… unless an admin is watching: then they start it.
// After a finished fight the room waits for whoever is in charge to give another start (if nobody in charge is left, it starts on its own).
function checkStart(s) {
  if (s.state === 'waiting' && allReady(s) && !adminWatching(s) && !(s.finished && someoneInCharge(s))) start(s);
}

function join(ws, m) {
  const s = rooms.get(String(m.room ?? '').toLowerCase());
  if (!s) return reject(ws, 'Esa sala ya no existe.');
  if (s.connections.size >= MAX_PER_ROOM) return reject(ws, 'La sala está llena.');
  const name = clean(m.name) || 'Jugador';
  let seat = null;
  if (m.token) {
    seat = s.seats.findIndex((p) => p.token && safeEqual(p.token, m.token));
    if (seat < 0) return reject(ws, 'Esa invitación no es válida.');
  } else if (m.seat === 0 || m.seat === 1) {
    const p = s.seats[m.seat];
    if (p.type === 'human' && p.open && !p.ws) seat = m.seat;   // if it is not free, they come in to watch
  }
  let isAdmin = false;
  if (ADMIN_KEY !== '' && typeof m.admin === 'string' && m.admin !== '') {
    // Five failures per IP (or 40 overall) every 10 minutes: guessing it by trial stops being viable.
    if (count(`a:${ws.ip}`) >= 5 || count('a:*') >= 40) return reject(ws, 'Demasiados intentos con la clave de admin. Espera unos minutos.');
    if (!safeEqual(ADMIN_KEY, m.admin)) { allowed(`a:${ws.ip}`, 5, 600_000); allowed('a:*', 40, 600_000); return reject(ws, 'Clave de admin incorrecta.'); }
    isAdmin = true;
  }
  const isOwner = safeEqual(s.key, m.key) || isAdmin;
  if (seat === null && !isOwner && !s.spectators) return reject(ws, 'Esa sala no admite espectadores.');
  ws.room = s; ws.seat = seat; ws.name = name; ws.id = newId(4);
  ws.host = isOwner;
  if (seat !== null) {
    const p = s.seats[seat];
    if (p.ws && p.ws !== ws) { p.ws.seat = null; send(p.ws, { t: 'error', message: 'Alguien más entró con tu invitación.' }); p.ws.close(); }
    Object.assign(p, { ws, name, arrived: true, input: emptyInput() });
  }
  s.connections.add(ws); s.emptySince = 0;
  checkStart(s);
  announceRoom(s);
  send(ws, stateOf(s, []));
}

function reject(ws, message) { send(ws, { t: 'error', message }); ws.close(); }

function leave(ws) {
  const s = ws.room;
  if (!s) return;
  ws.room = null;
  s.connections.delete(ws);
  if (s.camera === ws) s.camera = null;
  const t = s.tournament, me = t ? t.players.findIndex((j) => j.ws === ws) : -1;
  if (me >= 0) {                                   // leaves the championship: if they were in the current match, the rival wins
    t.players[me].ws = null;
    const p = t.current && t.rounds[t.current.r][t.current.k];
    if (p && (p.a === me || p.b === me)) { ws.seat = null; closeMatch(s, p.a === me ? p.b : p.a); }
  }
  if (ws.seat !== null && s.seats[ws.seat].ws === ws) {
    const p = s.seats[ws.seat];
    p.ws = null; p.input = emptyInput();
    if (p.open) { p.name = ''; if (s.state === 'waiting') p.arrived = false; }
  }
  if (!s.connections.size) s.emptySince = Date.now();
  else { checkStart(s); announceRoom(s); }   // if the admin leaves with everyone ready, the fight starts on its own
}

function receiveInput(ws, m) {
  const s = ws.room;
  if (!s || ws.seat === null || !m || typeof m !== 'object') return;
  const d = s.seats[ws.seat].input, num = (v) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
  let mx = num(m.mx), mz = num(m.mz); const l = Math.hypot(mx, mz);
  if (l > 1) { mx /= l; mz /= l; }
  d.mx = mx; d.mz = mz; d.block = !!m.b; d.charge = !!m.c; d.recharge = !!m.r;
  if (m.s) d.jump = true;
  if (m.d) d.dash = true;
  if (m.a === 'peck' || m.a === 'claws') { d.attack = m.a; d.attackT = Date.now(); }
  if (m.h === 'basic' || m.h === 'ultimate' || m.h === 'trance') d.ability = m.h;
}

function launchEvent(s, name, source) {
  if (s.state !== 'fight' || s.sim.phase !== 'fight' || !Object.hasOwn(EVENTS, name)) return false;
  const now = Date.now();
  if (now - s.lastEvent < 400) return false;
  s.lastEvent = now;
  s.sim.launchEvent(name, clean(source, 24));
  return true;
}

// ───────────── AI for the roosters without a player ─────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function think(s, i) {
  const c = s.brains[i], t0 = Date.now(), seq = c.seq;
  c.pending = true;
  const obs = observe(s.sim, i, c.log);
  let decision = null, brain = 'instinct', error = null;
  // In the rooms the model is never called: if someone drops mid-fight, their rooster carries on by instinct.
  if (!decision) { decision = instinct(obs, STYLES[i]); await sleep(350 + Math.random() * 300); }
  c.pending = false; c.lastEnd = Date.now();
  if (c.seq !== seq || !rooms.has(s.id)) return;        // fight restarted while it was thinking
  const d = validateDecision(decision);
  if (!d) return;
  if (typeof decision.note === 'string') c.note = decision.note.slice(0, 300);
  const { thought, ...tactic } = d;
  c.history.push(tactic); if (c.history.length > 6) c.history.shift();
  if (s.sim.phase === 'fight') s.sim.roosters[i].decision = tactic;
  broadcast(s, { t: 'mind', i, info: { brain, model: null, ms: Date.now() - t0, thought, decision: tactic, error } });
}

// ───────────── Fight loop ─────────────
const OMIT = new Set(['input', 'human', 'profile', 'kit', 'decision', 'in', 'reflex', 'stats', 'comboPlan']);
const r3 = (k, v) => (OMIT.has(k) ? undefined : typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v);
function stateOf(s, ev) {
  const sim = s.sim;
  return JSON.stringify({ t: 'e', f: sim.phase, r: sim.round, tm: sim.time, m: sim.score, g: sim.roosters, p: sim.hazards, ev }, r3);
}

function tick() {
  const now = Date.now();
  for (const s of rooms.values()) {
    if (!s.connections.size) { if (now - s.emptySince > EMPTY_MS) rooms.delete(s.id); continue; }
    if (s.endAt && now >= s.endAt) {                // the fight ended: in a championship the winner advances and the next one is set up; otherwise everyone goes back to the room
      const t = s.tournament, p = t?.current && t.rounds[t.current.r][t.current.k];
      if (p) closeMatch(s, s.winnerSeat === 0 ? p.a : p.b);
      else { s.state = 'waiting'; s.finished = true; }
      s.endAt = 0; announceRoom(s);
    }
    if (s.state !== 'fight') continue;
    const sim = s.sim;
    s.seats.forEach((p, i) => {
      const g = sim.roosters[i], human = p.type === 'human' && !!p.ws;
      g.human = human; g.input = human ? p.input : null;
      if (p.input.attack && now - p.input.attackT > 450) p.input.attack = null;
      const c = s.brains[i];
      if (!human && sim.phase === 'fight' && !c.pending && now - c.lastEnd > 150) think(s, i).catch(() => { c.pending = false; });
    });
    sim.step();
    const ev = sim.events.splice(0);
    for (const e of ev) {
      if (e.type === 'victory' && !s.endAt) { s.winnerSeat = e.winner; s.endAt = now + 6000; }   // a few seconds to see the result
      if (e.type === 'new_fight') s.brains.forEach((c) => { c.seq++; c.note = ''; c.history.length = 0; c.log.length = 0; });
      s.brains.forEach((c, i) => {
        const text = describeEvent(e, i);
        if (text) { c.log.push({ t: e.t, text }); if (c.log.length > 14) c.log.shift(); }
      });
    }
    const t = stateOf(s, ev);
    for (const ws of s.connections) send(ws, t);
  }
}
setInterval(tick, 1000 * CFG.DT);

// ───────────── HTTP: static web, rooms and gateway to the AI ─────────────
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.glb': 'model/gltf-binary' };
const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };   // no-referrer: invitation links do not leak to other sites
const json = (res, status, body) => { res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };

function readBody(req, max = 64 * 1024) {
  return new Promise((ok, fail) => {
    let n = 0; const chunks = [];
    req.on('data', (d) => { n += d.length; if (n > max) { fail(new Error('too large')); req.destroy(); } else chunks.push(d); });
    req.on('end', () => ok(Buffer.concat(chunks)));
    req.on('error', fail);
  });
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://x'), route = url.pathname, ip = ipOf(req), writes = req.method === 'POST';
  if (!validOrigin(req)) return json(res, 403, { error: 'Origen no permitido.' });
  if (!allowed(`h:${ip}`, 600, 10_000)) return json(res, 429, { error: 'Demasiadas peticiones. Espera un momento.' });
  // Requiring JSON makes a browser ask for permission before sending the request from another site, and that permission is not given.
  if (writes && !String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return json(res, 415, { error: 'Se esperaba JSON.' });
  if (route === '/api/status' && req.method === 'GET') return json(res, 200, { llm: ai.llm, model: ai.model, admin: ADMIN_KEY !== '' });
  if (route === '/api/system' && req.method === 'GET') {   // game rules for whoever uses their own key in the browser
    try {
      const r = await fetch(`${AI_URL}/api/system`, { signal: AbortSignal.timeout(5000) });
      res.writeHead(r.status, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(Buffer.from(await r.arrayBuffer()));
    } catch { return json(res, 503, { error: 'El servicio de IA no responde.' }); }
  }
  if (route === '/api/decide' && req.method === 'POST') {
    // Two roosters in local mode ask for some 2-4 decisions per second; more than that is not the game.
    if (!allowed(`d:${ip}`, 60, 10_000)) return json(res, 429, { error: 'Demasiadas decisiones seguidas.', permanent: false });
    const body = await readBody(req, 32 * 1024);
    try {
      const r = await fetch(`${AI_URL}/api/decide`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, signal: AbortSignal.timeout(8000) });
      res.writeHead(r.status, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(Buffer.from(await r.arrayBuffer()));
    } catch { return json(res, 503, { error: 'El servicio de IA no responde.', permanent: false }); }
  }
  if (route === '/api/rooms' && req.method === 'GET') {
    return json(res, 200, [...rooms.values()].map((s) => {
      const v = roomView(s);
      v.seats = s.seats.map((p) => ({ type: p.type, name: p.name, connected: p.type === 'ai' || !!p.ws, free: p.type === 'human' && p.open && !p.ws }));
      return v;
    }));
  }
  if (route === '/api/rooms' && req.method === 'POST') {
    let d; try { d = JSON.parse(await readBody(req, 2048)); } catch { return json(res, 400, { error: 'Petición mal formada.' }); }
    const types = d?.seats;
    if (!Array.isArray(types) || types.length !== 2 || !types.every((t) => SEAT_TYPES.has(t)) || types.filter((t) => t === 'host').length > 1) return json(res, 400, { error: 'Puestos no válidos.' });
    if (rooms.size >= MAX_ROOMS) return json(res, 429, { error: 'Hay demasiadas salas abiertas. Espera a que termine alguna.' });
    if ([...rooms.values()].filter((x) => x.ip === ip).length >= MAX_ROOMS_IP) return json(res, 429, { error: 'Ya tienes varias salas abiertas. Cierra alguna primero.' });
    if (!allowed(`s:${ip}`, 8, 60_000)) return json(res, 429, { error: 'Estás creando salas muy rápido. Espera un minuto.' });
    const s = createRoom(d.name, types, { ip, tournament: d.tournament === true, spectators: d.spectators !== false, chaos: d.chaos !== false });
    return json(res, 201, { id: s.id, key: s.key, seats: s.seats.map((p) => ({ token: p.token })) });
  }
  const m = /^\/api\/rooms\/([a-f0-9]{6})\/event$/.exec(route);
  if (m && req.method === 'POST') {   // for bots (bits, subs…): requires the host's key
    if (!allowed(`v:${ip}`, 40, 10_000)) return json(res, 429, { error: 'Demasiados eventos seguidos.' });
    let d; try { d = JSON.parse(await readBody(req, 2048)); } catch { return json(res, 400, { error: 'Petición mal formada.' }); }
    const s = rooms.get(m[1]);
    if (!s || !safeEqual(s.key, d?.key)) return json(res, 403, { error: 'Sala o clave incorrecta.' });
    return json(res, 200, { launched: launchEvent(s, String(d.name), d.source) });
  }
  if (route.startsWith('/api/')) return json(res, 404, { error: 'No existe.' });
  if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Método no permitido.' });

  let rel; try { rel = decodeURIComponent(route); } catch { return json(res, 400, { error: 'Ruta no válida.' }); }
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(WEB, `.${rel}`);
  if (file !== WEB && !file.startsWith(WEB + path.sep)) return json(res, 403, { error: 'Fuera de la web.' });
  if (rel.split('/').some((p) => p.startsWith('.'))) return json(res, 404, { error: 'No existe.' });
  try {
    const data = await readFile(file);
    res.writeHead(200, { ...HEADERS, 'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream' });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch { json(res, 404, { error: 'No existe.' }); }
}

const server = http.createServer((req, res) => { handle(req, res).catch(() => { if (!res.headersSent) json(res, 500, { error: 'Error interno.' }); else res.end(); }); });

server.headersTimeout = 10_000; server.requestTimeout = 15_000; server.keepAliveTimeout = 5_000;

// ───────────── WebSocket ─────────────
const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
server.on('upgrade', (req, socket, head) => {
  const ip = ipOf(req);
  if (new URL(req.url, 'http://x').pathname !== '/ws' || !validOrigin(req) || !allowed(`w:${ip}`, 60, 10_000)
    || wss.clients.size >= MAX_WS || (wsByIp.get(ip) ?? 0) >= MAX_WS_IP) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => { ws.ip = ip; wss.emit('connection', ws); });
});
wss.on('connection', (ws) => {
  Object.assign(ws, { room: null, seat: null, host: false, watching: false, alive: true, count: 0, windowStart: Date.now() });
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  wsByIp.set(ws.ip, (wsByIp.get(ws.ip) ?? 0) + 1);
  ws.on('close', () => { const n = (wsByIp.get(ws.ip) ?? 1) - 1; if (n > 0) wsByIp.set(ws.ip, n); else wsByIp.delete(ws.ip); leave(ws); });
  setTimeout(() => { if (!ws.room) ws.close(); }, 10_000).unref();   // connecting and not joining any room is pointless
  ws.on('message', (data, binary) => {
    const now = Date.now();
    if (now - ws.windowStart > 1000) { ws.windowStart = now; ws.count = 0; }
    if (binary || ++ws.count > 600) return ws.close();   // a flood: out
    if (ws.count > 120) return;                           // a normal client sends far less: the excess is dropped, not punished
    let m; try { m = JSON.parse(data.toString()); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'join') { if (!ws.room) join(ws, m); }
    else if (!ws.room) return;
    else if (m.t === 'input') receiveInput(ws, m.m);
    else if (m.t === 'event') { if (hasPower(ws)) launchEvent(ws.room, String(m.name), ws.name); }
    else if (m.t === 'start') { const s = ws.room; if (hasPower(ws) && s.state === 'waiting' && allReady(s)) { start(s); announceRoom(s); } }
    else if (m.t === 'rematch') { if (hasPower(ws) && ws.room.state === 'fight' && !ws.room.tournament) { ws.room.endAt = 0; ws.room.sim.newFight(); } }
    else if (m.t === 'camera' || m.t === 'sit' || m.t === 'stand' || m.t === 'seat' || m.t === 'participate') manage(ws, m);
    else if (m.t === 'tournament') {
      const s = ws.room;
      if (!hasPower(ws)) return;
      if (m.action === 'create') createTournament(s); else if (m.action === 'cancel') cancelTournament(s);
      checkStart(s); announceRoom(s);
    }
  });
});
setInterval(() => {   // dead connections out
  for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); }
}, 20_000).unref();

server.listen(PORT, '0.0.0.0', () => console.log(`Coliseum (game) on port ${PORT} · AI at ${AI_URL}`));
