// Cliente. Tiene dos modos:
//   local  – la pelea corre en este navegador: árbitro, agentes aislados y visor.
//   online – la pelea corre en el servidor; aquí solo se dibuja el estado que llega
//            y se envían los controles del gallo que te toca.
import { Simulacion, CFG, ATAQUES, HABILIDADES, PERFILES, ARENA, EVENTOS, FURIA_MAX, COMBOS, NOMBRE_ATAQUE } from './sim.js';
import { observar, validarDecision, describirEvento } from './protocolo.js';
import { Escena } from './escena.js';

const GALLOS = [
  {
    nombre: 'Brasa', estilo: 'agresivo',
    paleta: { cuerpo: 0xc9241c, pecho: 0xe2401c, cuello: 0xd92a1c, punta: 0xffa62a, pechera: 0xf0641e, pecheraPunta: 0xffc83c, cresta: 0xe02a1a, crestaPunta: 0xff8a1e,
      cara: 0xb81c1c, barba: 0xd0261e, cola: 0xc4201a, cola2: 0xe8501c, colaPunta: 0xffb02e, equipo: 0xff5a3c, brillo: 0xff5a1e },
    corte: { fondo: 'linear-gradient(100deg,#ff1f1a 0%,#ff8a00 55%,#ffe44a 100%)', iris: '#ffe23c', pluma: '#c8472f', pluma2: '#8f2a1c' },
  },
  {
    nombre: 'Zafiro', estilo: 'tactico',
    paleta: { cuerpo: 0x1f66d8, pecho: 0xe4ecf8, cuello: 0x2478ea, punta: 0x6cc4ff, pechera: 0xf2f6fc, pecheraPunta: 0xb9cdea, cresta: 0x2a7af0, crestaPunta: 0x7fd2ff,
      cara: 0x1850b4, barba: 0x1c58c4, cola: 0x1a50c0, cola2: 0x12389a, colaPunta: 0x66c0ff, equipo: 0x3c8bff, brillo: 0x4fb4ff },
    corte: { fondo: 'linear-gradient(100deg,#1b2cff 0%,#18b4ff 55%,#b8fff2 100%)', iris: '#7cf0ff', pluma: '#eef2f8', pluma2: '#aab8d0' },
  },
];

const $ = (s) => document.querySelector(s);
const crear = (etiqueta, props = {}, ...hijos) => { const el = Object.assign(document.createElement(etiqueta), props); el.append(...hijos); return el; };

// ───────────── Balance ─────────────
// Tres capas, de menor a mayor prioridad: valores por defecto del código,
// web/balance.json y los ajustes hechos en el panel (guardados en este navegador).
// En una sala en línea mandan los números del servidor (código + balance.json).
const BALANCE = { general: CFG, ataques: ATAQUES, habilidades: HABILIDADES, gallos: PERFILES, arena: ARENA };
const NO_AJUSTABLE = new Set(['R', 'RADIO', 'DT', 'SALTOS_MAX', 'RONDAS_PARA_GANAR', 'nombre']);
const CLAVE_LOCAL = 'coliseo.balance';
function fundir(destino, origen) {
  if (!origen || typeof origen !== 'object') return;
  for (const k of Object.keys(origen)) {
    if (!(k in destino) || NO_AJUSTABLE.has(k)) continue;
    if (typeof destino[k] === 'object') fundir(destino[k], origen[k]);
    else if (typeof destino[k] === 'number' && Number.isFinite(origen[k])) destino[k] = origen[k];
  }
}
try { fundir(BALANCE, await (await fetch('balance.json')).json()); } catch { /* sin archivo: valores por defecto */ }
const BALANCE_ARCHIVO = structuredClone(BALANCE);
try { fundir(BALANCE, JSON.parse(localStorage.getItem(CLAVE_LOCAL))); } catch { /* ajustes locales ilegibles: se ignoran */ }

const sim = new Simulacion((Math.random() * 1e9) | 0);
const paletas = GALLOS.map((g) => g.paleta);
const escena = new Escena($('#lienzo'), paletas, $('#flotantes'));

let modo = 'local';            // 'local' | 'online'
let jugador = null;            // índice del gallo que controlas, o null si solo miras
const red = { ws: null, sala: null, puesto: null, anfitrion: false, enlaces: [], tSnap: 0 };

