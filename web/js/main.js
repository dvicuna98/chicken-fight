// Client. It has two modes:
//   local  – the fight runs in this browser: referee, isolated agents and viewer.
//   online – the fight runs on the server; here we only draw the state that arrives
//            and send the controls of the rooster you got.
import { Simulation, CFG, ATTACKS, ABILITIES, PROFILES, ARENA, EVENTS, RAGE_MAX, COMBOS, ATTACK_NAME } from './sim.js';
import { observe, validateDecision, describeEvent } from './protocol.js';
import { GameScene } from './scene.js';

const ROOSTERS = [
  {
    name: 'Brasa', style: 'aggressive',
    palette: { body: 0xc9241c, chest: 0xe2401c, neck: 0xd92a1c, tip: 0xffa62a, bib: 0xf0641e, bibTip: 0xffc83c, comb: 0xe02a1a, combTip: 0xff8a1e,
      face: 0xb81c1c, wattle: 0xd0261e, tail: 0xc4201a, tail2: 0xe8501c, tailTip: 0xffb02e, team: 0xff5a3c, glow: 0xff5a1e },
    cutIn: { background: 'linear-gradient(100deg,#ff1f1a 0%,#ff8a00 55%,#ffe44a 100%)', iris: '#ffe23c', feather: '#c8472f', feather2: '#8f2a1c' },
  },
  {
    name: 'Zafiro', style: 'tactical',
    palette: { body: 0x1f66d8, chest: 0xe4ecf8, neck: 0x2478ea, tip: 0x6cc4ff, bib: 0xf2f6fc, bibTip: 0xb9cdea, comb: 0x2a7af0, combTip: 0x7fd2ff,
      face: 0x1850b4, wattle: 0x1c58c4, tail: 0x1a50c0, tail2: 0x12389a, tailTip: 0x66c0ff, team: 0x3c8bff, glow: 0x4fb4ff },
    cutIn: { background: 'linear-gradient(100deg,#1b2cff 0%,#18b4ff 55%,#b8fff2 100%)', iris: '#7cf0ff', feather: '#eef2f8', feather2: '#aab8d0' },
  },
];

const $ = (s) => document.querySelector(s);
const create = (tag, props = {}, ...children) => { const el = Object.assign(document.createElement(tag), props); el.append(...children); return el; };

// ───────────── Balance ─────────────
// Three layers, from lowest to highest priority: the code's default values,
// web/balance.json and the tweaks made in the panel (saved in this browser).
// In an online room the server's numbers rule (code + balance.json).
const BALANCE = { general: CFG, attacks: ATTACKS, abilities: ABILITIES, roosters: PROFILES, arena: ARENA };
const NOT_TUNABLE = new Set(['R', 'RADIUS', 'DT', 'MAX_JUMPS', 'ROUNDS_TO_WIN', 'name']);
const LOCAL_KEY = 'coliseum.balance';
function merge(target, source) {
  if (!source || typeof source !== 'object') return;
  for (const k of Object.keys(source)) {
    if (!(k in target) || NOT_TUNABLE.has(k)) continue;
    if (typeof target[k] === 'object') merge(target[k], source[k]);
    else if (typeof target[k] === 'number' && Number.isFinite(source[k])) target[k] = source[k];
  }
}
try { merge(BALANCE, await (await fetch('balance.json')).json()); } catch { /* no file: default values */ }
const BALANCE_FILE = structuredClone(BALANCE);
try { merge(BALANCE, JSON.parse(localStorage.getItem(LOCAL_KEY))); } catch { /* unreadable local tweaks: ignored */ }

const sim = new Simulation((Math.random() * 1e9) | 0);
const palettes = ROOSTERS.map((g) => g.palette);
const gameScene = new GameScene($('#canvas'), palettes, $('#floaters'));

let mode = 'local';            // 'local' | 'online'
let player = null;             // index of the rooster you control, or null if you only watch
const net = { ws: null, room: null, seat: null, host: false, links: [], tSnap: 0 };

class Agent {
  constructor(i) {
    this.i = i; this.timeout = 7000; this.pending = null; this.lastEnd = 0; this.seq = 0; this.log = [];
    this.info = { brain: 'instinct', model: null, ms: 0, thought: '', decision: null, error: null, n: 0 };
    this.worker = new Worker(new URL('./agent.worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev) => this.receive(ev.data);
    this.worker.onerror = (e) => { this.info.error = 'El agente falló al arrancar.'; console.error('agent', i, e.message); renderMind(i); };
    this.worker.postMessage({ type: 'config', cfg: { index: i, style: ROOSTERS[i].style } });
  }

  receive(m) {
    if (m.type === 'status') {
      this.info.model = m.llm ? m.model : null;
      renderServer();
    } else if (m.type === 'decision') {
      if (!this.pending || m.id !== this.pending.id) return;   // stale reply: ignored
      this.pending = null; this.lastEnd = performance.now();
      if (mode !== 'local') return;
      const d = validateDecision(m.decision);
      this.info.error = m.error ?? (d ? null : 'Decisión inválida: descartada.');
      if (d && sim.phase === 'fight') {
        const { thought, ...tactic } = d;
        sim.roosters[this.i].decision = tactic;
        Object.assign(this.info, { brain: m.brain, ms: m.ms, thought, decision: tactic, n: this.info.n + 1 });
      }
    }
    renderMind(this.i);
  }

  // own: { provider, key, model } to think with the user's key, or null to go back to the server.
  configure(own) {
    this.timeout = own ? 27000 : 7000;      // big models take longer to decide
    this.pending = null; this.info.error = null;
    this.worker.postMessage({ type: 'config', cfg: { own } });
  }

  tick(now) {
    if (mode !== 'local' || sim.phase !== 'fight' || this.i === player) return;   // no agent decides for the person's rooster
    if (this.pending && now - this.pending.t > this.timeout) this.pending = null;   // it hung: we move on
    if (this.pending || now - this.lastEnd < 150) return;
    this.pending = { id: ++this.seq, t: now };
    this.worker.postMessage({ type: 'observe', id: this.seq, obs: observe(sim, this.i, this.log) });
  }
}
const agents = [new Agent(0), new Agent(1)];

// ───────────── Controls: a person drives a rooster with the keyboard ─────────────
const input = { mx: 0, mz: 0, block: false, charge: false, recharge: false, jump: false, dash: false, attack: null, attackT: 0, ability: null };
const pressed = new Set();

// Each action takes up to two keys or mouse buttons; they are changed in the Controls panel
// and saved in this browser. Mouse buttons are called Mouse0 (left), Mouse1 (middle), Mouse2 (right)…
const ACTIONS = {
  forward: ['Avanzar', ['KeyW', 'ArrowUp']], back: ['Retroceder', ['KeyS', 'ArrowDown']],
  left: ['Izquierda', ['KeyA', 'ArrowLeft']], right: ['Derecha', ['KeyD', 'ArrowRight']],
  jump: ['Salto (x2)', ['Space']], dash: ['Dash', ['ShiftLeft', 'ShiftRight']],
  peck: ['Pico (golpe rápido)', ['Mouse0', 'KeyJ']], claws: ['Garras (golpe fuerte)', ['Mouse2', 'KeyK']],
  block: ['Escudo (mantener)', ['KeyE', 'KeyL']], recharge: ['Recargar (mantener)', ['KeyR']],
  basic: ['Habilidad', ['Digit1', 'KeyU']], ultimate: ['Definitiva', ['Digit2', 'KeyI']],
  trance: ['Trance', ['Digit3', 'KeyO']], charge: ['Cargar rayo (mantener)', ['Digit4', 'KeyH']],
  lock: ['Fijar / soltar la mira', ['KeyQ', 'Mouse1']],
};
const CONTROLS_KEY = 'coliseum.controls';
const controls = { keys: {}, sens: 1, invertY: false };
function defaultControls() {
  for (const [a, [, keys]] of Object.entries(ACTIONS)) controls.keys[a] = [...keys];
  controls.sens = 1; controls.invertY = false;
}
defaultControls();
try {
  const g = JSON.parse(localStorage.getItem(CONTROLS_KEY));
  for (const a of Object.keys(ACTIONS)) {
    if (Array.isArray(g?.keys?.[a])) controls.keys[a] = g.keys[a].filter((c) => typeof c === 'string').slice(0, 2);
  }
  if (Number.isFinite(g?.sens)) controls.sens = Math.max(0.2, Math.min(3, g.sens));
  controls.invertY = !!g?.invertY;
} catch { /* nothing saved: default values */ }
const saveControls = () => localStorage.setItem(CONTROLS_KEY, JSON.stringify(controls));

const KEY_NAME = {
  Mouse0: 'Clic izq', Mouse1: 'Clic medio', Mouse2: 'Clic der', Mouse3: 'Mouse 4', Mouse4: 'Mouse 5',
  Space: 'Espacio', ShiftLeft: 'Shift', ShiftRight: 'Shift der', ControlLeft: 'Ctrl', ControlRight: 'Ctrl der', AltLeft: 'Alt', AltRight: 'Alt der',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Tab: 'Tab', Enter: 'Enter', CapsLock: 'Bloq Mayús',
};
const keyName = (c) => KEY_NAME[c] ?? c.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num ');
const keyOf = (action) => keyName(controls.keys[action][0] ?? controls.keys[action][1] ?? '—');
const isDown = (action) => controls.keys[action].some((c) => pressed.has(c));
const actionsOf = (code) => Object.keys(ACTIONS).filter((a) => controls.keys[a].includes(code));

const typing = (e) => ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName);
const inMenu = () => $('#menu').classList.contains('open');
const mouseCaptured = () => document.pointerLockElement === $('#canvas');
let capturing = null;   // slot of the Controls panel waiting for a new key

// A key or button just pressed: fires the one-shot actions.
function press(code) {
  pressed.add(code);
  for (const a of actionsOf(code)) {
    if (a === 'jump') input.jump = true;
    else if (a === 'dash') input.dash = true;
    else if (a === 'peck' || a === 'claws') { input.attack = a; input.attackT = performance.now(); }   // remembered for an instant to chain combos
    else if (a === 'basic' || a === 'ultimate' || a === 'trance') input.ability = a;
    else if (a === 'lock') toggleLock();
  }
}
addEventListener('keydown', (e) => {
  if (player === null || typing(e) || inMenu() || capturing) return;
  const mine = actionsOf(e.code);
  if (mine.length && !e.ctrlKey && !e.metaKey) e.preventDefault();   // so Space or Tab do not move the page
  if (e.repeat) return;
  press(e.code);
});
addEventListener('keyup', (e) => pressed.delete(e.code));
addEventListener('blur', () => pressed.clear());

// Mouse: a click on the arena captures it (Esc releases it). Captured, it moves the camera and its buttons are actions.
const canvas = $('#canvas');
canvas.addEventListener('mousedown', (e) => {
  if (player === null || inMenu()) return;
  if (!mouseCaptured()) { canvas.requestPointerLock?.(); return; }
  e.preventDefault();
  press(`Mouse${e.button}`);
});
addEventListener('mouseup', (e) => pressed.delete(`Mouse${e.button}`));
canvas.addEventListener('contextmenu', (e) => { if (player !== null) e.preventDefault(); });
addEventListener('mousemove', (e) => {
  if (!mouseCaptured() || player === null) return;
  const k = 0.0026 * controls.sens;
  gameScene.rotatePlayer(e.movementX * k, e.movementY * k * (controls.invertY ? -1 : 1));
});
canvas.addEventListener('wheel', (e) => {
  if (player === null || gameScene.mode !== 'player') return;
  e.preventDefault(); gameScene.zoomPlayer(e.deltaY > 0 ? 1.1 : 0.9);
}, { passive: false });
document.addEventListener('pointerlockchange', () => {
  if (!mouseCaptured()) ['Mouse0', 'Mouse1', 'Mouse2', 'Mouse3', 'Mouse4'].forEach((c) => pressed.delete(c));
  renderHelp();
});
const releaseMouse = () => { if (document.pointerLockElement) document.exitPointerLock(); };

function toggleLock() {
  if (player === null) return;
  if (gameScene.mode !== 'player') usePlayerCamera();   // you were coming from a spectator camera
  else gameScene.player.locked = !gameScene.player.locked;
  renderHelp();
}
function usePlayerCamera() {
  gameScene.playerCamera(player);
  document.querySelectorAll('[data-camera]').forEach((b) => b.classList.remove('active'));
}
function renderHelp() {
  const el = $('#help');
  el.classList.toggle('playing', player !== null);
  if (player === null) { el.textContent = 'Arrastra para girar · rueda para acercar · clic derecho para desplazar · WASD para caminar · Q/E bajar y subir · F seguir la pelea'; return; }
  const locked = gameScene.mode === 'player' && gameScene.player.locked;
  el.textContent = (mouseCaptured() ? 'Esc suelta el mouse' : 'Esc: menú · clic en la arena para usar el mouse')
    + ` · Mira ${locked ? 'fijada en el rival' : 'libre'} (${keyOf('lock')} la cambia) · rueda: acercar`;
}

// The key of each ability, for your bottom bar.
function renderAbilityKeys() {
  [0, 1].forEach((i) => { for (const [k, a] of [['basic', 'basic'], ['ultimate', 'ultimate'], ['trance', 'trance'], ['charge', 'charge']]) $(`#ability${i}${k}`).dataset.key = keyOf(a); });
}

function readInput(now) {
  if (player === null) return;
  // Move relative to the camera: forward goes where you look.
  const m = gameScene.camera.matrixWorld.elements;
  let fx = -m[8], fz = -m[10];
  const n = Math.hypot(fx, fz) || 1; fx /= n; fz /= n;
  const t = (a) => (isDown(a) ? 1 : 0);
  const fwd = t('forward') - t('back'), lat = t('right') - t('left');
  let mx = fx * fwd - fz * lat, mz = fz * fwd + fx * lat;
  const len = Math.hypot(mx, mz);
  if (len > 1) { mx /= len; mz /= len; }
  input.mx = mx; input.mz = mz; input.block = isDown('block'); input.charge = isDown('charge'); input.recharge = isDown('recharge');
  if (input.attack && now - input.attackT > 450) input.attack = null;
}

function setPlayer(i, restart = true) {
  player = i;
  if (mode === 'local') sim.roosters.forEach((g, k) => { g.human = k === i; g.input = k === i ? input : null; });
  Object.assign(input, { mx: 0, mz: 0, block: false, charge: false, recharge: false, jump: false, dash: false, attack: null, ability: null });
  pressed.clear();
  document.body.classList.toggle('playing', i !== null);   // the bottom bar is for the spectator only
  document.querySelectorAll('.side').forEach((l, k) => l.classList.toggle('mine', k === i));
  renderAbilityKeys();
  if (i !== null) panels.forEach((p) => $(p).classList.remove('open'));
  gameScene.noRoam = i !== null;
  if (i === null) { releaseMouse(); setCamera('free'); } else usePlayerCamera();
  renderHelp();
  $('#play').textContent = i === null ? 'Jugar' : `Juegas con ${ROOSTERS[i].name}`;
  $('#play').classList.toggle('active', i !== null);
  agents.forEach((a) => renderMind(a.i));
  renderNames();
  if (restart && mode === 'local') sim.newFight();
}

// ───────────── Scoreboard and panels ─────────────
const LABEL = {
  pressure: 'presiona', retreat: 'retrocede', circle_left: 'rodea ←', circle_right: 'rodea →',
  keep_distance: 'guarda distancia', to_center: 'al centro',
  peck: 'pico', claws: 'garras', jump_claws: 'salto + garras', no_attack: 'sin ataque',
  block: 'bloquea', dodge: 'esquiva', jump: 'salta', counter: 'contraataca', none: 'sin defensa',
  to_attack: 'dash ofensivo', to_escape: 'dash de escape', no: 'sin dash',
  basic: '★ habilidad', ultimate: '★★ definitiva', trance: '★ trance', charge: '★ carga rayo',
};
// The key cheat sheet is built from the current controls. Key names are inserted as text.
function keysHelp(target) {
  const k = (a) => create('kbd', { textContent: keyOf(a) });
  const move = ['forward', 'left', 'back', 'right'].map((a) => keyOf(a)).join('');
  target.textContent = '';
  target.append(
    create('kbd', { textContent: move.length <= 4 ? move : `${keyOf('forward')} ${keyOf('left')} ${keyOf('back')} ${keyOf('right')}` }), ' correr · ', k('jump'), ' salto (x2) · ', k('dash'), ' dash', create('br'),
    k('peck'), ' pico · ', k('claws'), ' garras · ', k('block'), ' escudo · ', k('recharge'), ' mantener: recargar', create('br'),
    k('basic'), ' habilidad · ', k('ultimate'), ' definitiva · ', k('trance'), ' trance · ', k('charge'), ' mantener: cargar rayo', create('br'),
    k('lock'), ' fijar o soltar la mira',
  );
}

function renderMind(i) {
  const a = agents[i].info, el = $(`#mind${i}`), seat = mode === 'online' ? net.room?.seats[i] : null;
  const brain = el.querySelector('.brain'), thought = el.querySelector('.thought'), tactic = el.querySelector('.tactic');
  el.classList.toggle('player', i === player);
  el.querySelector('.error').textContent = '';
  if (i === player) {
    brain.textContent = 'Tú controlas este gallo'; brain.classList.add('ai');
    keysHelp(thought);
    tactic.textContent = '';
    for (const [s, r] of Object.entries(COMBOS)) {
      tactic.append(create('span', { className: 'combo' }, ...[...s].map((c) => create('kbd', { textContent: keyOf(c === 'L' ? 'peck' : 'claws') })), ` ${ATTACK_NAME[r]}`));
    }
    return;
  }
  if (seat?.type === 'human') {
    brain.textContent = `Jugador · ${seat.name}`; brain.classList.add('ai');
    thought.textContent = seat.connected ? 'Lo controla desde su navegador.' : 'Sin conexión: mientras vuelve, pelea su instinto.';
    tactic.textContent = '';
    return;
  }
  brain.textContent = a.model
    ? (a.brain === 'llm' ? `IA · ${a.model} · ${a.ms} ms` : 'IA en pausa · instinto')
    : 'Instinto (servidor sin clave)';
  brain.classList.toggle('ai', !!a.model && a.brain === 'llm');
  thought.textContent = a.thought ? `“${a.thought}”` : 'Observando…';
  tactic.innerHTML = a.decision
    ? ['movement', 'attack', 'defense', 'dash', 'ability'].filter((k) => !(k === 'ability' && a.decision[k] === 'none')).map((k) => `<span class="${k}">${LABEL[a.decision[k]] ?? ''}</span>`).join('') : '';
  el.querySelector('.error').textContent = a.error ?? '';
}

function renderServer() {
  const [a, b] = agents.map((x) => x.info.model);
  $('#ai-status').textContent = a || b
    ? `IA activa: Brasa decide con ${a ?? 'su instinto'} y Zafiro con ${b ?? 'su instinto'}.`
    : 'No hay clave de API, así que los gallos pelean con su instinto de reglas.';
}

const myName = () => ($('#player-name').value.trim().slice(0, 16) || 'Jugador');
function renderNames() {
  [0, 1].forEach((i) => {
    const p = mode === 'online' ? net.room?.seats[i] : null;
    $(`#who${i}`).textContent = p ? (p.type === 'human' ? (p.name || 'Esperando…') : 'IA') : (i === player ? myName() : 'IA');
  });
}

// ───────────── Ability cut-in: torn panel with the rooster's stare ─────────────
function tornEdge(amp) {
  const top = [], bottom = [];
  for (let x = 0; x <= 100; x += 2.5) {
    top.push(`${x}% ${(Math.random() * amp).toFixed(1)}%`);
    bottom.unshift(`${x}% ${(100 - Math.random() * amp).toFixed(1)}%`);
  }
  return `polygon(${[...top, ...bottom].join(',')})`;
}

function eyesSVG(c) {
  const eye = `
    <polygon points="40,300 150,150 430,205 470,300" fill="${c.feather2}"/>
    <polygon points="150,150 300,70 470,120 430,205" fill="${c.feather}"/>
    <polygon points="0,120 150,150 40,300 0,300" fill="${c.feather}"/>
    <polygon points="165,152 300,104 455,150 432,204 300,220 188,198" fill="#160d08"/>
    <ellipse class="iris" cx="318" cy="162" rx="66" ry="46" fill="${c.iris}"/>
    <ellipse cx="318" cy="162" rx="40" ry="30" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="5"/>
    <ellipse cx="328" cy="166" rx="12" ry="24" fill="#0a0503"/>
    <circle cx="298" cy="146" r="9" fill="#fff"/>
    <polygon points="120,62 492,150 492,186 300,124 130,108" fill="#0e0704"/>
    <polyline points="196,222 318,244 440,214" fill="none" stroke="#160d08" stroke-width="7"/>`;
  return `<svg class="eyes" viewBox="0 0 1000 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <g class="blink"><g>${eye}</g><g transform="translate(1000,0) scale(-1,1)">${eye}</g>
    <polygon points="425,0 468,96 500,24 532,96 575,0" fill="#d2382c"/><polygon points="500,24 532,96 575,0" fill="#a3261d"/>
    <polygon points="452,188 548,188 500,300" fill="#f0b030"/><polygon points="500,188 548,188 500,300" fill="#c4861c"/>
    <polygon points="0,0 1000,0 1000,46 500,112 0,46" fill="#000" fill-opacity=".5"/></g></svg>`;
}

const restartAnim = (el, classes) => { el.className = ''; void el.offsetWidth; el.className = classes; };

function showCutIn(i, name) {
  const c = ROOSTERS[i].cutIn, el = $('#cutin');
  el.innerHTML = `<div class="paper" style="clip-path:${tornEdge(9)}"></div>
    <div class="ink" style="clip-path:${tornEdge(7)};background:${c.background}">
      <div class="halftone"></div><div class="stripes"></div>${eyesSVG(c)}
      <div class="caption"><small>${ROOSTERS[i].name}</small><b></b></div>
    </div>`;
  el.querySelector('.caption b').textContent = name;
  restartAnim(el, `active side${i}`);
  restartAnim($('#flash'), `active side${i}`);
}

// Hit combo: sign with the number of consecutive hits and what each one gives back.
function showCombo(ev) {
  const el = $('#combo');
  $('#combo-n').textContent = `${ev.streak}-Hit Combo!`;
  $('#combo-sp').textContent = `✦ +${ev.bonusSP} SP`;
  $('#combo-sta').textContent = `⚡ +${ev.bonusSTA} STA`;
  $('#combo-x').textContent = `Combo ×${ev.streak}`;
  el.querySelector('.finisher').textContent = ev.finisher ? ATTACK_NAME[ev.attack] : '';
  el.querySelectorAll('.meter i').forEach((p, k) => p.classList.toggle('on', k < ev.streak));
  restartAnim(el, `visible side${ev.from}`);
}

function screenEffects(ev) {
  const impactFrame = (strong) => restartAnim($('#canvas'), strong ? 'impact-strong' : 'impact');
  if (ev.type === 'ability' && !ev.noCutIn) showCutIn(ev.from, ev.name);
  else if (ev.type === 'lightning') { hitStop = 0.05 + ev.level * 0.08; impactFrame(ev.level > 0.6); if (ev.level > 0.5) restartAnim($('#flash'), `active side${ev.from}`); }
  else if (ev.type === 'hit' && ev.attack !== 'peck') { hitStop = ev.special || ev.finisher ? 0.11 : 0.06; impactFrame(ev.special || ev.finisher); }
  if (ev.type === 'hit' && ev.streak >= 2) showCombo(ev);
  else if (ev.type === 'ability_impact') { hitStop = 0.12; impactFrame(true); }
  else if (ev.type === 'guard_break') { hitStop = 0.09; impactFrame(false); }
  else if (ev.type === 'explosion') { hitStop = ev.kind === 'lightning' ? 0.03 : 0.07; impactFrame(ev.kind !== 'lightning'); }
  else if (ev.type === 'arena_event') {
    const el = $('#arena-alert');
    el.querySelector('b').textContent = `¡${ev.title.toUpperCase()}!`;
    el.querySelector('i').textContent = ev.source ? `Lo manda ${ev.source}` : '¡Cuidado en la arena!';
    restartAnim(el, 'visible');
  }
}

let announceT = 0;
function announce(text, sub = '', seconds = 1.8) {
  $('#announce b').textContent = text; $('#announce i').textContent = sub;
  $('#announce').classList.add('visible'); announceT = seconds;
}

let slowMo = 0, hitStop = 0;
function processEvents() {
  for (const ev of sim.events) {
    gameScene.handleEvent(ev, sim, palettes);
    screenEffects(ev);
    if (mode === 'local') agents.forEach((a) => {
      const text = describeEvent(ev, a.i);
      if (text) { a.log.push({ t: ev.t, text }); if (a.log.length > 14) a.log.shift(); }
    });
    if (ev.type === 'victory') showResult(ev.winner);
    if (ev.type === 'new_fight') { closeResult(); agents.forEach((a) => { a.log.length = 0; a.worker.postMessage({ type: 'reset' }); }); }
    else if (ev.type === 'round') announce(`RONDA ${ev.round}`, `${ROOSTERS[0].name} contra ${ROOSTERS[1].name}`, 2.2);
    else if (ev.type === 'fight') announce('¡PELEA!', '', 0.9);
    else if (ev.type === 'round_end') {
      slowMo = ev.reason === 'ko' ? 1.3 : 0;
      announce(ev.reason === 'ko' ? '¡K.O.!' : '¡TIEMPO!', ev.winner === null ? 'Ronda empatada' : `${ROOSTERS[ev.winner].name} gana la ronda`, 3.2);
    } else if (ev.type === 'victory') announce(ROOSTERS[ev.winner].name.toUpperCase(), `${$(`#who${ev.winner}`).textContent} · campeón del coliseo`, 6);
  }
  sim.events.length = 0;
}

const LAYERS = ['#ff5a4a', '#ffd23c', '#55dd55', '#4aa8ff'];   // from the last one left (red) to the first one spent (blue)
function statusesOf(g, r) {
  const e = [], s = (t) => (t > 0 ? `<b>${t.toFixed(1)} s</b>` : '');
  if (g.state === 'recharge') e.push(['good', '▲ Recargando', 0]);
  if (g.trance > 0) e.push(['good', '▲ Trance', g.trance]);
  if (g.rage >= RAGE_MAX) e.push(['good', '✦ Furia máxima', 0]);
  if (g.state === 'block') e.push(['neutral', '◈ Escudo', 0]);
  if (g.state === 'charge') e.push(['neutral', '⚡ Cargando rayo', 0]);
  if (g.exhausted) e.push(['bad', '▼ Agotado', 0]);
  if (r.trance > 0) e.push(['bad', '▼ Ralentizado', r.trance]);
  if (g.burn > 0) e.push(['bad', '🔥 Quemadura', g.burn]);
  if (g.state === 'stunned') e.push(['bad', '✸ Aturdido', g.stunT]);
  return e.map(([c, n, t]) => `<span class="${c}">${n}${s(t)}</span>`).join('');
}

function renderScore() {
  sim.roosters.forEach((g, i) => {
    const frac = Math.max(0, g.health / g.healthMax), layer = g.health <= 0 ? 0 : Math.min(4, Math.ceil(frac * 4 - 1e-6));
    for (let k = 0; k < 4; k++) $(`#health${i}c${k}`).style.transform = `scaleX(${Math.max(0, Math.min(1, frac * 4 - k))})`;
    $(`#healthTxt${i}`).textContent = `${Math.ceil(g.health)} / ${g.healthMax}`;
    const chip = $(`#layers${i}`); chip.textContent = `×${layer}`; chip.style.setProperty('--layer', LAYERS[Math.max(0, layer - 1)]);
    $(`#staTxt${i}`).textContent = g.exhausted ? 'AGOTADO' : `${Math.round(g.stamina)} / ${CFG.STAMINA}`;
    $(`#rageTxt${i}`).textContent = `${Math.round(g.rage / RAGE_MAX * 100)}%`;
    const sts = statusesOf(g, sim.roosters[1 - i]), cont = $(`#statuses${i}`);
    if (cont.dataset.v !== sts) { cont.dataset.v = sts; cont.innerHTML = sts; }
    for (const k of ['basic', 'ultimate', 'trance', 'charge']) {
      const h = ABILITIES[g.kit[k]], el = $(`#ability${i}${k}`), cd = g.abilityCd[k];
      const ready = cd <= 0 && g.rage >= h.cost && !g.exhausted;
      // Progress: whichever is further away, the cooldown or the rage.
      const progress = cd > 0 ? 1 - cd / h.cooldown : Math.min(1, g.rage / h.cost);
      el.style.setProperty('--p', `${Math.round(progress * 100)}%`);
      el.classList.toggle('ready', ready); el.classList.toggle('cooldown', cd > 0);
      const text = cd > 0 ? `${h.name} · ${Math.ceil(cd)} s` : h.name;
      if (el.textContent !== text) el.textContent = text;
    }
    $(`#stamina${i}`).style.transform = `scaleX(${g.stamina / CFG.STAMINA})`;
    $(`#stamina${i}`).style.filter = g.exhausted ? 'grayscale(1) brightness(.7)' : '';
    $(`#rage${i}`).style.transform = `scaleX(${g.rage / RAGE_MAX})`;
    $(`#rage${i}`).parentElement.dataset.level = g.rage >= RAGE_MAX ? 2 : g.rage >= 50 ? 1 : 0;
    $(`#pips${i}`).textContent = '●'.repeat(sim.score[i]) + '○'.repeat(CFG.ROUNDS_TO_WIN - sim.score[i]);
  });
  const inTrance = sim.roosters.findIndex((g) => g.trance > 0);
  $('#trance').className = inTrance < 0 ? '' : `active side${inTrance}`;
  $('#speedlines').classList.toggle('visible', sim.roosters.some((g) => g.state === 'ability' && g.ability && g.ability.phase !== 'recovery'));
  { const s = Math.ceil(sim.time); $('#time').textContent = `0${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
  $('#round').textContent = `Ronda ${sim.round} / ${CFG.ROUNDS_TO_WIN * 2 - 1}`;
}

// ───────────── Spectator controls ─────────────
const MODES = { Digit1: 'free', Digit2: 'top', Digit3: 'rooster0', Digit4: 'rooster1', KeyC: 'cinematic' };
function setCamera(m) {
  gameScene.setMode(m);
  document.querySelectorAll('[data-camera]').forEach((b) => b.classList.toggle('active', b.dataset.camera === m));
}
document.querySelectorAll('[data-camera]').forEach((b) => b.addEventListener('click', () => { setCamera(b.dataset.camera); renderHelp(); }));
addEventListener('keydown', (e) => {
  if (typing(e) || inMenu() || capturing || player !== null) return;   // while playing, the keys belong to the rooster; cameras stay on the buttons
  if (MODES[e.code]) setCamera(MODES[e.code]);
  if (e.code === 'KeyF') gameScene.follow = !gameScene.follow;
});

// ───────────── Controls panel: rebind keys and mouse buttons ─────────────
function renderControls() {
  const body = $('#controls-body');
  body.textContent = '';
  for (const [a, [title]] of Object.entries(ACTIONS)) {
    const row = create('div', { className: 'control' }, create('span', { textContent: title }));
    [0, 1].forEach((n) => {
      const c = controls.keys[a][n];
      row.append(create('button', { textContent: c ? keyName(c) : '—', className: c ? '' : 'empty', title: 'Clic para cambiar', onclick: (e) => startCapture(e.currentTarget, a, n) }));
    });
    body.append(row);
  }
  $('#sens').value = controls.sens; $('#sens-value').textContent = `${controls.sens.toFixed(1)}×`;
  $('#invert-y').checked = controls.invertY;
  if (player !== null) renderMind(player);
  renderHelp(); renderAbilityKeys();
}
function startCapture(button, action, n) {
  capturing = { button, action, n };
  button.textContent = 'Pulsa una tecla o botón…'; button.classList.add('waiting');
  $('#controls-note').textContent = 'Esc cancela · Supr deja la casilla vacía.';
}
function endCapture(code) {   // undefined cancels, null empties, text assigns
  const { action, n } = capturing;
  capturing = null;
  $('#controls-note').textContent = '';
  if (code !== undefined) {
    if (code) for (const other of Object.keys(ACTIONS)) controls.keys[other] = controls.keys[other].map((c) => (c === code ? null : c));   // one key, one single action
    const t = controls.keys[action]; t[n] = code;
    Object.keys(ACTIONS).forEach((k) => { controls.keys[k] = controls.keys[k].filter(Boolean); });
    saveControls();
  }
  renderControls();
}
addEventListener('keydown', (e) => {
  if (!capturing) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (e.code === 'Escape') endCapture(undefined);
  else if (e.code === 'Delete' || e.code === 'Backspace') endCapture(null);
  else endCapture(e.code);
}, true);
addEventListener('mousedown', (e) => {
  if (!capturing) return;
  e.preventDefault(); e.stopImmediatePropagation();
  swallowClick = true;   // the click that ends this press must not trigger anything
  setTimeout(() => { swallowClick = false; }, 700);   // in case the button is released outside the window
  endCapture(`Mouse${e.button}`);
}, true);
let swallowClick = false;
addEventListener('mouseup', () => { if (swallowClick) setTimeout(() => { swallowClick = false; }, 0); }, true);
for (const type of ['click', 'auxclick', 'contextmenu']) {
  addEventListener(type, (e) => { if (swallowClick) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
}
$('#sens').addEventListener('input', () => { controls.sens = +$('#sens').value; $('#sens-value').textContent = `${controls.sens.toFixed(1)}×`; saveControls(); });
$('#invert-y').addEventListener('change', () => { controls.invertY = $('#invert-y').checked; saveControls(); });
$('#controls-reset').addEventListener('click', () => { defaultControls(); saveControls(); renderControls(); });
$('#open-controls').addEventListener('click', () => { releaseMouse(); togglePanel('#controls'); });
const send = (m) => { if (net.ws?.readyState === 1) net.ws.send(JSON.stringify(m)); };
$('#new-fight').addEventListener('click', () => (mode === 'online' ? send({ t: 'rematch' }) : sim.newFight()));
// The button cycles between watching, playing as Brasa and playing as Zafiro.
$('#play').addEventListener('click', (e) => { e.currentTarget.blur(); setPlayer(player === null ? 0 : player === 0 ? 1 : null); });

// ───────────── Chaos: arena events by hand ─────────────
const panels = ['#balance', '#config', '#chaos', '#controls'];
const togglePanel = (sel) => panels.forEach((p) => $(p).classList.toggle('open', p === sel && !$(p).classList.contains('open')));
Object.entries(EVENTS).forEach(([key, title]) => {
  $('#chaos-buttons').append(create('button', { textContent: title, onclick: () => (mode === 'online' ? send({ t: 'event', name: key }) : sim.launchEvent(key, myName())) }));
});
$('#open-chaos').addEventListener('click', () => togglePanel('#chaos'));

// ───────────── Balance panel: every number of the game, editable live ─────────────
const TITLES = {
  general: 'General', attacks: 'Ataques', abilities: 'Habilidades', roosters: 'Gallos', arena: 'Eventos de arena',
  peck: 'Pico', claws: 'Garras', air_claws: 'Garras en picada', 0: ROOSTERS[0].name, 1: ROOSTERS[1].name,
};
function renderBalance() {
  const body = $('#balance-body');
  body.textContent = '';
  const field = (obj, k, fileValue) => {
    const row = document.createElement('label');
    const entry = Object.assign(document.createElement('input'), { type: 'number', value: obj[k], step: Math.abs(obj[k]) < 5 && !Number.isInteger(obj[k]) ? 0.05 : 1 });
    row.append(k.toLowerCase().replaceAll('_', ' '), entry);
    row.classList.toggle('changed', obj[k] !== fileValue);
    entry.addEventListener('input', () => {
      const v = entry.valueAsNumber;
      if (!Number.isFinite(v)) return;
      obj[k] = v;
      row.classList.toggle('changed', v !== fileValue);
      localStorage.setItem(LOCAL_KEY, JSON.stringify(BALANCE));
    });
    return row;
  };
  const group = (title, obj, file, level) => {
    const numbers = Object.keys(obj).filter((k) => typeof obj[k] === 'number' && !NOT_TUNABLE.has(k));
    const box = document.createElement(level === 0 ? 'details' : 'section');
    const header = document.createElement(level === 0 ? 'summary' : 'h4');
    header.textContent = title; box.append(header);
    if (numbers.length) {
      const grid = document.createElement('div'); grid.className = 'grid';
      numbers.forEach((k) => grid.append(field(obj, k, file[k]))); box.append(grid);
    }
    Object.keys(obj).filter((k) => typeof obj[k] === 'object')
      .forEach((k) => box.append(group(TITLES[k] ?? obj[k].name ?? k, obj[k], file[k], level + 1)));
    return box;
  };
  Object.keys(BALANCE).forEach((k) => body.append(group(TITLES[k], BALANCE[k], BALANCE_FILE[k], 0)));
  body.querySelector('details').open = true;   // the general part (stamina, combos, chaos) in plain view
}
$('#open-balance').addEventListener('click', () => togglePanel('#balance'));
$('#balance-reset').addEventListener('click', () => {
  merge(BALANCE, BALANCE_FILE); localStorage.removeItem(LOCAL_KEY); renderBalance();
});
$('#balance-download').addEventListener('click', () => {
  const data = JSON.stringify(BALANCE, (k, v) => (k === 'name' ? undefined : v), 2);
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([data], { type: 'application/json' })), download: 'balance.json' });
  link.click(); URL.revokeObjectURL(link.href);
});
renderBalance();
renderControls();
$('#open-config').addEventListener('click', () => togglePanel('#config'));

// ───────────── Online: the fight runs on the server ─────────────
function closeNet() {
  const ws = net.ws;
  Object.assign(net, { ws: null, room: null, seat: null, host: false });
  if (ws) { ws.onclose = null; ws.close(); }
}

const savedRoom = () => { try { return JSON.parse(sessionStorage.getItem('coliseum.room')); } catch { return null; } };

function connect(roomId, data = {}, retry = 0) {
  closeNet();
  if (!retry) $('#m-error').textContent = 'Conectando…';
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  net.ws = ws; net.entry = { roomId, data }; net.retry = retry;
  const admin = $('#admin-key').value.trim();
  ws.onopen = () => send({ t: 'join', room: roomId, name: myName(), ...(admin ? { admin } : {}), ...data });
  ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } if (net.ws === ws) receiveNet(m); };
  ws.onclose = () => {
    if (net.ws !== ws) return;
    // The connection dropped mid-room: come back in with the same seat instead of throwing the player out.
    if (mode === 'online' && net.retry < 5) {
      announce('Reconectando…', 'Se cortó la conexión con la sala', 2);
      setTimeout(() => { if (net.ws === ws) connect(roomId, data, net.retry + 1); }, 600 + 900 * net.retry);
      return;
    }
    backToMenu(mode === 'online' ? 'Se perdió la conexión con la sala.' : 'No se pudo conectar con el servidor de salas.');
  };
}

function receiveNet(m) {
  if (m.t === 'room') {
    const first = mode !== 'online';
    const previous = net.room;
    net.room = m.room; net.seat = m.seat; net.host = !!m.host; net.power = !!m.power; net.me = m.me;
    if (net.entry) {   // joined: remember how, so the seat can be taken back after a drop or a reload
      net.retry = 0;
      const { roomId, data } = net.entry; net.entry = null;
      try { sessionStorage.setItem('coliseum.room', JSON.stringify({ id: roomId, mine: data, links: net.links })); } catch { /* no storage */ }
    }
    if (first) {
      mode = 'online';
      document.body.classList.add('online');
      $('#menu').classList.remove('open'); $('#m-error').textContent = '';
      panels.forEach((p) => $(p).classList.remove('open'));
      agents.forEach((a) => Object.assign(a.info, { thought: '', decision: null, error: null }));
      history.replaceState(null, '', `?room=${m.room.id}`);
    }
    if (first || net.seat !== player) setPlayer(net.seat, false);   // you sat down, stood up or it is your turn to fight in the championship
    document.body.classList.toggle('host', net.power);   // owner or camera: chaos, new fight and start
    if (!first && m.room.state === 'waiting' && previous?.state === 'fight') { $('#wait').dataset.auto = '1'; closeResult(); }   // between matches, the room comes back by itself
    renderNames(); agents.forEach((a) => renderMind(a.i));
    renderRoom(first || m.room.state === 'waiting');
  } else if (m.t === 'e') {
    if (mode !== 'online') return;
    sim.phase = m.f; sim.round = m.r; sim.time = m.tm; sim.score = m.m; sim.hazards = m.p;
    m.g.forEach((s, i) => Object.assign(sim.roosters[i], s));
    for (const ev of m.ev) sim.events.push(ev);
    processEvents();
    net.tSnap = performance.now();
  } else if (m.t === 'mind') {
    Object.assign(agents[m.i].info, m.info); renderMind(m.i);
  } else if (m.t === 'error') backToMenu(m.message);
}

// Controls towards the server: the continuous state when it changes and the one-shot presses only once.
let lastInput = '', lastSend = 0;
function sendInput(now) {
  if (player === null || net.ws?.readyState !== 1) return;
  const m = { mx: +input.mx.toFixed(2), mz: +input.mz.toFixed(2), b: input.block ? 1 : 0, c: input.charge ? 1 : 0, r: input.recharge ? 1 : 0 };
  const oneShots = input.jump || input.dash || input.ability || (input.attack && input.attackT !== lastAttack);
  const text = JSON.stringify(m);
  // Walking while turning the camera changes mx/mz every frame: cap the continuous state at 30 sends per second.
  if (!oneShots && now - lastSend < (text === lastInput ? 300 : 33)) return;
  if (input.jump) m.s = 1;
  if (input.dash) m.d = 1;
  if (input.ability) m.h = input.ability;
  if (input.attack && input.attackT !== lastAttack) { m.a = input.attack; lastAttack = input.attackT; }
  send({ t: 'input', m });
  lastInput = text; lastSend = now;
  input.jump = false; input.dash = false; input.ability = null;
}
let lastAttack = 0;

function renderRoom(show) {
  const s = net.room, wait = $('#wait');
  if (!s) return;
  const waiting = s.state === 'waiting';
  $('#wait-title').textContent = `Sala: ${s.name}`;
  const aboutToStart = waiting && s.ready;   // everyone is here: someone still has to give the start
  const t = s.tournament, button = (text, message, extra = {}) => create('button', { textContent: text, onclick: () => send(message), ...extra });
  $('#wait-start').hidden = !(aboutToStart && net.power);
  $('#wait-text').textContent = aboutToStart
    ? (net.power ? 'Están los dos gallos. Inicia la pelea cuando quieras.' : 'Están los dos gallos. Falta que den la salida.')
    : waiting ? (t && t.champion !== undefined ? 'El campeonato terminó.' : s.admin ? 'Pónganse de acuerdo: quién pelea y quién lleva la cámara. La salida la da el dueño o la cámara.' : 'La pelea empieza en cuanto estén los dos gallos.')
    : `Pelea en curso · ${s.spectators} mirando${net.seat !== null ? ` · juegas con ${ROOSTERS[net.seat].name}` : ''}.`;

  // Seats: who fights with each rooster.
  const seats = $('#wait-seats'); seats.textContent = '';
  const small = (text, message) => button(text, message, { className: 'btn' });
  s.seats.forEach((p, i) => {
    const free = p.type !== 'ai' && !p.connected;
    const seated = s.members.find((q) => q.seat === i);
    const status = p.type === 'ai' ? ['ok', 'IA'] : p.connected ? ['ok', p.name] : ['missing', p.open ? 'Libre' : 'Esperando al invitado…'];
    const buttons = create('div', { className: 'buttons' });
    if (!t) {
      if (free && p.open && net.seat === null) buttons.append(button('Pelear aquí', { t: 'sit', seat: i }, { className: 'btn gold' }));
      if (net.seat === i) buttons.append(small('Levantarme', { t: 'stand' }));
      if (net.host && p.connected) buttons.append(small('Dejar libre', { t: 'seat', i, type: 'open' }));
    }
    const card = create('div', { className: `rooster-card ${tone(i)}` },
      create('span', { className: `badge${seated?.owner ? ' owner' : ''}`, textContent: seated?.owner ? '♛ Propietario' : `Puesto ${i + 1}` }),
      portrait(i), create('b', { className: status[0], textContent: status[1] }), create('small', { textContent: `(${ROOSTERS[i].name})` }), buttons);
    seats.append(card);
    if (i === 0) seats.append(create('div', { className: 'vs', textContent: 'VS' }));
  });
  { // Camera and spectators, as two more cards
    const cam = s.members.find((p) => p.camera), me = s.members.find((p) => p.id === net.me), buttons = create('div', { className: 'buttons' });
    if (me?.camera) buttons.append(small('Soltar', { t: 'camera', take: false }));
    else if (!cam && me && me.seat === null) buttons.append(button('Llevarla', { t: 'camera', take: true }, { className: 'btn gold' }));
    seats.append(
      create('div', { className: 'role-card' }, create('span', { className: 'icon', textContent: '◉' }), create('b', { textContent: 'Cámara' }), create('small', { textContent: cam ? cam.name : '(Ninguna)' }), buttons),
      create('div', { className: 'role-card' }, create('span', { className: 'icon', textContent: '☗' }), create('b', { textContent: 'Espectadores' }), create('small', { textContent: `(${s.spectators})` })),
    );
  }

  // People: the owner, whoever holds the camera and the rest.
  const people = $('#wait-people'); people.textContent = '';
  const hasCamera = s.members.some((p) => p.camera);
  for (const p of s.members) {
    const row = create('div', { className: `person${p.id === net.me ? ' me' : ''}` }, create('b', { textContent: p.id === net.me ? `${p.name} (tú)` : p.name }));
    if (p.owner) row.append(create('span', { className: 'role owner', textContent: 'Dueño' }));
    if (p.camera) row.append(create('span', { className: 'role camera', textContent: 'Cámara' }));
    if (p.seat !== null) row.append(create('span', { className: `role ${p.seat ? 'blue' : 'red'}`, textContent: ROOSTERS[p.seat].name }));
    else if (p.watching && !p.camera) row.append(create('span', { className: 'role', textContent: 'Solo mira' }));
    if (p.id === net.me) {
      if (p.camera) row.append(button('Soltar la cámara', { t: 'camera', take: false }));
      else if (!hasCamera && p.seat === null) row.append(button('Llevar la cámara', { t: 'camera', take: true }));
      if (!t && !p.camera && p.seat === null) row.append(button(p.watching ? 'Quiero jugar' : 'Solo miro', { t: 'participate', yes: !!p.watching }));
    } else if (net.host && p.seat === null && !p.camera) row.append(button('Darle la cámara', { t: 'camera', a: p.id }));
    people.append(row);
  }

  // Championship: single elimination among those present (minus the camera and whoever only watches).
  const box = $('#wait-tournament'); box.textContent = '';
  if (!t) {
    const n = s.members.filter((p) => !p.camera && !p.watching).length;
    box.append(create('p', { textContent: n >= 3
      ? `Hay ${n} para jugar: se sortea una llave de eliminación directa y cada partido sienta solo a sus dos gallos.`
      : `Hacen falta 3 jugadores (hay ${n}), sin contar a quien lleva la cámara ni a quien solo mira.` }));
    if (net.power) box.append(button(`Armar campeonato (${n})`, { t: 'tournament', action: 'create' }, { disabled: n < 3 }));
  } else {
    const nameOf = (i) => (i === undefined ? '…' : i === null ? '—' : t.players[i].name + (t.players[i].gone ? ' (se fue)' : ''));
    if (t.champion !== undefined) {
      box.append(create('div', { className: 'champion', textContent: t.champion === null ? 'Sin campeón' : `♛ Campeón: ${t.players[t.champion].name} ♛` }));
      // Podium: champion, runner-up and those who fell in the semifinals.
      const final = t.rounds.at(-1)[0], others = [final.a === t.champion ? final.b : final.a];
      for (const p of t.rounds.at(-2) ?? []) others.push(p.g === p.a ? p.b : p.a);
      const podium = create('div', { className: 'podium' });
      [t.champion, ...others].filter((i) => i !== null && i !== undefined).forEach((i, k) => podium.append(create('div', {}, create('i', { textContent: `${k + 1}°` }), t.players[i].name)));
      if (t.champion !== null) box.append(podium);
    }
    const bracket = create('div', { className: 'bracket' }), total = t.rounds.length;
    t.rounds.forEach((round, r) => {
      const col = create('div', { className: 'round' }, create('h5', { textContent: r === total - 1 ? 'Final' : r === total - 2 ? 'Semifinal' : `Ronda ${r + 1}` }));
      round.forEach((p, k) => {
        const side = (i) => create('div', { textContent: nameOf(i), className: p.g === undefined || i === undefined || i === null ? '' : p.g === i ? 'won' : 'lost' });
        col.append(create('div', { className: `match${t.current && t.current.r === r && t.current.k === k ? ' current' : ''}` }, side(p.a), side(p.b)));
      });
      bracket.append(col);
    });
    box.append(bracket);
    if (net.power) box.append(button(t.champion !== undefined ? 'Cerrar campeonato' : 'Cancelar campeonato', { t: 'tournament', action: 'cancel' }));
  }
  const links = $('#wait-links'); links.textContent = '';
  const row = (title, url) => {
    const entry = create('input', { value: url, readOnly: true, onfocus: (e) => e.target.select() });
    const button = create('button', { textContent: 'Copiar', onclick: async () => {
      try { await navigator.clipboard.writeText(url); button.textContent = '¡Copiado!'; } catch { entry.select(); button.textContent = 'Ctrl+C'; }
      setTimeout(() => { button.textContent = 'Copiar'; }, 1500);
    } });
    links.append(create('div', { className: 'section-title', textContent: title }), create('div', { className: 'link' }, entry, button));
  };
  if (net.host) net.links.forEach((e) => row(`Invitación para jugar con ${ROOSTERS[e.seat].name}`, e.url));
  row('Enlace para mirar la pelea', `${location.origin}/?room=${s.id}`);
  if (show && waiting) wait.classList.add('open');
  else if (!waiting && wait.dataset.auto === '1') wait.classList.remove('open');   // everyone has arrived: time to fight
  wait.dataset.auto = waiting ? '1' : '0';
}
$('#open-room').addEventListener('click', () => { renderRoom(false); $('#wait').classList.toggle('open'); $('#wait').dataset.auto = '0'; });
$('#wait-close').addEventListener('click', () => $('#wait').classList.remove('open'));
$('#wait-start').addEventListener('click', () => send({ t: 'start' }));

// ───────────── Menus: title → name → main menu → (choose rooster) → quick fight / rooms / championship ─────────────
const menu = { rooster: 0, invite: null, type: 'normal', screen: 'title', afterName: 'main', afterRooster: 'local', tournamentsOnly: false };   // afterRooster: where to go when the rooster is confirmed
const SCREENS = ['title', 'name', 'rooster', 'main', 'rooms', 'create', 'tournament', 'options', 'brains'];
const portrait = (i) => Object.assign(new Image(), { src: `art/${i ? 'zafiro' : 'brasa'}.png`, alt: '', className: 'portrait-img', draggable: false });
const tone = (i) => (i ? 'tone-blue' : 'tone-red');
document.querySelectorAll('[data-portrait]').forEach((el) => { const i = +el.dataset.portrait; el.classList.add(tone(i)); el.append(portrait(i)); });

function goTo(p) {
  SCREENS.forEach((n) => $(`#p-${n}`).classList.toggle('showing', n === p));
  menu.screen = p;
  $('#menu').classList.toggle('over-arena', p === 'main');   // on the main menu the arena shows behind
  $('#m-error').textContent = '';
  if (p === 'title') $('#p-title').focus();
  if (p === 'name') { renderInvite(); setTimeout(() => $('#player-name').select(), 0); }
  if (p === 'rooster') renderRoosters();
  if (p === 'main') renderProfile();
  if (p === 'rooms') listRooms();
  if (p === 'create') renderCreate();
  if (p === 'brains') { $('#c-note').textContent = ''; renderBrains(); }
}

function backToMenu(message = '') {
  closeNet();
  mode = 'local';
  document.body.classList.remove('online', 'host');
  ['#wait', '#quit', '#result', '#cheatsheet'].forEach((v) => $(v).classList.remove('open'));
  panels.forEach((p) => $(p).classList.remove('open'));
  if (location.search) history.replaceState(null, '', location.pathname);
  menu.invite = null;
  setPlayer(null);                  // in the background, the AI fights by itself
  $('#menu').classList.add('open');
  goTo('main');
  $('#m-error').textContent = message;
}

function renderInvite() {
  const inv = menu.invite;
  $('#invite').hidden = !inv;
  if (inv) $('#invite').textContent = inv.token ? 'Te invitaron a pelear: tu gallo ya está asignado.' : 'Vas a entrar a una sala.';
}
function renderRoosters() {
  document.querySelectorAll('.card').forEach((c) => c.classList.toggle('active', (c.dataset.rooster === '' ? null : +c.dataset.rooster) === menu.rooster));
  $('#g-back').hidden = !!menu.invite;
  $('#g-confirm').textContent = menu.invite ? 'Entrar a la sala' : menu.afterRooster !== 'local' ? 'Continuar ►' : menu.rooster === null ? 'Ver la pelea' : '⚔ Iniciar pelea';
}
function renderProfile() {
  $('#profile-name').textContent = myName();
  const slot = $('[data-portrait-profile]');
  slot.textContent = ''; slot.className = tone(menu.rooster ?? 0); slot.append(portrait(menu.rooster ?? 0));
}

// Title: any key or click. Whoever already has a saved name goes straight to the menu.
function passTitle() {
  if (menu.screen !== 'title' || !inMenu()) return;
  if (menu.invite || !(localStorage.getItem('coliseum.name') ?? localStorage.getItem('coliseo.nombre'))) { menu.afterName = menu.invite ? 'rooster' : 'main'; goTo('name'); } else goTo('main');
}
$('#p-title').addEventListener('click', passTitle);
addEventListener('keydown', (e) => { if (menu.screen === 'title' && inMenu() && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); passTitle(); } });

// Name
$('#player-name').value = localStorage.getItem('coliseum.name') ?? localStorage.getItem('coliseo.nombre') ?? '';
function confirmName() {
  localStorage.setItem('coliseum.name', myName());
  const inv = menu.invite;
  if (inv?.token) { net.links = []; connect(inv.room, { token: inv.token }); return; }
  goTo(menu.afterName);
}
$('#n-continue').addEventListener('click', confirmName);
$('#player-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') confirmName(); });