class Agente {
  constructor(i) {
    this.i = i; this.limite = 7000; this.pendiente = null; this.ultimoFin = 0; this.sec = 0; this.bitacora = [];
    this.info = { cerebro: 'instinto', modelo: null, ms: 0, pensamiento: '', decision: null, error: null, n: 0 };
    this.worker = new Worker(new URL('./agente.worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev) => this.recibir(ev.data);
    this.worker.onerror = (e) => { this.info.error = 'El agente falló al arrancar.'; console.error('agente', i, e.message); pintarMente(i); };
    this.worker.postMessage({ tipo: 'config', cfg: { indice: i, estilo: GALLOS[i].estilo } });
  }

  recibir(m) {
    if (m.tipo === 'estado') {
      this.info.modelo = m.llm ? m.modelo : null;
      pintarServidor();
    } else if (m.tipo === 'decision') {
      if (!this.pendiente || m.id !== this.pendiente.id) return;   // respuesta vieja: se ignora
      this.pendiente = null; this.ultimoFin = performance.now();
      if (modo !== 'local') return;
      const d = validarDecision(m.decision);
      this.info.error = m.error ?? (d ? null : 'Decisión inválida: descartada.');
      if (d && sim.fase === 'pelea') {
        const { pensamiento, ...tactica } = d;
        sim.gallos[this.i].decision = tactica;
        Object.assign(this.info, { cerebro: m.cerebro, ms: m.ms, pensamiento, decision: tactica, n: this.info.n + 1 });
      }
    }
    pintarMente(this.i);
  }

  // propio: { proveedor, clave, modelo } para pensar con la clave del usuario, o null para volver al servidor.
  configurar(propio) {
    this.limite = propio ? 27000 : 7000;      // los modelos grandes tardan más en decidir
    this.pendiente = null; this.info.error = null;
    this.worker.postMessage({ tipo: 'config', cfg: { propio } });
  }

  tic(ahora) {
    if (modo !== 'local' || sim.fase !== 'pelea' || this.i === jugador) return;   // al gallo de la persona no lo decide ningún agente
    if (this.pendiente && ahora - this.pendiente.t > this.limite) this.pendiente = null;   // se colgó: seguimos
    if (this.pendiente || ahora - this.ultimoFin < 150) return;
    this.pendiente = { id: ++this.sec, t: ahora };
    this.worker.postMessage({ tipo: 'observar', id: this.sec, obs: observar(sim, this.i, this.bitacora) });
  }
}
const agentes = [new Agente(0), new Agente(1)];

// ───────────── Controles: una persona maneja un gallo con el teclado ─────────────
const mando = { mx: 0, mz: 0, bloquear: false, cargar: false, recargar: false, saltar: false, dash: false, ataque: null, ataqueT: 0, habilidad: null };
const pulsadas = new Set();

// Cada acción admite hasta dos teclas o botones del mouse; se cambian en el panel Controles
// y se guardan en este navegador. Los botones del mouse se llaman Mouse0 (izq), Mouse1 (medio), Mouse2 (der)…
const ACCIONES = {
  adelante: ['Avanzar', ['KeyW', 'ArrowUp']], atras: ['Retroceder', ['KeyS', 'ArrowDown']],
  izquierda: ['Izquierda', ['KeyA', 'ArrowLeft']], derecha: ['Derecha', ['KeyD', 'ArrowRight']],
  saltar: ['Salto (x2)', ['Space']], dash: ['Dash', ['ShiftLeft', 'ShiftRight']],
  pico: ['Pico (golpe rápido)', ['Mouse0', 'KeyJ']], garras: ['Garras (golpe fuerte)', ['Mouse2', 'KeyK']],
  bloquear: ['Escudo (mantener)', ['KeyE', 'KeyL']], recargar: ['Recargar (mantener)', ['KeyR']],
  basica: ['Habilidad', ['Digit1', 'KeyU']], definitiva: ['Definitiva', ['Digit2', 'KeyI']],
  trance: ['Trance', ['Digit3', 'KeyO']], cargar: ['Cargar rayo (mantener)', ['Digit4', 'KeyH']],
  fijar: ['Fijar / soltar la mira', ['KeyQ', 'Mouse1']],
};
const CLAVE_CONTROLES = 'coliseo.controles';
const controles = { teclas: {}, sens: 1, invertirY: false };
function controlesPorDefecto() {
  for (const [a, [, teclas]] of Object.entries(ACCIONES)) controles.teclas[a] = [...teclas];
  controles.sens = 1; controles.invertirY = false;
}
controlesPorDefecto();
try {
  const g = JSON.parse(localStorage.getItem(CLAVE_CONTROLES));
  for (const a of Object.keys(ACCIONES)) {
    if (Array.isArray(g?.teclas?.[a])) controles.teclas[a] = g.teclas[a].filter((c) => typeof c === 'string').slice(0, 2);
  }
  if (Number.isFinite(g?.sens)) controles.sens = Math.max(0.2, Math.min(3, g.sens));
  controles.invertirY = !!g?.invertirY;
} catch { /* nada guardado: valores por defecto */ }
const guardarControles = () => localStorage.setItem(CLAVE_CONTROLES, JSON.stringify(controles));

const NOMBRE_TECLA = {
  Mouse0: 'Clic izq', Mouse1: 'Clic medio', Mouse2: 'Clic der', Mouse3: 'Mouse 4', Mouse4: 'Mouse 5',
  Space: 'Espacio', ShiftLeft: 'Shift', ShiftRight: 'Shift der', ControlLeft: 'Ctrl', ControlRight: 'Ctrl der', AltLeft: 'Alt', AltRight: 'Alt der',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Tab: 'Tab', Enter: 'Enter', CapsLock: 'Bloq Mayús',
};
const nombreTecla = (c) => NOMBRE_TECLA[c] ?? c.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num ');
const teclaDe = (accion) => nombreTecla(controles.teclas[accion][0] ?? controles.teclas[accion][1] ?? '—');
const activa = (accion) => controles.teclas[accion].some((c) => pulsadas.has(c));
const accionesDe = (codigo) => Object.keys(ACCIONES).filter((a) => controles.teclas[a].includes(codigo));

const escribiendo = (e) => ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName);
const enMenu = () => $('#menu').classList.contains('abierto');
const mouseCapturado = () => document.pointerLockElement === $('#lienzo');
let capturando = null;   // casilla del panel Controles que espera una tecla nueva

// Una tecla o botón recién pulsado: dispara las acciones de un solo toque.
function pulsar(codigo) {
  pulsadas.add(codigo);
  for (const a of accionesDe(codigo)) {
    if (a === 'saltar') mando.saltar = true;
    else if (a === 'dash') mando.dash = true;
    else if (a === 'pico' || a === 'garras') { mando.ataque = a; mando.ataqueT = performance.now(); }   // se recuerda un instante para encadenar combos
    else if (a === 'basica' || a === 'definitiva' || a === 'trance') mando.habilidad = a;
    else if (a === 'fijar') alternarMira();
  }
}
addEventListener('keydown', (e) => {
  if (jugador === null || escribiendo(e) || enMenu() || capturando) return;
  const mias = accionesDe(e.code);
  if (mias.length && !e.ctrlKey && !e.metaKey) e.preventDefault();   // que Espacio o Tab no muevan la página
  if (e.repeat) return;
  pulsar(e.code);
});
addEventListener('keyup', (e) => pulsadas.delete(e.code));
addEventListener('blur', () => pulsadas.clear());

// Mouse: un clic en la arena lo captura (Esc lo suelta). Capturado, mueve la cámara y sus botones son acciones.
const lienzo = $('#lienzo');
lienzo.addEventListener('mousedown', (e) => {
  if (jugador === null || enMenu()) return;
  if (!mouseCapturado()) { lienzo.requestPointerLock?.(); return; }
  e.preventDefault();
  pulsar(`Mouse${e.button}`);
});
addEventListener('mouseup', (e) => pulsadas.delete(`Mouse${e.button}`));
lienzo.addEventListener('contextmenu', (e) => { if (jugador !== null) e.preventDefault(); });
addEventListener('mousemove', (e) => {
  if (!mouseCapturado() || jugador === null) return;
  const k = 0.0026 * controles.sens;
  escena.girarJugador(e.movementX * k, e.movementY * k * (controles.invertirY ? -1 : 1));
});
lienzo.addEventListener('wheel', (e) => {
  if (jugador === null || escena.modo !== 'jugador') return;
  e.preventDefault(); escena.acercarJugador(e.deltaY > 0 ? 1.1 : 0.9);
}, { passive: false });
document.addEventListener('pointerlockchange', () => {
  if (!mouseCapturado()) ['Mouse0', 'Mouse1', 'Mouse2', 'Mouse3', 'Mouse4'].forEach((c) => pulsadas.delete(c));
  pintarAyuda();
});
const soltarMouse = () => { if (document.pointerLockElement) document.exitPointerLock(); };

function alternarMira() {
  if (jugador === null) return;
  if (escena.modo !== 'jugador') camaraDeJugador();   // venías de una cámara de espectador
  else escena.jug.fijada = !escena.jug.fijada;
  pintarAyuda();
}
function camaraDeJugador() {
  escena.camaraJugador(jugador);
  document.querySelectorAll('[data-camara]').forEach((b) => b.classList.remove('activo'));
}
function pintarAyuda() {
  const el = $('#ayuda');
  el.classList.toggle('jugando', jugador !== null);
  if (jugador === null) { el.textContent = 'Arrastra para girar · rueda para acercar · clic derecho para desplazar · WASD para caminar · Q/E bajar y subir · F seguir la pelea'; return; }
  const fijada = escena.modo === 'jugador' && escena.jug.fijada;
  el.textContent = (mouseCapturado() ? 'Esc suelta el mouse' : 'Esc: menú · clic en la arena para usar el mouse')
    + ` · Mira ${fijada ? 'fijada en el rival' : 'libre'} (${teclaDe('fijar')} la cambia) · rueda: acercar`;
}

// La tecla de cada habilidad, para tu barra de abajo.
function pintarTeclasHab() {
  [0, 1].forEach((i) => { for (const [k, a] of [['basica', 'basica'], ['definitiva', 'definitiva'], ['trance', 'trance'], ['carga', 'cargar']]) $(`#hab${i}${k}`).dataset.tecla = teclaDe(a); });
}

function leerMando(ahora) {
  if (jugador === null) return;
  // Mover respecto a la cámara: avanzar va hacia donde miras.
  const m = escena.camera.matrixWorld.elements;
  let fx = -m[8], fz = -m[10];
  const n = Math.hypot(fx, fz) || 1; fx /= n; fz /= n;
  const t = (a) => (activa(a) ? 1 : 0);
  const ad = t('adelante') - t('atras'), lat = t('derecha') - t('izquierda');
  let mx = fx * ad - fz * lat, mz = fz * ad + fx * lat;
  const largo = Math.hypot(mx, mz);
  if (largo > 1) { mx /= largo; mz /= largo; }
  mando.mx = mx; mando.mz = mz; mando.bloquear = activa('bloquear'); mando.cargar = activa('cargar'); mando.recargar = activa('recargar');
  if (mando.ataque && ahora - mando.ataqueT > 450) mando.ataque = null;
}

function fijarJugador(i, reiniciar = true) {
  jugador = i;
  if (modo === 'local') sim.gallos.forEach((g, k) => { g.humano = k === i; g.mando = k === i ? mando : null; });
  Object.assign(mando, { mx: 0, mz: 0, bloquear: false, cargar: false, recargar: false, saltar: false, dash: false, ataque: null, habilidad: null });
  pulsadas.clear();
  document.body.classList.toggle('jugando', i !== null);   // la barra de abajo es solo del espectador
  document.querySelectorAll('.lado').forEach((l, k) => l.classList.toggle('mio', k === i));
  pintarTeclasHab();
  if (i !== null) paneles.forEach((p) => $(p).classList.remove('abierto'));
  escena.sinPaseo = i !== null;
  if (i === null) { soltarMouse(); camara('libre'); } else camaraDeJugador();
  pintarAyuda();
  $('#jugar').textContent = i === null ? 'Jugar' : `Juegas con ${GALLOS[i].nombre}`;
  $('#jugar').classList.toggle('activo', i !== null);
  agentes.forEach((a) => pintarMente(a.i));
  pintarNombres();
  if (reiniciar && modo === 'local') sim.nuevaPelea();
}

// ───────────── Marcador y paneles ─────────────
const ETIQUETA = {
  presionar: 'presiona', retroceder: 'retrocede', rodear_izquierda: 'rodea ←', rodear_derecha: 'rodea →',
  mantener_distancia: 'guarda distancia', al_centro: 'al centro',
  pico: 'pico', garras: 'garras', salto_garras: 'salto + garras', ninguno: 'sin ataque',
  bloquear: 'bloquea', esquivar: 'esquiva', saltar: 'salta', contraatacar: 'contraataca', ninguna: 'sin defensa',
  para_atacar: 'dash ofensivo', para_escapar: 'dash de escape', no: 'sin dash',
  basica: '★ habilidad', definitiva: '★★ definitiva', trance: '★ trance', carga: '★ carga rayo',
};
// La chuleta de teclas se arma con los controles actuales. Los nombres de tecla se insertan como texto.
function ayudaTeclas(destino) {
  const k = (a) => crear('kbd', { textContent: teclaDe(a) });
  const mover = ['adelante', 'izquierda', 'atras', 'derecha'].map((a) => teclaDe(a)).join('');
  destino.textContent = '';
  destino.append(
    crear('kbd', { textContent: mover.length <= 4 ? mover : `${teclaDe('adelante')} ${teclaDe('izquierda')} ${teclaDe('atras')} ${teclaDe('derecha')}` }), ' correr · ', k('saltar'), ' salto (x2) · ', k('dash'), ' dash', crear('br'),
    k('pico'), ' pico · ', k('garras'), ' garras · ', k('bloquear'), ' escudo · ', k('recargar'), ' mantener: recargar', crear('br'),
    k('basica'), ' habilidad · ', k('definitiva'), ' definitiva · ', k('trance'), ' trance · ', k('cargar'), ' mantener: cargar rayo', crear('br'),
    k('fijar'), ' fijar o soltar la mira',
  );
}

function pintarMente(i) {
  const a = agentes[i].info, el = $(`#mente${i}`), puesto = modo === 'online' ? red.sala?.puestos[i] : null;
  const cerebro = el.querySelector('.cerebro'), pensamiento = el.querySelector('.pensamiento'), tactica = el.querySelector('.tactica');
  el.classList.toggle('jugador', i === jugador);
  el.querySelector('.error').textContent = '';
  if (i === jugador) {
    cerebro.textContent = 'Tú controlas este gallo'; cerebro.classList.add('ia');
    ayudaTeclas(pensamiento);
    tactica.textContent = '';
    for (const [s, r] of Object.entries(COMBOS)) {
      tactica.append(crear('span', { className: 'combo' }, ...[...s].map((c) => crear('kbd', { textContent: teclaDe(c === 'L' ? 'pico' : 'garras') })), ` ${NOMBRE_ATAQUE[r]}`));
    }
    return;
  }
  if (puesto?.tipo === 'humano') {
    cerebro.textContent = `Jugador · ${puesto.nombre}`; cerebro.classList.add('ia');
    pensamiento.textContent = puesto.conectado ? 'Lo controla desde su navegador.' : 'Sin conexión: mientras vuelve, pelea su instinto.';
    tactica.textContent = '';
    return;
  }
  cerebro.textContent = a.modelo
    ? (a.cerebro === 'llm' ? `IA · ${a.modelo} · ${a.ms} ms` : 'IA en pausa · instinto')
    : 'Instinto (servidor sin clave)';
  cerebro.classList.toggle('ia', !!a.modelo && a.cerebro === 'llm');
  pensamiento.textContent = a.pensamiento ? `“${a.pensamiento}”` : 'Observando…';
  tactica.innerHTML = a.decision
    ? ['movimiento', 'ataque', 'defensa', 'dash', 'habilidad'].filter((k) => !(k === 'habilidad' && a.decision[k] === 'ninguna')).map((k) => `<span class="${k}">${ETIQUETA[a.decision[k]] ?? ''}</span>`).join('') : '';
  el.querySelector('.error').textContent = a.error ?? '';
}

function pintarServidor() {
  const [a, b] = agentes.map((x) => x.info.modelo);
  $('#estado-ia').textContent = a || b
    ? `IA activa: Brasa decide con ${a ?? 'su instinto'} y Zafiro con ${b ?? 'su instinto'}.`
    : 'No hay clave de API, así que los gallos pelean con su instinto de reglas.';
}

const miNombre = () => ($('#nombre').value.trim().slice(0, 16) || 'Jugador');
function pintarNombres() {
  [0, 1].forEach((i) => {
    const p = modo === 'online' ? red.sala?.puestos[i] : null;
    $(`#quien${i}`).textContent = p ? (p.tipo === 'humano' ? (p.nombre || 'Esperando…') : 'IA') : (i === jugador ? miNombre() : 'IA');
  });
}

// ───────────── Corte de habilidad: viñeta rasgada con la mirada del gallo ─────────────
function rasgado(amp) {
  const arriba = [], abajo = [];
  for (let x = 0; x <= 100; x += 2.5) {
    arriba.push(`${x}% ${(Math.random() * amp).toFixed(1)}%`);
    abajo.unshift(`${x}% ${(100 - Math.random() * amp).toFixed(1)}%`);
  }
  return `polygon(${[...arriba, ...abajo].join(',')})`;
}

function ojosSVG(c) {
  const ojo = `
    <polygon points="40,300 150,150 430,205 470,300" fill="${c.pluma2}"/>
    <polygon points="150,150 300,70 470,120 430,205" fill="${c.pluma}"/>
    <polygon points="0,120 150,150 40,300 0,300" fill="${c.pluma}"/>
    <polygon points="165,152 300,104 455,150 432,204 300,220 188,198" fill="#160d08"/>
    <ellipse class="iris" cx="318" cy="162" rx="66" ry="46" fill="${c.iris}"/>
    <ellipse cx="318" cy="162" rx="40" ry="30" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="5"/>
    <ellipse cx="328" cy="166" rx="12" ry="24" fill="#0a0503"/>
    <circle cx="298" cy="146" r="9" fill="#fff"/>
    <polygon points="120,62 492,150 492,186 300,124 130,108" fill="#0e0704"/>
    <polyline points="196,222 318,244 440,214" fill="none" stroke="#160d08" stroke-width="7"/>`;
  return `<svg class="ojos" viewBox="0 0 1000 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <g class="parpadeo"><g>${ojo}</g><g transform="translate(1000,0) scale(-1,1)">${ojo}</g>
    <polygon points="425,0 468,96 500,24 532,96 575,0" fill="#d2382c"/><polygon points="500,24 532,96 575,0" fill="#a3261d"/>
    <polygon points="452,188 548,188 500,300" fill="#f0b030"/><polygon points="500,188 548,188 500,300" fill="#c4861c"/>
    <polygon points="0,0 1000,0 1000,46 500,112 0,46" fill="#000" fill-opacity=".5"/></g></svg>`;
}

const reanimar = (el, clases) => { el.className = ''; void el.offsetWidth; el.className = clases; };

function mostrarCorte(i, nombre) {
  const c = GALLOS[i].corte, el = $('#corte');
  el.innerHTML = `<div class="papel" style="clip-path:${rasgado(9)}"></div>
    <div class="tinta" style="clip-path:${rasgado(7)};background:${c.fondo}">
      <div class="trama"></div><div class="rayas"></div>${ojosSVG(c)}
      <div class="rotulo"><small>${GALLOS[i].nombre}</small><b></b></div>
    </div>`;
  el.querySelector('.rotulo b').textContent = nombre;
  reanimar(el, `activo lado${i}`);
  reanimar($('#destello'), `activo lado${i}`);
}

// Hit combo: cartel con el número de golpes seguidos y lo que devuelve cada uno.
function mostrarCombo(ev) {
  const el = $('#combo');
  $('#combo-n').textContent = `${ev.racha}-Hit Combo!`;
  $('#combo-sp').textContent = `✦ +${ev.bonoSP} SP`;
  $('#combo-sta').textContent = `⚡ +${ev.bonoSTA} STA`;
  $('#combo-x').textContent = `Combo ×${ev.racha}`;
  el.querySelector('.remate').textContent = ev.remate ? NOMBRE_ATAQUE[ev.ataque] : '';
  el.querySelectorAll('.medidor i').forEach((p, k) => p.classList.toggle('on', k < ev.racha));
  reanimar(el, `visible lado${ev.de}`);
}

function efectosDePantalla(ev) {
  const cuadroDeImpacto = (fuerte) => reanimar($('#lienzo'), fuerte ? 'impacto-fuerte' : 'impacto');
  if (ev.tipo === 'habilidad' && !ev.sinCorte) mostrarCorte(ev.de, ev.nombre);
  else if (ev.tipo === 'rayo') { golpeSeco = 0.05 + ev.nivel * 0.08; cuadroDeImpacto(ev.nivel > 0.6); if (ev.nivel > 0.5) reanimar($('#destello'), `activo lado${ev.de}`); }
  else if (ev.tipo === 'golpe' && ev.ataque !== 'pico') { golpeSeco = ev.especial || ev.remate ? 0.11 : 0.06; cuadroDeImpacto(ev.especial || ev.remate); }
  if (ev.tipo === 'golpe' && ev.racha >= 2) mostrarCombo(ev);
  else if (ev.tipo === 'hab_impacto') { golpeSeco = 0.12; cuadroDeImpacto(true); }
  else if (ev.tipo === 'guardia_rota') { golpeSeco = 0.09; cuadroDeImpacto(false); }
  else if (ev.tipo === 'explosion') { golpeSeco = ev.clase === 'rayo' ? 0.03 : 0.07; cuadroDeImpacto(ev.clase !== 'rayo'); }
  else if (ev.tipo === 'evento_arena') {
    const el = $('#alerta');
    el.querySelector('b').textContent = `¡${ev.titulo.toUpperCase()}!`;
    el.querySelector('i').textContent = ev.origen ? `Lo manda ${ev.origen}` : '¡Cuidado en la arena!';
    reanimar(el, 'visible');
  }
}

let anuncioT = 0;
function anunciar(texto, sub = '', seg = 1.8) {
  $('#anuncio b').textContent = texto; $('#anuncio i').textContent = sub;
  $('#anuncio').classList.add('visible'); anuncioT = seg;
}

let camaraLenta = 0, golpeSeco = 0;
function procesarEventos() {
  for (const ev of sim.eventos) {
    escena.evento(ev, sim, paletas);
    efectosDePantalla(ev);
    if (modo === 'local') agentes.forEach((a) => {
      const texto = describirEvento(ev, a.i);
      if (texto) { a.bitacora.push({ t: ev.t, texto }); if (a.bitacora.length > 14) a.bitacora.shift(); }
    });
    if (ev.tipo === 'victoria') mostrarResultado(ev.ganador);
    if (ev.tipo === 'nueva_pelea') { cerrarResultado(); agentes.forEach((a) => { a.bitacora.length = 0; a.worker.postMessage({ tipo: 'reiniciar' }); }); }
    else if (ev.tipo === 'ronda') anunciar(`RONDA ${ev.ronda}`, `${GALLOS[0].nombre} contra ${GALLOS[1].nombre}`, 2.2);
    else if (ev.tipo === 'pelea') anunciar('¡PELEA!', '', 0.9);
    else if (ev.tipo === 'fin_ronda') {
      camaraLenta = ev.motivo === 'ko' ? 1.3 : 0;
      anunciar(ev.motivo === 'ko' ? '¡K.O.!' : '¡TIEMPO!', ev.ganador === null ? 'Ronda empatada' : `${GALLOS[ev.ganador].nombre} gana la ronda`, 3.2);
    } else if (ev.tipo === 'victoria') anunciar(GALLOS[ev.ganador].nombre.toUpperCase(), `${$(`#quien${ev.ganador}`).textContent} · campeón del coliseo`, 6);
  }
  sim.eventos.length = 0;
}

const CAPAS = ['#ff5a4a', '#ffd23c', '#55dd55', '#4aa8ff'];   // de la última que queda (rojo) a la primera que se gasta (azul)
function estadosDe(g, r) {
  const e = [], s = (t) => (t > 0 ? `<b>${t.toFixed(1)} s</b>` : '');
  if (g.estado === 'recarga') e.push(['bueno', '▲ Recargando', 0]);
  if (g.trance > 0) e.push(['bueno', '▲ Trance', g.trance]);
  if (g.furia >= FURIA_MAX) e.push(['bueno', '✦ Furia máxima', 0]);
  if (g.estado === 'bloqueo') e.push(['neutro', '◈ Escudo', 0]);
  if (g.estado === 'carga') e.push(['neutro', '⚡ Cargando rayo', 0]);
  if (g.agotado) e.push(['malo', '▼ Agotado', 0]);
  if (r.trance > 0) e.push(['malo', '▼ Ralentizado', r.trance]);
  if (g.quemadura > 0) e.push(['malo', '🔥 Quemadura', g.quemadura]);
  if (g.estado === 'aturdido') e.push(['malo', '✸ Aturdido', g.aturdidoT]);
  return e.map(([c, n, t]) => `<span class="${c}">${n}${s(t)}</span>`).join('');
}

function pintarMarcador() {
  sim.gallos.forEach((g, i) => {
    const frac = Math.max(0, g.vida / g.vidaMax), capa = g.vida <= 0 ? 0 : Math.min(4, Math.ceil(frac * 4 - 1e-6));
    for (let k = 0; k < 4; k++) $(`#vida${i}c${k}`).style.transform = `scaleX(${Math.max(0, Math.min(1, frac * 4 - k))})`;
    $(`#vidaTxt${i}`).textContent = `${Math.ceil(g.vida)} / ${g.vidaMax}`;
    const chip = $(`#capas${i}`); chip.textContent = `×${capa}`; chip.style.setProperty('--capa', CAPAS[Math.max(0, capa - 1)]);
    $(`#estTxt${i}`).textContent = g.agotado ? 'AGOTADO' : `${Math.round(g.estamina)} / ${CFG.ESTAMINA}`;
    $(`#furiaTxt${i}`).textContent = `${Math.round(g.furia / FURIA_MAX * 100)}%`;
    const est = estadosDe(g, sim.gallos[1 - i]), cont = $(`#estados${i}`);
    if (cont.dataset.v !== est) { cont.dataset.v = est; cont.innerHTML = est; }
    for (const k of ['basica', 'definitiva', 'trance', 'carga']) {
      const h = HABILIDADES[g.kit[k]], el = $(`#hab${i}${k}`), cd = g.cdHab[k];
      const lista = cd <= 0 && g.furia >= h.costo && !g.agotado;
      // Progreso: lo que falte más, la recarga o la furia.
      const progreso = cd > 0 ? 1 - cd / h.cooldown : Math.min(1, g.furia / h.costo);
      el.style.setProperty('--p', `${Math.round(progreso * 100)}%`);
      el.classList.toggle('lista', lista); el.classList.toggle('recarga', cd > 0);
      const texto = cd > 0 ? `${h.nombre} · ${Math.ceil(cd)} s` : h.nombre;
      if (el.textContent !== texto) el.textContent = texto;
    }
    $(`#estamina${i}`).style.transform = `scaleX(${g.estamina / CFG.ESTAMINA})`;
    $(`#estamina${i}`).style.filter = g.agotado ? 'grayscale(1) brightness(.7)' : '';
    $(`#furia${i}`).style.transform = `scaleX(${g.furia / FURIA_MAX})`;
    $(`#furia${i}`).parentElement.dataset.nivel = g.furia >= FURIA_MAX ? 2 : g.furia >= 50 ? 1 : 0;
    $(`#pips${i}`).textContent = '●'.repeat(sim.marcador[i]) + '○'.repeat(CFG.RONDAS_PARA_GANAR - sim.marcador[i]);
  });
  const enTrance = sim.gallos.findIndex((g) => g.trance > 0);
  $('#trance').className = enTrance < 0 ? '' : `activo lado${enTrance}`;
  $('#lineas').classList.toggle('visible', sim.gallos.some((g) => g.estado === 'habilidad' && g.hab && g.hab.fase !== 'recup'));
  { const s = Math.ceil(sim.tiempo); $('#tiempo').textContent = `0${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
  $('#ronda').textContent = `Ronda ${sim.ronda} / ${CFG.RONDAS_PARA_GANAR * 2 - 1}`;
}

// ───────────── Controles del espectador ─────────────
const MODOS = { Digit1: 'libre', Digit2: 'cenital', Digit3: 'gallo0', Digit4: 'gallo1', KeyC: 'cine' };
function camara(m) {
  escena.fijarModo(m);
  document.querySelectorAll('[data-camara]').forEach((b) => b.classList.toggle('activo', b.dataset.camara === m));
}
document.querySelectorAll('[data-camara]').forEach((b) => b.addEventListener('click', () => { camara(b.dataset.camara); pintarAyuda(); }));
addEventListener('keydown', (e) => {
  if (escribiendo(e) || enMenu() || capturando || jugador !== null) return;   // jugando, las teclas son del gallo; las cámaras quedan en los botones
  if (MODOS[e.code]) camara(MODOS[e.code]);
  if (e.code === 'KeyF') escena.seguir = !escena.seguir;
});

// ───────────── Panel de controles: reasignar teclas y botones del mouse ─────────────
function pintarControles() {
  const cuerpo = $('#controles-cuerpo');
  cuerpo.textContent = '';
  for (const [a, [titulo]] of Object.entries(ACCIONES)) {
    const fila = crear('div', { className: 'control' }, crear('span', { textContent: titulo }));
    [0, 1].forEach((n) => {
      const c = controles.teclas[a][n];
      fila.append(crear('button', { textContent: c ? nombreTecla(c) : '—', className: c ? '' : 'vacio', title: 'Clic para cambiar', onclick: (e) => empezarCaptura(e.currentTarget, a, n) }));
    });
    cuerpo.append(fila);
  }
  $('#sens').value = controles.sens; $('#sens-valor').textContent = `${controles.sens.toFixed(1)}×`;
  $('#invertir-y').checked = controles.invertirY;
  if (jugador !== null) pintarMente(jugador);
  pintarAyuda(); pintarTeclasHab();
}
function empezarCaptura(boton, accion, n) {
  capturando = { boton, accion, n };
  boton.textContent = 'Pulsa una tecla o botón…'; boton.classList.add('esperando');
  $('#controles-nota').textContent = 'Esc cancela · Supr deja la casilla vacía.';
}
function terminarCaptura(codigo) {   // undefined cancela, null vacía, texto asigna
  const { accion, n } = capturando;
  capturando = null;
  $('#controles-nota').textContent = '';
  if (codigo !== undefined) {
    if (codigo) for (const otra of Object.keys(ACCIONES)) controles.teclas[otra] = controles.teclas[otra].map((c) => (c === codigo ? null : c));   // una tecla, una sola acción
    const t = controles.teclas[accion]; t[n] = codigo;
    Object.keys(ACCIONES).forEach((k) => { controles.teclas[k] = controles.teclas[k].filter(Boolean); });
    guardarControles();
  }
  pintarControles();
}
addEventListener('keydown', (e) => {
  if (!capturando) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (e.code === 'Escape') terminarCaptura(undefined);
  else if (e.code === 'Delete' || e.code === 'Backspace') terminarCaptura(null);
  else terminarCaptura(e.code);
}, true);
addEventListener('mousedown', (e) => {
  if (!capturando) return;
  e.preventDefault(); e.stopImmediatePropagation();
  tragarClic = true;   // el clic que cierra esta pulsación no debe activar nada
  setTimeout(() => { tragarClic = false; }, 700);   // por si el botón se suelta fuera de la ventana
  terminarCaptura(`Mouse${e.button}`);
}, true);
let tragarClic = false;
addEventListener('mouseup', () => { if (tragarClic) setTimeout(() => { tragarClic = false; }, 0); }, true);
for (const tipo of ['click', 'auxclick', 'contextmenu']) {
  addEventListener(tipo, (e) => { if (tragarClic) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
}
$('#sens').addEventListener('input', () => { controles.sens = +$('#sens').value; $('#sens-valor').textContent = `${controles.sens.toFixed(1)}×`; guardarControles(); });
$('#invertir-y').addEventListener('change', () => { controles.invertirY = $('#invertir-y').checked; guardarControles(); });
$('#controles-restablecer').addEventListener('click', () => { controlesPorDefecto(); guardarControles(); pintarControles(); });
$('#abrir-controles').addEventListener('click', () => { soltarMouse(); alternarPanel('#controles'); });
const enviar = (m) => { if (red.ws?.readyState === 1) red.ws.send(JSON.stringify(m)); };
$('#nueva').addEventListener('click', () => (modo === 'online' ? enviar({ t: 'revancha' }) : sim.nuevaPelea()));
// El botón rota entre mirar, jugar con Brasa y jugar con Zafiro.
$('#jugar').addEventListener('click', (e) => { e.currentTarget.blur(); fijarJugador(jugador === null ? 0 : jugador === 0 ? 1 : null); });

// ───────────── Caos: eventos de arena a mano ─────────────
const paneles = ['#balance', '#config', '#caos', '#controles'];
const alternarPanel = (sel) => paneles.forEach((p) => $(p).classList.toggle('abierto', p === sel && !$(p).classList.contains('abierto')));
Object.entries(EVENTOS).forEach(([clave, titulo]) => {
  $('#caos-botones').append(crear('button', { textContent: titulo, onclick: () => (modo === 'online' ? enviar({ t: 'evento', nombre: clave }) : sim.lanzarEvento(clave, miNombre())) }));
});
$('#abrir-caos').addEventListener('click', () => alternarPanel('#caos'));

// ───────────── Panel de balance: cada número del juego, editable en vivo ─────────────
const TITULOS = {
  general: 'General', ataques: 'Ataques', habilidades: 'Habilidades', gallos: 'Gallos', arena: 'Eventos de arena',
  pico: 'Pico', garras: 'Garras', garras_aire: 'Garras en picada', 0: GALLOS[0].nombre, 1: GALLOS[1].nombre,
};
function pintarBalance() {
  const cuerpo = $('#balance-cuerpo');
  cuerpo.textContent = '';
  const campo = (obj, k, valorArchivo) => {
    const fila = document.createElement('label');
    const entrada = Object.assign(document.createElement('input'), { type: 'number', value: obj[k], step: Math.abs(obj[k]) < 5 && !Number.isInteger(obj[k]) ? 0.05 : 1 });
    fila.append(k.toLowerCase().replaceAll('_', ' '), entrada);
    fila.classList.toggle('cambiado', obj[k] !== valorArchivo);
    entrada.addEventListener('input', () => {
      const v = entrada.valueAsNumber;
      if (!Number.isFinite(v)) return;
      obj[k] = v;
      fila.classList.toggle('cambiado', v !== valorArchivo);
      localStorage.setItem(CLAVE_LOCAL, JSON.stringify(BALANCE));
    });
    return fila;
  };
  const grupo = (titulo, obj, archivo, nivel) => {
    const numeros = Object.keys(obj).filter((k) => typeof obj[k] === 'number' && !NO_AJUSTABLE.has(k));
    const caja = document.createElement(nivel === 0 ? 'details' : 'section');
    const cabecera = document.createElement(nivel === 0 ? 'summary' : 'h4');
    cabecera.textContent = titulo; caja.append(cabecera);
    if (numeros.length) {
      const rejilla = document.createElement('div'); rejilla.className = 'rejilla';
      numeros.forEach((k) => rejilla.append(campo(obj, k, archivo[k]))); caja.append(rejilla);
    }
    Object.keys(obj).filter((k) => typeof obj[k] === 'object')
      .forEach((k) => caja.append(grupo(TITULOS[k] ?? obj[k].nombre ?? k, obj[k], archivo[k], nivel + 1)));
    return caja;
  };
  Object.keys(BALANCE).forEach((k) => cuerpo.append(grupo(TITULOS[k], BALANCE[k], BALANCE_ARCHIVO[k], 0)));
  cuerpo.querySelector('details').open = true;   // lo general (estamina, combos, caos) a la vista
}
$('#abrir-balance').addEventListener('click', () => alternarPanel('#balance'));
$('#balance-restablecer').addEventListener('click', () => {
  fundir(BALANCE, BALANCE_ARCHIVO); localStorage.removeItem(CLAVE_LOCAL); pintarBalance();
});
$('#balance-descargar').addEventListener('click', () => {
  const datos = JSON.stringify(BALANCE, (k, v) => (k === 'nombre' ? undefined : v), 2);
  const enlace = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([datos], { type: 'application/json' })), download: 'balance.json' });
  enlace.click(); URL.revokeObjectURL(enlace.href);
});
pintarBalance();
pintarControles();
$('#abrir-config').addEventListener('click', () => alternarPanel('#config'));

// ───────────── En línea: la pelea corre en el servidor ─────────────
function cerrarRed() {
  const ws = red.ws;
  Object.assign(red, { ws: null, sala: null, puesto: null, anfitrion: false });
  if (ws) { ws.onclose = null; ws.close(); }
}

function conectar(salaId, datos = {}) {
  cerrarRed();
  $('#m-error').textContent = 'Conectando…';
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  red.ws = ws;
  const admin = $('#admin-clave').value.trim();
  ws.onopen = () => enviar({ t: 'entrar', sala: salaId, nombre: miNombre(), ...(admin ? { admin } : {}), ...datos });
  ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } if (red.ws === ws) recibirRed(m); };
  ws.onclose = () => { if (red.ws === ws) volverAlMenu(modo === 'online' ? 'Se perdió la conexión con la sala.' : 'No se pudo conectar con el servidor de salas.'); };
}

function recibirRed(m) {
  if (m.t === 'sala') {
    const primera = modo !== 'online';
    const anterior = red.sala;
    red.sala = m.sala; red.puesto = m.puesto; red.anfitrion = !!m.anfitrion; red.poder = !!m.poder; red.yo = m.yo;
    if (primera) {
      modo = 'online';
      document.body.classList.add('online');
      $('#menu').classList.remove('abierto'); $('#m-error').textContent = '';
      paneles.forEach((p) => $(p).classList.remove('abierto'));
      agentes.forEach((a) => Object.assign(a.info, { pensamiento: '', decision: null, error: null }));
      history.replaceState(null, '', `?sala=${m.sala.id}`);
    }
    if (primera || red.puesto !== jugador) fijarJugador(red.puesto, false);   // te sentaste, te levantaste o te tocó pelear en el campeonato
    document.body.classList.toggle('anfitrion', red.poder);   // dueño o cámara: caos, nueva pelea y salida
    if (!primera && m.sala.estado === 'esperando' && anterior?.estado === 'pelea') { $('#espera').dataset.auto = '1'; cerrarResultado(); }   // entre partidos, la sala vuelve sola
    pintarNombres(); agentes.forEach((a) => pintarMente(a.i));
    pintarSala(primera || m.sala.estado === 'esperando');
  } else if (m.t === 'e') {
    if (modo !== 'online') return;
    sim.fase = m.f; sim.ronda = m.r; sim.tiempo = m.tm; sim.marcador = m.m; sim.peligros = m.p;
    m.g.forEach((s, i) => Object.assign(sim.gallos[i], s));
    for (const ev of m.ev) sim.eventos.push(ev);
    procesarEventos();
    red.tSnap = performance.now();
  } else if (m.t === 'mente') {
    Object.assign(agentes[m.i].info, m.info); pintarMente(m.i);
  } else if (m.t === 'error') volverAlMenu(m.mensaje);
}

// Controles hacia el servidor: el estado continuo cuando cambia y las pulsaciones sueltas una sola vez.
let ultimoMando = '', ultimoEnvio = 0;
function enviarMando(ahora) {
  if (jugador === null || red.ws?.readyState !== 1) return;
  const m = { mx: +mando.mx.toFixed(2), mz: +mando.mz.toFixed(2), b: mando.bloquear ? 1 : 0, c: mando.cargar ? 1 : 0, r: mando.recargar ? 1 : 0 };
  const sueltas = mando.saltar || mando.dash || mando.habilidad || (mando.ataque && mando.ataqueT !== ultimoAtaque);
  const texto = JSON.stringify(m);
  if (!sueltas && texto === ultimoMando && ahora - ultimoEnvio < 300) return;
  if (mando.saltar) m.s = 1;
  if (mando.dash) m.d = 1;
  if (mando.habilidad) m.h = mando.habilidad;
  if (mando.ataque && mando.ataqueT !== ultimoAtaque) { m.a = mando.ataque; ultimoAtaque = mando.ataqueT; }
  enviar({ t: 'mando', m });
  ultimoMando = texto; ultimoEnvio = ahora;
  mando.saltar = false; mando.dash = false; mando.habilidad = null;
}
let ultimoAtaque = 0;

function pintarSala(abrir) {
  const s = red.sala, espera = $('#espera');
  if (!s) return;
  const faltan = s.estado === 'esperando';
  $('#espera-titulo').textContent = `Sala: ${s.nombre}`;
  const porIniciar = faltan && s.listos;   // están todos: falta que alguien dé la salida
  const t = s.torneo, boton = (texto, mensaje, extra = {}) => crear('button', { textContent: texto, onclick: () => enviar(mensaje), ...extra });
  $('#espera-iniciar').hidden = !(porIniciar && red.poder);
  $('#espera-texto').textContent = porIniciar
    ? (red.poder ? 'Están los dos gallos. Inicia la pelea cuando quieras.' : 'Están los dos gallos. Falta que den la salida.')
    : faltan ? (t && t.campeon !== undefined ? 'El campeonato terminó.' : s.admin ? 'Pónganse de acuerdo: quién pelea y quién lleva la cámara. La salida la da el dueño o la cámara.' : 'La pelea empieza en cuanto estén los dos gallos.')
    : `Pelea en curso · ${s.espectadores} mirando${red.puesto !== null ? ` · juegas con ${GALLOS[red.puesto].nombre}` : ''}.`;

  // Puestos: quién pelea con cada gallo.
  const puestos = $('#espera-puestos'); puestos.textContent = '';
  const chico = (texto, mensaje) => boton(texto, mensaje, { className: 'btn' });
  s.puestos.forEach((p, i) => {
    const libre = p.tipo !== 'ia' && !p.conectado;
    const sentado = s.miembros.find((q) => q.puesto === i);
    const estado = p.tipo === 'ia' ? ['ok', 'IA'] : p.conectado ? ['ok', p.nombre] : ['falta', p.abierto ? 'Libre' : 'Esperando al invitado…'];
    const botones = crear('div', { className: 'botones' });
    if (!t) {
      if (libre && p.abierto && red.puesto === null) botones.append(boton('Pelear aquí', { t: 'sentar', puesto: i }, { className: 'btn oro' }));
      if (red.puesto === i) botones.append(chico('Levantarme', { t: 'levantar' }));
      if (red.anfitrion && p.conectado) botones.append(chico('Dejar libre', { t: 'puesto', i, tipo: 'abierto' }));
    }
    const carta = crear('div', { className: `tarjeta-gallo ${tono(i)}` },
      crear('span', { className: `etq${sentado?.dueno ? ' dueno' : ''}`, textContent: sentado?.dueno ? '♛ Propietario' : `Puesto ${i + 1}` }),
      retrato(i), crear('b', { className: estado[0], textContent: estado[1] }), crear('small', { textContent: `(${GALLOS[i].nombre})` }), botones);
    puestos.append(carta);
    if (i === 0) puestos.append(crear('div', { className: 'vs', textContent: 'VS' }));
  });
  { // Cámara y espectadores, como dos tarjetas más
    const cam = s.miembros.find((p) => p.camara), yo = s.miembros.find((p) => p.id === red.yo), botones = crear('div', { className: 'botones' });
    if (yo?.camara) botones.append(chico('Soltar', { t: 'camara', tomar: false }));
    else if (!cam && yo && yo.puesto === null) botones.append(boton('Llevarla', { t: 'camara', tomar: true }, { className: 'btn oro' }));
    puestos.append(
      crear('div', { className: 'tarjeta-rol' }, crear('span', { className: 'icono', textContent: '◉' }), crear('b', { textContent: 'Cámara' }), crear('small', { textContent: cam ? cam.nombre : '(Ninguna)' }), botones),
      crear('div', { className: 'tarjeta-rol' }, crear('span', { className: 'icono', textContent: '☗' }), crear('b', { textContent: 'Espectadores' }), crear('small', { textContent: `(${s.espectadores})` })),
    );
  }

  // Gente: el dueño, quien lleva la cámara y los demás.
  const gente = $('#espera-gente'); gente.textContent = '';
  const hayCamara = s.miembros.some((p) => p.camara);
  for (const p of s.miembros) {
    const fila = crear('div', { className: `persona${p.id === red.yo ? ' yo' : ''}` }, crear('b', { textContent: p.id === red.yo ? `${p.nombre} (tú)` : p.nombre }));
    if (p.dueno) fila.append(crear('span', { className: 'rol dueno', textContent: 'Dueño' }));
    if (p.camara) fila.append(crear('span', { className: 'rol camara', textContent: 'Cámara' }));
    if (p.puesto !== null) fila.append(crear('span', { className: `rol ${p.puesto ? 'azul' : 'rojo'}`, textContent: GALLOS[p.puesto].nombre }));
    else if (p.mira && !p.camara) fila.append(crear('span', { className: 'rol', textContent: 'Solo mira' }));
    if (p.id === red.yo) {
      if (p.camara) fila.append(boton('Soltar la cámara', { t: 'camara', tomar: false }));
      else if (!hayCamara && p.puesto === null) fila.append(boton('Llevar la cámara', { t: 'camara', tomar: true }));
      if (!t && !p.camara && p.puesto === null) fila.append(boton(p.mira ? 'Quiero jugar' : 'Solo miro', { t: 'participa', si: !!p.mira }));
    } else if (red.anfitrion && p.puesto === null && !p.camara) fila.append(boton('Darle la cámara', { t: 'camara', a: p.id }));
    gente.append(fila);
  }

  // Campeonato: eliminación directa entre los presentes (menos la cámara y quien solo mira).
  const caja = $('#espera-torneo'); caja.textContent = '';
  if (!t) {
    const n = s.miembros.filter((p) => !p.camara && !p.mira).length;
    caja.append(crear('p', { textContent: n >= 3
      ? `Hay ${n} para jugar: se sortea una llave de eliminación directa y cada partido sienta solo a sus dos gallos.`
      : `Hacen falta 3 jugadores (hay ${n}), sin contar a quien lleva la cámara ni a quien solo mira.` }));
    if (red.poder) caja.append(boton(`Armar campeonato (${n})`, { t: 'torneo', accion: 'crear' }, { disabled: n < 3 }));
  } else {
    const nombre = (i) => (i === undefined ? '…' : i === null ? '—' : t.jugadores[i].nombre + (t.jugadores[i].fuera ? ' (se fue)' : ''));
    if (t.campeon !== undefined) {
      caja.append(crear('div', { className: 'campeon', textContent: t.campeon === null ? 'Sin campeón' : `♛ Campeón: ${t.jugadores[t.campeon].nombre} ♛` }));
      // Podio: campeón, finalista y los que cayeron en semifinales.
      const final = t.rondas.at(-1)[0], otros = [final.a === t.campeon ? final.b : final.a];
      for (const p of t.rondas.at(-2) ?? []) otros.push(p.g === p.a ? p.b : p.a);
      const podio = crear('div', { className: 'podio' });
      [t.campeon, ...otros].filter((i) => i !== null && i !== undefined).forEach((i, k) => podio.append(crear('div', {}, crear('i', { textContent: `${k + 1}°` }), t.jugadores[i].nombre)));
      if (t.campeon !== null) caja.append(podio);
    }
    const llave = crear('div', { className: 'llave' }), total = t.rondas.length;
    t.rondas.forEach((ronda, r) => {
      const col = crear('div', { className: 'ronda' }, crear('h5', { textContent: r === total - 1 ? 'Final' : r === total - 2 ? 'Semifinal' : `Ronda ${r + 1}` }));
      ronda.forEach((p, k) => {
        const lado = (i) => crear('div', { textContent: nombre(i), className: p.g === undefined || i === undefined || i === null ? '' : p.g === i ? 'gano' : 'perdio' });
        col.append(crear('div', { className: `partido${t.actual && t.actual.r === r && t.actual.k === k ? ' actual' : ''}` }, lado(p.a), lado(p.b)));
      });
      llave.append(col);
    });
    caja.append(llave);
    if (red.poder) caja.append(boton(t.campeon !== undefined ? 'Cerrar campeonato' : 'Cancelar campeonato', { t: 'torneo', accion: 'cancelar' }));
  }
  const enlaces = $('#espera-enlaces'); enlaces.textContent = '';
  const fila = (titulo, url) => {
    const entrada = crear('input', { value: url, readOnly: true, onfocus: (e) => e.target.select() });
    const boton = crear('button', { textContent: 'Copiar', onclick: async () => {
      try { await navigator.clipboard.writeText(url); boton.textContent = '¡Copiado!'; } catch { entrada.select(); boton.textContent = 'Ctrl+C'; }
      setTimeout(() => { boton.textContent = 'Copiar'; }, 1500);
    } });
    enlaces.append(crear('div', { className: 'titulo-sec', textContent: titulo }), crear('div', { className: 'enlace' }, entrada, boton));
  };
  if (red.anfitrion) red.enlaces.forEach((e) => fila(`Invitación para jugar con ${GALLOS[e.puesto].nombre}`, e.url));
  fila('Enlace para mirar la pelea', `${location.origin}/?sala=${s.id}`);
  if (abrir && faltan) espera.classList.add('abierto');
  else if (!faltan && espera.dataset.auto === '1') espera.classList.remove('abierto');   // ya llegaron todos: a pelear
  espera.dataset.auto = faltan ? '1' : '0';
}
$('#abrir-sala').addEventListener('click', () => { pintarSala(false); $('#espera').classList.toggle('abierto'); $('#espera').dataset.auto = '0'; });
$('#espera-cerrar').addEventListener('click', () => $('#espera').classList.remove('abierto'));
$('#espera-iniciar').addEventListener('click', () => enviar({ t: 'iniciar' }));

// ───────────── Menús: título → nombre → menú principal → (elegir gallo) → pelea rápida / salas / campeonato ─────────────
const menu = { gallo: 0, invitacion: null, tipo: 'normal', pantalla: 'titulo', trasNombre: 'principal', trasGallo: 'local', soloTorneos: false };   // trasGallo: a dónde se va al confirmar el gallo
const PANTALLAS = ['titulo', 'nombre', 'gallo', 'principal', 'salas', 'crear', 'torneo', 'opciones', 'cerebros'];
const retrato = (i) => Object.assign(new Image(), { src: `arte/${i ? 'zafiro' : 'brasa'}.png`, alt: '', className: 'retrato-img', draggable: false });
const tono = (i) => (i ? 'tono-azul' : 'tono-rojo');
document.querySelectorAll('[data-retrato]').forEach((el) => { const i = +el.dataset.retrato; el.classList.add(tono(i)); el.append(retrato(i)); });

function ir(p) {
  PANTALLAS.forEach((n) => $(`#p-${n}`).classList.toggle('activa', n === p));
  menu.pantalla = p;
  $('#menu').classList.toggle('sobre-arena', p === 'principal');   // en el menú principal se ve la arena detrás
  $('#m-error').textContent = '';
  if (p === 'titulo') $('#p-titulo').focus();
  if (p === 'nombre') { pintarInvitacion(); setTimeout(() => $('#nombre').select(), 0); }
  if (p === 'gallo') pintarGallos();
  if (p === 'principal') pintarPerfil();
  if (p === 'salas') listarSalas();
  if (p === 'crear') pintarCrear();
  if (p === 'cerebros') { $('#c-nota').textContent = ''; pintarCerebros(); }
}

function volverAlMenu(mensaje = '') {
  cerrarRed();
  modo = 'local';
  document.body.classList.remove('online', 'anfitrion');
  ['#espera', '#salir', '#resultado', '#chuleta'].forEach((v) => $(v).classList.remove('abierto'));
  paneles.forEach((p) => $(p).classList.remove('abierto'));
  if (location.search) history.replaceState(null, '', location.pathname);
  menu.invitacion = null;
  fijarJugador(null);               // de fondo, la IA pelea sola
  $('#menu').classList.add('abierto');
  ir('principal');
  $('#m-error').textContent = mensaje;
}

function pintarInvitacion() {
  const inv = menu.invitacion;
  $('#invitacion').hidden = !inv;
  if (inv) $('#invitacion').textContent = inv.token ? 'Te invitaron a pelear: tu gallo ya está asignado.' : 'Vas a entrar a una sala.';
}
function pintarGallos() {
  document.querySelectorAll('.carta').forEach((c) => c.classList.toggle('activo', (c.dataset.gallo === '' ? null : +c.dataset.gallo) === menu.gallo));
  $('#g-volver').hidden = !!menu.invitacion;
  $('#g-confirmar').textContent = menu.invitacion ? 'Entrar a la sala' : menu.trasGallo !== 'local' ? 'Continuar ►' : menu.gallo === null ? 'Ver la pelea' : '⚔ Iniciar pelea';
}
function pintarPerfil() {
  $('#perfil-nombre').textContent = miNombre();
  const hueco = $('[data-retrato-perfil]');
  hueco.textContent = ''; hueco.className = tono(menu.gallo ?? 0); hueco.append(retrato(menu.gallo ?? 0));
}

// Título: cualquier tecla o clic. Quien ya tiene nombre guardado va directo al menú.
function pasarTitulo() {
  if (menu.pantalla !== 'titulo' || !enMenu()) return;
  if (menu.invitacion || !localStorage.getItem('coliseo.nombre')) { menu.trasNombre = menu.invitacion ? 'gallo' : 'principal'; ir('nombre'); } else ir('principal');
}
$('#p-titulo').addEventListener('click', pasarTitulo);
addEventListener('keydown', (e) => { if (menu.pantalla === 'titulo' && enMenu() && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); pasarTitulo(); } });

// Nombre
$('#nombre').value = localStorage.getItem('coliseo.nombre') ?? '';
function confirmarNombre() {
  localStorage.setItem('coliseo.nombre', miNombre());
  const inv = menu.invitacion;
  if (inv?.token) { red.enlaces = []; conectar(inv.sala, { token: inv.token }); return; }
  ir(menu.trasNombre);
}
$('#n-continuar').addEventListener('click', confirmarNombre);
$('#nombre').addEventListener('keydown', (e) => { if (e.key === 'Enter') confirmarNombre(); });

// Gallo
{ const g = localStorage.getItem('coliseo.gallo'); if (g !== null) menu.gallo = g === '' ? null : +g === 1 ? 1 : 0; }
document.querySelectorAll('.carta').forEach((c) => {
  c.addEventListener('click', () => { menu.gallo = c.dataset.gallo === '' ? null : +c.dataset.gallo; pintarGallos(); });
});
$('#g-confirmar').addEventListener('click', () => {
  localStorage.setItem('coliseo.gallo', menu.gallo ?? '');
  const inv = menu.invitacion;
  if (!inv) {
    if (menu.trasGallo === 'local') { $('#menu').classList.remove('abierto'); $('#m-error').textContent = ''; fijarJugador(menu.gallo); } else ir(menu.trasGallo);
    return;
  }
  let guardada = null; try { guardada = JSON.parse(sessionStorage.getItem('coliseo.sala')); } catch { /* nada guardado */ }
  if (guardada?.id === inv.sala) { red.enlaces = guardada.enlaces ?? []; conectar(inv.sala, guardada.mia); return; }   // es tu propia sala
  red.enlaces = []; conectar(inv.sala, menu.gallo === null ? {} : { puesto: menu.gallo });
});

// Menú principal y opciones
// El gallo se elige al entrar a jugar, no al llegar: pelea rápida, salas y campeonato pasan primero por esa pantalla.
const elegirGallo = (destino) => { menu.trasGallo = destino; ir('gallo'); };
$('#m-local').addEventListener('click', () => elegirGallo('local'));
$('#m-salas').addEventListener('click', () => { menu.soloTorneos = false; elegirGallo('salas'); });
$('#m-torneo').addEventListener('click', () => elegirGallo('torneo'));
$('#m-opciones').addEventListener('click', () => ir('opciones'));
$('#perfil').addEventListener('click', () => ir('opciones'));
$('#admin-entrar').addEventListener('click', () => { menu.soloTorneos = false; ir('salas'); });
$('#m-controles').addEventListener('click', () => $('#controles').classList.add('abierto'));
$('#controles-cerrar').addEventListener('click', () => { if (capturando) terminarCaptura(undefined); $('#controles').classList.remove('abierto'); });
$('#o-nombre').addEventListener('click', () => { menu.trasNombre = 'principal'; ir('nombre'); });
$('#o-chuleta').addEventListener('click', abrirChuleta);

// ───────────── Cerebros: modelo y clave propios por gallo (solo pelea local) ─────────────
// El proveedor y el modelo se recuerdan en este navegador. La clave NO: vive en esta variable hasta que se cierra la pestaña.
const CLAVE_CEREBROS = 'coliseo.cerebros', PROVEEDORES = ['servidor', 'anthropic', 'openai', 'gemini', 'grok', 'deepseek'];
const SUGERIDO = { anthropic: 'claude-opus-5-5', openai: 'el nombre del modelo en la API de OpenAI', gemini: 'el nombre del modelo en la API de Gemini', grok: 'el nombre del modelo en la API de xAI', deepseek: 'el nombre del modelo en la API de DeepSeek' };
const cerebros = [0, 1].map(() => ({ proveedor: 'servidor', modelo: '', clave: '' }));
try {
  JSON.parse(localStorage.getItem(CLAVE_CEREBROS)).forEach((c, i) => {
    if (cerebros[i] && PROVEEDORES.includes(c?.proveedor)) Object.assign(cerebros[i], { proveedor: c.proveedor, modelo: String(c.modelo ?? '').slice(0, 80) });
  });
} catch { /* nada guardado */ }
function pintarCerebros() {
  cerebros.forEach((c, i) => {
    $(`#c${i}-prov`).value = c.proveedor; $(`#c${i}-modelo`).value = c.modelo; $(`#c${i}-clave`).value = c.clave;
    $(`#c${i}-modelo`).placeholder = SUGERIDO[c.proveedor] ?? '';
    document.querySelector(`.cerebro[data-i="${i}"]`).classList.toggle('propio', c.proveedor !== 'servidor');
  });
}
[0, 1].forEach((i) => $(`#c${i}-prov`).addEventListener('change', (e) => {
  cerebros.forEach((x, k) => { x.modelo = $(`#c${k}-modelo`).value.trim(); x.clave = $(`#c${k}-clave`).value.trim(); });   // no perder lo ya escrito en el otro gallo
  const c = cerebros[i]; c.proveedor = e.target.value; c.clave = '';      // la clave de un proveedor no sirve para el otro
  c.modelo = c.proveedor === 'anthropic' ? SUGERIDO.anthropic : '';
  pintarCerebros();
}));
$('#c-aplicar').addEventListener('click', () => {
  const nota = $('#c-nota'), nuevos = cerebros.map((c, i) => ({ proveedor: c.proveedor, modelo: $(`#c${i}-modelo`).value.trim(), clave: $(`#c${i}-clave`).value.trim() }));
  const falta = nuevos.findIndex((c) => c.proveedor !== 'servidor' && (!c.modelo || !c.clave));
  if (falta >= 0) { nota.textContent = `A ${GALLOS[falta].nombre} le falta el modelo o la clave.`; return; }
  nuevos.forEach((c, i) => {
    Object.assign(cerebros[i], c);
    agentes[i].configurar(c.proveedor === 'servidor' ? null : { proveedor: c.proveedor, clave: c.clave, modelo: c.modelo });
  });
  try { localStorage.setItem(CLAVE_CEREBROS, JSON.stringify(cerebros.map(({ proveedor, modelo }) => ({ proveedor, modelo })))); } catch { /* sin almacenamiento */ }
  nota.textContent = `Listo. ${nuevos.map((c, i) => `${GALLOS[i].nombre}: ${c.proveedor === 'servidor' ? 'por defecto' : c.modelo}`).join(' · ')}. Se usa en la pelea local.`;
});
document.querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', () => ir(b.dataset.ir)));

// Campeonato
$('#t-crear').addEventListener('click', () => { menu.tipo = 'torneo'; ir('crear'); });
$('#t-ver').addEventListener('click', () => { menu.soloTorneos = true; ir('salas'); });
$('#t-unirse').addEventListener('click', () => { menu.soloTorneos = false; ir('salas'); pedirEnlace(); });

// Crear sala
function pintarCrear() {
  const torneo = menu.tipo === 'torneo', g = menu.gallo;
  if (!$('#sala-nombre').value.trim()) $('#sala-nombre').value = `Gallera de ${miNombre()}`.slice(0, 28);
  $('#tipo-normal').classList.toggle('activo', !torneo); $('#tipo-torneo').classList.toggle('activo', torneo);
  $('#campo-rival').hidden = torneo || g === null;
  $('#campo-p0').hidden = $('#campo-p1').hidden = torneo || g !== null;
  $('#crear-nota').textContent = torneo
    ? 'Todos entran a la sala y ahí se sortea la llave. Hacen falta 3 jugadores; uno puede llevar la cámara.'
    : g === null ? 'Tú diriges: decides quién ocupa cada gallo.' : `Tú peleas con ${GALLOS[g].nombre}.`;
  $('#sala-espectadores').disabled = torneo; if (torneo) $('#sala-espectadores').checked = true;
}
$('#tipo-normal').addEventListener('click', () => { menu.tipo = 'normal'; pintarCrear(); });
$('#tipo-torneo').addEventListener('click', () => { menu.tipo = 'torneo'; pintarCrear(); });
$('#m-crear').addEventListener('click', () => { menu.tipo = 'normal'; ir('crear'); });
$('#m-crear-ok').addEventListener('click', async () => {
  const g = menu.gallo, torneo = menu.tipo === 'torneo';
  const puestos = torneo ? ['abierto', 'abierto'] : g === null ? [$('#m-p0').value, $('#m-p1').value] : [0, 1].map((i) => (i === g ? 'anfitrion' : $('#m-rival').value));
  $('#m-error').textContent = 'Creando la sala…';
  try {
    const cuerpo = { nombre: $('#sala-nombre').value.trim() || `Gallera de ${miNombre()}`, puestos, torneo, espectadores: $('#sala-espectadores').checked, caos: $('#sala-caos').checked };
    const r = await fetch('/api/salas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
    red.enlaces = d.puestos.map((p, i) => (puestos[i] === 'enlace' ? { puesto: i, url: `${location.origin}/?sala=${d.id}&t=${p.token}` } : null)).filter(Boolean);
    const mia = { clave: d.clave, token: torneo || g === null ? undefined : d.puestos[g].token };
    sessionStorage.setItem('coliseo.sala', JSON.stringify({ id: d.id, mia, enlaces: red.enlaces }));   // para no perder la sala al recargar la página
    conectar(d.id, mia);
  } catch (e) {
    $('#m-error').textContent = e instanceof TypeError ? 'El servidor de salas no responde. ¿Está levantado con Docker?' : String(e.message);
  }
});

// Salas en línea
let salasVistas = [];
function pintarSalas() {
  const caja = $('#salas'), filtro = $('#buscar-sala').value.trim().toLowerCase();
  caja.textContent = '';
  const lista = salasVistas.filter((s) => (!menu.soloTorneos || s.modo === 'torneo') && (!filtro || s.nombre.toLowerCase().includes(filtro)));
  if (!lista.length) {
    caja.append(crear('div', { className: 'vacio', textContent: salasVistas.length ? 'Ninguna sala coincide.' : menu.soloTorneos ? 'No hay campeonatos en curso.' : 'No hay salas abiertas. Crea una y comparte el enlace.' }));
    return;
  }
  const tabla = crear('table', { className: 'tabla' }), cuerpo = crear('tbody');
  tabla.append(crear('thead', {}, crear('tr', {}, ...['Nombre de la sala', 'Jugadores', 'Estado', 'Acciones'].map((t) => crear('th', { textContent: t })))), cuerpo);
  for (const s of lista) {
    const torneo = s.modo === 'torneo';
    const quienes = torneo ? `${s.gente} en la sala` : s.puestos.map((p, i) => `${GALLOS[i].nombre}: ${p.tipo === 'ia' ? 'IA' : p.conectado ? p.nombre : 'libre'}`).join(' · ');
    const libres = s.puestos.some((p) => p.libre);
    const estado = s.estado === 'pelea' ? ['pelea', 'En pelea'] : torneo ? ['abierta', 'Campeonato'] : libres ? ['abierta', 'Abierta'] : ['mirar', 'Mirar'];
    const acc = crear('td', { className: 'acc' });
    const entrar = (texto, datos, clase = 'btn') => acc.append(crear('button', { className: clase, textContent: texto, onclick: () => { red.enlaces = []; conectar(s.id, datos); } }));
    if (torneo) entrar('► Entrar', {}, 'btn oro');
    else s.puestos.forEach((p, i) => { if (p.libre) entrar(`► ${GALLOS[i].nombre}`, { puesto: i }, 'btn oro'); });
    if (!torneo && s.admiteEspectadores) entrar('◉ Mirar', {});
    cuerpo.append(crear('tr', {},
      crear('td', {}, s.nombre, crear('small', { textContent: quienes })),
      crear('td', { textContent: torneo ? `${s.gente}` : `${s.puestos.filter((p) => p.tipo === 'ia' || p.conectado).length}/2` }),
      crear('td', {}, crear('span', { className: `pastilla ${estado[0]}`, textContent: estado[1] })), acc));
  }
  caja.append(tabla);
}
async function listarSalas() {
  try { salasVistas = await (await fetch('/api/salas')).json(); pintarSalas(); }
  catch { $('#salas').textContent = ''; $('#salas').append(crear('div', { className: 'vacio', textContent: 'El servidor de salas no responde.' })); }
}
$('#m-refrescar').addEventListener('click', listarSalas);
setInterval(() => { if (enMenu() && menu.pantalla === 'salas' && !document.hidden) listarSalas(); }, 4000);
// El buscador también acepta un enlace de invitación pegado: Enter entra.
function pedirEnlace() { const b = $('#buscar-sala'); b.value = ''; b.placeholder = 'Pega aquí el enlace y pulsa Enter'; b.focus(); pintarSalas(); }
$('#m-unirse').addEventListener('click', pedirEnlace);
$('#buscar-sala').addEventListener('input', pintarSalas);
$('#buscar-sala').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const v = e.target.value.trim(), m = /[?&]sala=([a-z0-9]{4,12})/i.exec(v) ?? /^([a-f0-9]{6})$/i.exec(v);
  if (!m) { $('#m-error').textContent = 'Eso no parece un enlace de sala.'; return; }
  const t = /[?&]t=([a-f0-9]{8,64})/i.exec(v);
  e.target.value = ''; red.enlaces = [];
  conectar(m[1].toLowerCase(), t ? { token: t[1] } : menu.gallo === null ? {} : { puesto: menu.gallo });
});

// ───────────── Menú de Esc ─────────────
function pedirSalir() {
  if (enMenu()) return;
  soltarMouse();
  const online = modo === 'online';
  $('#salir-no').textContent = jugador !== null ? '► Seguir pelea' : '► Seguir mirando';
  $('#salir-texto').textContent = !online ? (jugador !== null ? 'Si vuelves al inicio, esta pelea se pierde.' : '')
    : red.anfitrion ? 'Si sales, la sala sigue abierta un minuto por si quieres volver.'
    : red.puesto !== null ? 'Si sales, tu gallo se queda sin jugador.' : '';
  $('#espera').classList.remove('abierto');
  $('#salir').classList.add('abierto');
  $('#salir-no').focus();
}
const cerrarSalir = () => $('#salir').classList.remove('abierto');
$('#abrir-menu').addEventListener('click', pedirSalir);
$('#espera-salir').addEventListener('click', pedirSalir);
$('#salir-no').addEventListener('click', cerrarSalir);
$('#salir-si').addEventListener('click', () => { cerrarSalir(); volverAlMenu(''); });
$('#salir-controles').addEventListener('click', () => { cerrarSalir(); $('#controles').classList.add('abierto'); });
$('#salir-chuleta').addEventListener('click', () => { cerrarSalir(); abrirChuleta(); });
$('#salir-reiniciar').addEventListener('click', () => { cerrarSalir(); $('#nueva').click(); });
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if ($('#chuleta').classList.contains('abierto')) $('#chuleta').classList.remove('abierto');
  else if ($('#controles').classList.contains('abierto')) $('#controles').classList.remove('abierto');
  else if ($('#salir').classList.contains('abierto')) cerrarSalir();
  else pedirSalir();
});