// Rooster
{ const g = localStorage.getItem('coliseum.rooster') ?? localStorage.getItem('coliseo.gallo'); if (g !== null) menu.rooster = g === '' ? null : +g === 1 ? 1 : 0; }
document.querySelectorAll('.card').forEach((c) => {
  c.addEventListener('click', () => { menu.rooster = c.dataset.rooster === '' ? null : +c.dataset.rooster; renderRoosters(); });
});
$('#g-confirm').addEventListener('click', () => {
  localStorage.setItem('coliseum.rooster', menu.rooster ?? '');
  const inv = menu.invite;
  if (!inv) {
    if (menu.afterRooster === 'local') { $('#menu').classList.remove('open'); $('#m-error').textContent = ''; setPlayer(menu.rooster); } else goTo(menu.afterRooster);
    return;
  }
  const saved = savedRoom();
  if (saved?.id === inv.room && (saved.mine?.key || saved.mine?.token)) { net.links = saved.links ?? []; connect(inv.room, saved.mine); return; }   // it is your own room
  net.links = []; connect(inv.room, menu.rooster === null ? {} : { seat: menu.rooster });
});

// Main menu and options
// The rooster is chosen when you go in to play, not on arrival: quick fight, rooms and championship go through that screen first.
const chooseRooster = (dest) => { menu.afterRooster = dest; goTo('rooster'); };
$('#m-local').addEventListener('click', () => chooseRooster('local'));
$('#m-rooms').addEventListener('click', () => { menu.tournamentsOnly = false; chooseRooster('rooms'); });
$('#m-tournament').addEventListener('click', () => chooseRooster('tournament'));
$('#m-options').addEventListener('click', () => goTo('options'));
$('#profile').addEventListener('click', () => goTo('options'));
$('#admin-enter').addEventListener('click', () => { menu.tournamentsOnly = false; goTo('rooms'); });
$('#m-controls').addEventListener('click', () => $('#controls').classList.add('open'));
$('#controls-close').addEventListener('click', () => { if (capturing) endCapture(undefined); $('#controls').classList.remove('open'); });
$('#o-name').addEventListener('click', () => { menu.afterName = 'main'; goTo('name'); });
$('#o-cheatsheet').addEventListener('click', openCheatsheet);

// ───────────── Brains: own model and key per rooster (local fight only) ─────────────
// The provider and the model are remembered in this browser. The key is NOT: it lives in this variable until the tab is closed.
const BRAINS_KEY = 'coliseum.brains', PROVIDERS = ['server', 'anthropic', 'openai', 'gemini', 'grok', 'deepseek'];
const SUGGESTED = { anthropic: 'claude-opus-5-5', openai: 'el nombre del modelo en la API de OpenAI', gemini: 'el nombre del modelo en la API de Gemini', grok: 'el nombre del modelo en la API de xAI', deepseek: 'el nombre del modelo en la API de DeepSeek' };
const brains = [0, 1].map(() => ({ provider: 'server', model: '', key: '' }));
try {
  JSON.parse(localStorage.getItem(BRAINS_KEY)).forEach((c, i) => {
    if (brains[i] && PROVIDERS.includes(c?.provider)) Object.assign(brains[i], { provider: c.provider, model: String(c.model ?? '').slice(0, 80) });
  });
} catch { /* nothing saved */ }
function renderBrains() {
  brains.forEach((c, i) => {
    $(`#c${i}-prov`).value = c.provider; $(`#c${i}-model`).value = c.model; $(`#c${i}-key`).value = c.key;
    $(`#c${i}-model`).placeholder = SUGGESTED[c.provider] ?? '';
    document.querySelector(`.brain[data-i="${i}"]`).classList.toggle('own', c.provider !== 'server');
  });
}
[0, 1].forEach((i) => $(`#c${i}-prov`).addEventListener('change', (e) => {
  brains.forEach((x, k) => { x.model = $(`#c${k}-model`).value.trim(); x.key = $(`#c${k}-key`).value.trim(); });   // do not lose what was already typed for the other rooster
  const c = brains[i]; c.provider = e.target.value; c.key = '';      // one provider's key is no good for another
  c.model = c.provider === 'anthropic' ? SUGGESTED.anthropic : '';
  renderBrains();
}));
$('#c-apply').addEventListener('click', () => {
  const note = $('#c-note'), fresh = brains.map((c, i) => ({ provider: c.provider, model: $(`#c${i}-model`).value.trim(), key: $(`#c${i}-key`).value.trim() }));
  const missing = fresh.findIndex((c) => c.provider !== 'server' && (!c.model || !c.key));
  if (missing >= 0) { note.textContent = `A ${ROOSTERS[missing].name} le falta el modelo o la clave.`; return; }
  fresh.forEach((c, i) => {
    Object.assign(brains[i], c);
    agents[i].configure(c.provider === 'server' ? null : { provider: c.provider, key: c.key, model: c.model });
  });
  try { localStorage.setItem(BRAINS_KEY, JSON.stringify(brains.map(({ provider, model }) => ({ provider, model })))); } catch { /* no storage */ }
  note.textContent = `Listo. ${fresh.map((c, i) => `${ROOSTERS[i].name}: ${c.provider === 'server' ? 'por defecto' : c.model}`).join(' · ')}. Se usa en la pelea local.`;
});
document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => goTo(b.dataset.goto)));