// ───────────── Chuleta de controles y combos ─────────────
function abrirChuleta() {
  const teclas = (a) => controles.teclas[a].map((c) => crear('kbd', { textContent: nombreTecla(c) }));
  const izq = $('#chuleta-controles'), der = $('#chuleta-combos');
  izq.textContent = ''; der.textContent = '';
  izq.append(crear('h3', { textContent: 'Controles básicos' }));
  for (const [a, [titulo]] of Object.entries(ACCIONES)) izq.append(crear('div', { className: 'linea' }, ...teclas(a), crear('span', { textContent: titulo })));
  der.append(crear('h3', { textContent: 'Combos (los dos gallos)' }));
  for (const [s, r] of Object.entries(COMBOS)) {
    der.append(crear('div', { className: 'linea' }, ...[...s].map((c) => crear('kbd', { textContent: teclaDe(c === 'L' ? 'pico' : 'garras') })), '→', crear('span', { textContent: NOMBRE_ATAQUE[r] })));
  }
  der.append(crear('h3', { textContent: 'Habilidades', style: 'margin-top:14px' }));
  GALLOS.forEach((g, i) => {
    for (const k of ['basica', 'definitiva', 'trance']) {
      der.append(crear('div', { className: 'linea' }, crear('kbd', { textContent: teclaDe(k) }), crear('span', { textContent: `${g.nombre}: ${HABILIDADES[sim.gallos[i].kit[k]].nombre}` })));
    }
  });
  $('#chuleta').classList.add('abierto');
}
$('#chuleta-cerrar').addEventListener('click', () => $('#chuleta').classList.remove('abierto'));