// Championship
$('#t-create').addEventListener('click', () => { menu.type = 'tournament'; goTo('create'); });
$('#t-view').addEventListener('click', () => { menu.tournamentsOnly = true; goTo('rooms'); });
$('#t-join').addEventListener('click', () => { menu.tournamentsOnly = false; goTo('rooms'); askLink(); });

// Create room
function renderCreate() {
  const tournament = menu.type === 'tournament', g = menu.rooster;
  if (!$('#room-name').value.trim()) $('#room-name').value = `Gallera de ${myName()}`.slice(0, 28);
  $('#type-normal').classList.toggle('active', !tournament); $('#type-tournament').classList.toggle('active', tournament);
  $('#field-rival').hidden = tournament || g === null;
  $('#field-p0').hidden = $('#field-p1').hidden = tournament || g !== null;
  $('#create-note').textContent = tournament
    ? 'Todos entran a la sala y ahí se sortea la llave. Hacen falta 3 jugadores; uno puede llevar la cámara.'
    : g === null ? 'Tú diriges: decides quién ocupa cada gallo.' : `Tú peleas con ${ROOSTERS[g].name}.`;
  $('#room-spectators').disabled = tournament; if (tournament) $('#room-spectators').checked = true;
}
$('#type-normal').addEventListener('click', () => { menu.type = 'normal'; renderCreate(); });
$('#type-tournament').addEventListener('click', () => { menu.type = 'tournament'; renderCreate(); });
$('#m-create').addEventListener('click', () => { menu.type = 'normal'; goTo('create'); });
$('#m-create-ok').addEventListener('click', async () => {
  const g = menu.rooster, tournament = menu.type === 'tournament';
  const seats = tournament ? ['open', 'open'] : g === null ? [$('#m-p0').value, $('#m-p1').value] : [0, 1].map((i) => (i === g ? 'host' : $('#m-rival').value));
  $('#m-error').textContent = 'Creando la sala…';
  try {
    const body = { name: $('#room-name').value.trim() || `Gallera de ${myName()}`, seats, tournament, spectators: $('#room-spectators').checked, chaos: $('#room-chaos').checked };
    const r = await fetch('/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
    net.links = d.seats.map((p, i) => (seats[i] === 'link' ? { seat: i, url: `${location.origin}/?room=${d.id}&t=${p.token}` } : null)).filter(Boolean);
    const mine = { key: d.key, token: tournament || g === null ? undefined : d.seats[g].token };
    sessionStorage.setItem('coliseum.room', JSON.stringify({ id: d.id, mine, links: net.links }));   // so the room is not lost when the page reloads
    connect(d.id, mine);
  } catch (e) {
    $('#m-error').textContent = e instanceof TypeError ? 'El servidor de salas no responde. ¿Está levantado con Docker?' : String(e.message);
  }
});

// Online rooms
let roomsSeen = [];
function renderRooms() {
  const box = $('#rooms'), filter = $('#room-search').value.trim().toLowerCase();
  box.textContent = '';
  const list = roomsSeen.filter((s) => (!menu.tournamentsOnly || s.mode === 'tournament') && (!filter || s.name.toLowerCase().includes(filter)));
  if (!list.length) {
    box.append(create('div', { className: 'empty', textContent: roomsSeen.length ? 'Ninguna sala coincide.' : menu.tournamentsOnly ? 'No hay campeonatos en curso.' : 'No hay salas abiertas. Crea una y comparte el enlace.' }));
    return;
  }
  const table = create('table', { className: 'table' }), body = create('tbody');
  const saved = savedRoom(), mine = saved?.mine?.key || saved?.mine?.token ? saved.mine : null;
  table.append(create('thead', {}, create('tr', {}, ...['Nombre de la sala', 'Jugadores', 'Estado', 'Acciones'].map((t) => create('th', { textContent: t })))), body);
  for (const s of list) {
    const tournament = s.mode === 'tournament';
    const who = tournament ? `${s.people} en la sala` : s.seats.map((p, i) => `${ROOSTERS[i].name}: ${p.type === 'ai' ? 'IA' : p.connected ? p.name : 'libre'}`).join(' · ');
    const anyFree = s.seats.some((p) => p.free);
    const status = s.state === 'fight' ? ['fight', 'En pelea'] : tournament ? ['joinable', 'Campeonato'] : anyFree ? ['joinable', 'Abierta'] : ['watch', 'Mirar'];
    const act = create('td', { className: 'act' });
    const join = (text, data, cls = 'btn') => act.append(create('button', { className: cls, textContent: text, onclick: () => { net.links = []; connect(s.id, data); } }));
    if (mine && s.id === saved.id) join('► Volver', mine, 'btn gold');   // your own seat or room: take it back
    if (tournament) join('► Entrar', {}, 'btn gold');
    else s.seats.forEach((p, i) => { if (p.free) join(`► ${ROOSTERS[i].name}`, { seat: i }, 'btn gold'); });
    if (!tournament && s.allowsSpectators) join('◉ Mirar', {});
    body.append(create('tr', {},
      create('td', {}, s.name, create('small', { textContent: who })),
      create('td', { textContent: tournament ? `${s.people}` : `${s.seats.filter((p) => p.type === 'ai' || p.connected).length}/2` }),
      create('td', {}, create('span', { className: `pill ${status[0]}`, textContent: status[1] })), act));
  }
  box.append(table);
}
async function listRooms() {
  try { roomsSeen = await (await fetch('/api/rooms')).json(); renderRooms(); }
  catch { $('#rooms').textContent = ''; $('#rooms').append(create('div', { className: 'empty', textContent: 'El servidor de salas no responde.' })); }
}
$('#m-refresh').addEventListener('click', listRooms);
setInterval(() => { if (inMenu() && menu.screen === 'rooms' && !document.hidden) listRooms(); }, 4000);
// The search box also accepts a pasted invitation link: Enter joins.
function askLink() { const b = $('#room-search'); b.value = ''; b.placeholder = 'Pega aquí el enlace y pulsa Enter'; b.focus(); renderRooms(); }
$('#m-join').addEventListener('click', askLink);
$('#room-search').addEventListener('input', renderRooms);
$('#room-search').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const v = e.target.value.trim(), m = /[?&]room=([a-z0-9]{4,12})/i.exec(v) ?? /^([a-f0-9]{6})$/i.exec(v);
  if (!m) { $('#m-error').textContent = 'Eso no parece un enlace de sala.'; return; }
  const t = /[?&]t=([a-f0-9]{8,64})/i.exec(v);
  e.target.value = ''; net.links = [];
  connect(m[1].toLowerCase(), t ? { token: t[1] } : menu.rooster === null ? {} : { seat: menu.rooster });
});

// ───────────── Esc menu ─────────────
function askQuit() {
  if (inMenu()) return;
  releaseMouse();
  const online = mode === 'online';
  $('#quit-no').textContent = player !== null ? '► Seguir pelea' : '► Seguir mirando';
  $('#quit-text').textContent = !online ? (player !== null ? 'Si vuelves al inicio, esta pelea se pierde.' : '')
    : net.host ? 'Si sales, la sala sigue abierta un minuto por si quieres volver.'
    : net.seat !== null ? 'Si sales, tu gallo se queda sin jugador.' : '';
  $('#wait').classList.remove('open');
  $('#quit').classList.add('open');
  $('#quit-no').focus();
}
const closeQuit = () => $('#quit').classList.remove('open');
$('#open-menu').addEventListener('click', askQuit);
$('#wait-leave').addEventListener('click', askQuit);
$('#quit-no').addEventListener('click', closeQuit);
$('#quit-yes').addEventListener('click', () => { closeQuit(); backToMenu(''); });
$('#quit-controls').addEventListener('click', () => { closeQuit(); $('#controls').classList.add('open'); });
$('#quit-cheatsheet').addEventListener('click', () => { closeQuit(); openCheatsheet(); });
$('#quit-restart').addEventListener('click', () => { closeQuit(); $('#new-fight').click(); });
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if ($('#cheatsheet').classList.contains('open')) $('#cheatsheet').classList.remove('open');
  else if ($('#controls').classList.contains('open')) $('#controls').classList.remove('open');
  else if ($('#quit').classList.contains('open')) closeQuit();
  else askQuit();
});