// ───────────── Resultado de pelea ─────────────
let resultadoT = 0;
function mostrarResultado(ganador) {
  clearTimeout(resultadoT);
  resultadoT = setTimeout(() => {
    if (enMenu() || sim.fase !== 'fin') return;
    soltarMouse();
    const panel = $('#resultado .panel'), hueco = $('#resultado-retrato');
    panel.classList.remove('tono-rojo', 'tono-azul'); panel.classList.add(tono(ganador));
    hueco.textContent = ''; hueco.append(retrato(ganador));
    $('#resultado-titulo').textContent = jugador === null ? `¡Gana ${GALLOS[ganador].nombre}!` : jugador === ganador ? '¡Victoria!' : 'Derrota';
    $('#resultado-texto').textContent = `${$(`#quien${ganador}`).textContent} se lleva la pelea con ${GALLOS[ganador].nombre}.`;
    $('#resultado-revancha').hidden = !!red.sala?.torneo;
    $('#resultado').classList.add('abierto');
  }, 2200);
}
const cerrarResultado = () => { clearTimeout(resultadoT); $('#resultado').classList.remove('abierto'); };
$('#resultado-revancha').addEventListener('click', () => { cerrarResultado(); $('#nueva').click(); });
$('#resultado-sala').addEventListener('click', () => { cerrarResultado(); pintarSala(false); $('#espera').classList.add('abierto'); $('#espera').dataset.auto = '0'; });
$('#resultado-inicio').addEventListener('click', () => { cerrarResultado(); volverAlMenu(''); });