// ───────────── Cheat sheet of controls and combos ─────────────
function openCheatsheet() {
  const keys = (a) => controls.keys[a].map((c) => create('kbd', { textContent: keyName(c) }));
  const left = $('#cheatsheet-controls'), right = $('#cheatsheet-combos');
  left.textContent = ''; right.textContent = '';
  left.append(create('h3', { textContent: 'Controles básicos' }));
  for (const [a, [title]] of Object.entries(ACTIONS)) left.append(create('div', { className: 'line' }, ...keys(a), create('span', { textContent: title })));
  right.append(create('h3', { textContent: 'Combos (los dos gallos)' }));
  for (const [s, r] of Object.entries(COMBOS)) {
    right.append(create('div', { className: 'line' }, ...[...s].map((c) => create('kbd', { textContent: keyOf(c === 'L' ? 'peck' : 'claws') })), '→', create('span', { textContent: ATTACK_NAME[r] })));
  }
  right.append(create('h3', { textContent: 'Habilidades', style: 'margin-top:14px' }));
  ROOSTERS.forEach((g, i) => {
    for (const k of ['basic', 'ultimate', 'trance']) {
      right.append(create('div', { className: 'line' }, create('kbd', { textContent: keyOf(k) }), create('span', { textContent: `${g.name}: ${ABILITIES[sim.roosters[i].kit[k]].name}` })));
    }
  });
  $('#cheatsheet').classList.add('open');
}
$('#cheatsheet-close').addEventListener('click', () => $('#cheatsheet').classList.remove('open'));

// ───────────── Fight result ─────────────
let resultT = 0;
function showResult(winner) {
  clearTimeout(resultT);
  resultT = setTimeout(() => {
    if (inMenu() || sim.phase !== 'end') return;
    releaseMouse();
    const panel = $('#result .panel'), slot = $('#result-portrait');
    panel.classList.remove('tone-red', 'tone-blue'); panel.classList.add(tone(winner));
    slot.textContent = ''; slot.append(portrait(winner));
    $('#result-title').textContent = player === null ? `¡Gana ${ROOSTERS[winner].name}!` : player === winner ? '¡Victoria!' : 'Derrota';
    $('#result-text').textContent = `${$(`#who${winner}`).textContent} se lleva la pelea con ${ROOSTERS[winner].name}.`;
    $('#result-rematch').hidden = !!net.room?.tournament;
    $('#result').classList.add('open');
  }, 2200);
}
const closeResult = () => { clearTimeout(resultT); $('#result').classList.remove('open'); };
$('#result-rematch').addEventListener('click', () => { closeResult(); $('#new-fight').click(); });
$('#result-room').addEventListener('click', () => { closeResult(); renderRoom(false); $('#wait').classList.add('open'); $('#wait').dataset.auto = '0'; });
$('#result-home').addEventListener('click', () => { closeResult(); backToMenu(''); });

{ // Invitation link: ?room=ID (watch or free seat) and, if it carries &t=, a reserved seat.
  const q = new URLSearchParams(location.search), room = q.get('room');
  if (room && /^[a-z0-9]{4,12}$/i.test(room)) { menu.invite = { room, token: q.get('t') }; menu.afterName = 'rooster'; }
}
renderNames();
goTo(menu.invite ? 'name' : 'title');

// ───────────── Main loop ─────────────
let prev = performance.now(), acc = 0;
function frame(now) {
  const dtReal = Math.min(0.1, (now - prev) / 1000);
  prev = now;
  readInput(now);
  let alpha = 1;
  if (mode === 'local') {   // fixed-step simulation, interpolated drawing
    slowMo = Math.max(0, slowMo - dtReal);
    hitStop = Math.max(0, hitStop - dtReal);
    if (hitStop <= 0) acc += dtReal * (slowMo > 0 ? 0.3 : 1);
    let n = 0;
    sim.autoRematch = player === null;   // with someone playing, the result waits for their choice
    while (acc >= CFG.DT && n < 4) { sim.step(); processEvents(); acc -= CFG.DT; n++; }
    if (n === 4) acc = 0;
    agents.forEach((a) => a.tick(now));
    alpha = acc / CFG.DT;
  } else {                  // the server rules: interpolate between the previous state and the last one received
    sendInput(now);
    alpha = Math.min(1, (now - net.tSnap) / (1000 * CFG.DT));
    hitStop = slowMo = 0;
  }
  gameScene.frame(sim, alpha, dtReal);
  renderScore();
  if (announceT > 0 && (announceT -= dtReal) <= 0) $('#announce').classList.remove('visible');
  requestAnimationFrame(frame);
}
agents.forEach((a) => renderMind(a.i));
requestAnimationFrame(frame);

// Debugging from the console: __fight.advance(30) fast-forwards one second of fight frame by frame.
function advance(steps) {
  for (let i = 0; i < steps; i++) { sim.step(); processEvents(); gameScene.frame(sim, 1, CFG.DT); }
  renderScore();
}
window.__fight = { sim, agents, gameScene, net, showCutIn, advance, BALANCE, input, setPlayer, processEvents, renderScore, backToMenu, connect, mode: () => mode };   // to inspect from the console