{ // Enlace de invitación: ?sala=ID (mirar o puesto libre) y, si trae &t=, un puesto reservado.
  const q = new URLSearchParams(location.search), sala = q.get('sala');
  if (sala && /^[a-z0-9]{4,12}$/i.test(sala)) { menu.invitacion = { sala, token: q.get('t') }; menu.trasNombre = 'gallo'; }
}
pintarNombres();
ir(menu.invitacion ? 'nombre' : 'titulo');

// ───────────── Bucle principal ─────────────
let previo = performance.now(), acum = 0;
function cuadro(ahora) {
  const dtReal = Math.min(0.1, (ahora - previo) / 1000);
  previo = ahora;
  leerMando(ahora);
  let alfa = 1;
  if (modo === 'local') {   // simulación a paso fijo, dibujo interpolado
    camaraLenta = Math.max(0, camaraLenta - dtReal);
    golpeSeco = Math.max(0, golpeSeco - dtReal);
    if (golpeSeco <= 0) acum += dtReal * (camaraLenta > 0 ? 0.3 : 1);
    let n = 0;
    sim.revanchaSola = jugador === null;   // con alguien jugando, el resultado espera a que elija
    while (acum >= CFG.DT && n < 4) { sim.paso(); procesarEventos(); acum -= CFG.DT; n++; }
    if (n === 4) acum = 0;
    agentes.forEach((a) => a.tic(ahora));
    alfa = acum / CFG.DT;
  } else {                  // el servidor manda: se interpola entre el estado anterior y el último recibido
    enviarMando(ahora);
    alfa = Math.min(1, (ahora - red.tSnap) / (1000 * CFG.DT));
    golpeSeco = camaraLenta = 0;
  }
  escena.cuadro(sim, alfa, dtReal);
  pintarMarcador();
  if (anuncioT > 0 && (anuncioT -= dtReal) <= 0) $('#anuncio').classList.remove('visible');
  requestAnimationFrame(cuadro);
}
agentes.forEach((a) => pintarMente(a.i));
requestAnimationFrame(cuadro);

// Depuración desde la consola: __pelea.avanzar(30) adelanta un segundo de pelea cuadro a cuadro.
function avanzar(pasos) {
  for (let i = 0; i < pasos; i++) { sim.paso(); procesarEventos(); escena.cuadro(sim, 1, CFG.DT); }
  pintarMarcador();
}
window.__pelea = { sim, agentes, escena, red, mostrarCorte, avanzar, BALANCE, mando, fijarJugador, procesarEventos, pintarMarcador, volverAlMenu, conectar, modo: () => modo };   // para inspeccionar desde la consola
