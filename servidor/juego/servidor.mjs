// Servidor del juego: sirve la web, lleva las salas y corre cada pelea a 30 Hz con la
// MISMA simulación que usa el navegador (web/js/sim.js). Los clientes solo mandan sus
// controles y reciben el estado. La clave de la API no vive aquí: las decisiones de la
// IA se piden al servicio interno `ia`.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Simulacion, CFG, ATAQUES, HABILIDADES, PERFILES, ARENA, EVENTOS } from '../../web/js/sim.js';
import { observar, validarDecision, describirEvento } from '../../web/js/protocolo.js';
import { instinto } from '../../web/js/instinto.js';

const PUERTO = +(process.env.PORT || 8787);
const IA_URL = process.env.IA_URL || 'http://ia:8787';
// Clave del admin global (opcional, en .env): con ella se entra como admin a cualquier sala. Muy corta = desactivada.
const ADMIN_CLAVE = (process.env.ADMIN_CLAVE || '').length >= 8 ? process.env.ADMIN_CLAVE : '';
const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web');
const MAX_SALAS = 12, MAX_POR_SALA = 60, VACIA_MS = 60_000;

// ───────────── Defensas: de dónde viene la petición y cuánto puede pedir cada quien ─────────────
const positivo = (v, def) => { const n = +v; return Number.isFinite(n) && n > 0 ? n : def; };
// Nombres con los que se puede llegar al juego. Cualquier otro (p. ej. un dominio ajeno que apunte a esta máquina) se rechaza.
const HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', ...(process.env.HOSTS_PERMITIDOS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)]);
// Detrás de un túnel o proxy propio (PROXY_CONFIABLE=1) la IP real viene en X-Forwarded-For; si no, es la del socket.
const PROXY = process.env.PROXY_CONFIABLE === '1';
const MAX_WS = 800, MAX_WS_IP = positivo(process.env.MAX_CONEXIONES_IP, 80), MAX_SALAS_IP = positivo(process.env.MAX_SALAS_IP, 6);
const ipDe = (req) => {
  if (PROXY) { const x = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim(); if (x) return x.slice(0, 64); }
  return req.socket.remoteAddress || '?';
};
const hostDe = (v) => { try { return new URL(`http://${v}`).hostname.toLowerCase(); } catch { return ''; } };
// Solo se atiende si se llegó por un nombre permitido y, cuando el navegador dice desde qué sitio se hace la
// petición (Origin), ese sitio es este mismo. Así otra página abierta en el navegador no puede usar el juego.
function origenValido(req) {
  const host = String(req.headers.host || '').toLowerCase();
  if (!HOSTS.has(hostDe(host))) return false;
  const o = req.headers.origin;
  if (o === undefined) return true;                       // clientes que no son un navegador (bots con clave)
  try { return new URL(o).host.toLowerCase() === host; } catch { return false; }
}
// Contadores por ventana de tiempo: `permitido` suma un uso y dice si aún cabe; `cuenta` solo mira.
const cubos = new Map();
function permitido(clave, max, ventana) {
  const ahora = Date.now(); let c = cubos.get(clave);
  if (!c || ahora - c.t > c.v) { if (cubos.size > 50_000) cubos.clear(); c = { t: ahora, n: 0, v: ventana }; cubos.set(clave, c); }
  return ++c.n <= max;
}
const cuenta = (clave) => { const c = cubos.get(clave); return c && Date.now() - c.t <= c.v ? c.n : 0; };
setInterval(() => { const a = Date.now(); for (const [k, c] of cubos) if (a - c.t > c.v) cubos.delete(k); }, 60_000).unref();
const wsPorIp = new Map();
const ESTILOS = ['agresivo', 'tactico'];
const TIPOS_PUESTO = new Set(['anfitrion', 'enlace', 'abierto']);   // en línea solo pelean personas: no hay puestos de IA

// ───────────── Balance: código + web/balance.json ─────────────
const NO_AJUSTABLE = new Set(['R', 'RADIO', 'DT', 'SALTOS_MAX', 'RONDAS_PARA_GANAR', 'nombre']);
function fundir(destino, origen) {
  if (!origen || typeof origen !== 'object') return;
  for (const k of Object.keys(origen)) {
    if (!Object.hasOwn(destino, k) || NO_AJUSTABLE.has(k)) continue;
    if (typeof destino[k] === 'object') fundir(destino[k], origen[k]);
    else if (typeof destino[k] === 'number' && Number.isFinite(origen[k])) destino[k] = origen[k];
  }
}
try {
  fundir({ general: CFG, ataques: ATAQUES, habilidades: HABILIDADES, gallos: PERFILES, arena: ARENA }, JSON.parse(await readFile(path.join(WEB, 'balance.json'), 'utf8')));
} catch { /* sin archivo: valores por defecto */ }

// ───────────── Servicio de IA (interno) ─────────────
const ia = { llm: false, modelo: null };
async function consultarIA() {
  try {
    const e = await (await fetch(`${IA_URL}/api/estado`, { signal: AbortSignal.timeout(3000) })).json();
    ia.llm = !!e.llm; ia.modelo = e.modelo ?? null;
  } catch { ia.llm = false; }
}
consultarIA(); setInterval(consultarIA, 30_000).unref();

// ───────────── Salas ─────────────
const salas = new Map();
const idNuevo = (n) => randomBytes(n).toString('hex');
const limpiar = (s, max = 16) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max);
const igual = (a, b) => { const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? '')); return x.length === y.length && x.length > 0 && timingSafeEqual(x, y); };
const mandoVacio = () => ({ mx: 0, mz: 0, bloquear: false, cargar: false, recargar: false, saltar: false, dash: false, ataque: null, ataqueT: 0, habilidad: null });
const cerebroNuevo = () => ({ pendiente: false, ultimoFin: 0, pausaHasta: 0, nota: '', historial: [], bitacora: [], sec: 0 });

function crearSala(nombre, tipos, opciones = {}) {
  const sala = {
    modo: opciones.torneo ? 'torneo' : 'normal',                    // 'torneo': sala pensada para armar un campeonato
    espectadores: opciones.torneo || opciones.espectadores !== false, // false: solo entra quien viene a pelear (o el dueño)
    id: idNuevo(3), clave: idNuevo(12), nombre: limpiar(nombre, 28) || 'Sala', ip: opciones.ip ?? '',
    estado: 'esperando', sim: Object.assign(new Simulacion((Math.random() * 1e9) | 0), { revanchaSola: false }),
    puestos: tipos.map((t) => ({
      tipo: t === 'ia' ? 'ia' : 'humano', abierto: t === 'abierto', token: t === 'ia' || t === 'abierto' ? null : idNuevo(8),
      nombre: '', ws: null, llego: false, mando: mandoVacio(),
    })),
    cerebros: [cerebroNuevo(), cerebroNuevo()],
    conexiones: new Set(), vaciaDesde: Date.now(), ultimoEvento: 0,
    camara: null,     // quien lleva la cámara: no pelea, da la salida y lanza el caos
    torneo: null,     // campeonato en curso entre los presentes
    finEn: 0,         // cuándo cerrar el partido de campeonato que acaba de terminar
  };
  sala.sim.eventos.length = 0;
  sala.sim.sinCaos = opciones.caos === false;
  salas.set(sala.id, sala);
  return sala;
}

const vistaPuestos = (s) => s.puestos.map((p) => ({ tipo: p.tipo, nombre: p.nombre, conectado: p.tipo === 'ia' || !!p.ws, abierto: p.abierto }));
const listos = (s) => s.puestos.every((p) => p.tipo === 'ia' || p.llego);
// Mandan en la sala su dueño (quien la creó, o quien entra con ADMIN_CLAVE) y quien lleva la cámara.
const poder = (ws) => ws.anfitrion || (ws.sala && ws.sala.camara === ws);
// Si alguno de ellos está mirando (sin gallo), es quien da la salida de la pelea.
const alguienManda = (s) => { for (const ws of s.conexiones) if (poder(ws)) return true; return false; };
const adminMirando = (s) => { for (const ws of s.conexiones) if (poder(ws) && ws.puesto === null) return true; return false; };
const vistaTorneo = (t) => t && {
  jugadores: t.jugadores.map((j) => ({ nombre: j.nombre, fuera: !j.ws })),
  rondas: t.rondas.map((r) => r.map((p) => ({ a: p.a, b: p.b, g: p.g }))), actual: t.actual, campeon: t.campeon,
};
const vistaSala = (s) => ({
  id: s.id, nombre: s.nombre, estado: s.estado, puestos: vistaPuestos(s), listos: listos(s), admin: adminMirando(s),
  modo: s.modo, admiteEspectadores: s.espectadores, caos: !s.sim.sinCaos, gente: s.conexiones.size,
  espectadores: s.conexiones.size - s.puestos.filter((p) => p.ws).length,
  miembros: [...s.conexiones].map((ws) => ({ id: ws.id, nombre: ws.nombre, dueno: ws.anfitrion, camara: s.camara === ws, puesto: ws.puesto, mira: !!ws.mira })),
  torneo: vistaTorneo(s.torneo),
});
const enviar = (ws, m) => { if (ws.readyState === 1 && ws.bufferedAmount < 262144) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); };
function difundir(s, m) { const t = JSON.stringify(m); for (const ws of s.conexiones) enviar(ws, t); }
function anunciarSala(s) {
  const sala = vistaSala(s);
  for (const ws of s.conexiones) enviar(ws, { t: 'sala', sala, puesto: ws.puesto, anfitrion: ws.anfitrion, poder: poder(ws), yo: ws.id, llm: ia.llm });
}

// ───────────── Puestos y cámara: la gente de la sala se organiza sola ─────────────
function vaciarPuesto(s, i, tipo) {   // tipo: 'ia' | 'abierto'
  const p = s.puestos[i];
  if (p.ws) p.ws.puesto = null;
  Object.assign(p, { tipo: tipo === 'ia' ? 'ia' : 'humano', abierto: tipo !== 'ia', token: null, nombre: '', ws: null, llego: false, mando: mandoVacio() });
}
function sentar(s, ws, i) {
  const p = s.puestos[i];
  if (s.camara === ws) s.camara = null;   // quien pelea no lleva la cámara
  ws.puesto = i;
  Object.assign(p, { tipo: 'humano', ws, nombre: ws.nombre, llego: true, mando: mandoVacio() });
}
function gestionar(ws, m) {
  const s = ws.sala;
  if (m.t === 'participa') ws.mira = m.si === false;           // «solo miro»: no entra al sorteo del campeonato
  else if (m.t === 'camara') {
    if (ws.anfitrion && typeof m.a === 'string') {            // el dueño se la da a alguien que esté mirando
      const destino = [...s.conexiones].find((c) => c.id === m.a && c.puesto === null);
      if (destino) s.camara = destino;
    } else if (m.tomar === true) { if (!s.camara && ws.puesto === null) s.camara = ws; }
    else if (s.camara === ws || ws.anfitrion) s.camara = null;
  } else if (s.torneo) return;                                 // en campeonato los puestos los reparte la llave
  else if (m.t === 'sentar') {
    const p = s.puestos[m.puesto];
    if (!p || ws.puesto !== null || p.tipo !== 'humano' || !p.abierto || p.ws) return;
    sentar(s, ws, m.puesto);
  } else if (m.t === 'levantar') {
    if (ws.puesto === null) return;
    const p = s.puestos[ws.puesto];
    Object.assign(p, { ws: null, nombre: '', mando: mandoVacio() });
    if (s.estado === 'esperando') p.llego = false;
    ws.puesto = null;
  } else if (m.t === 'puesto') {
    if (!ws.anfitrion || (m.i !== 0 && m.i !== 1) || m.tipo !== 'abierto') return;
    vaciarPuesto(s, m.i, m.tipo);
  }
  revisarInicio(s); anunciarSala(s);
}

// ───────────── Campeonato: eliminación directa entre los presentes ─────────────
function crearTorneo(s) {
  const gente = [...s.conexiones].filter((c) => c !== s.camara && !c.mira);
  if (s.torneo || gente.length < 3) return;
  for (let i = gente.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [gente[i], gente[j]] = [gente[j], gente[i]]; }   // sorteo
  const jugadores = gente.map((ws) => ({ ws, nombre: ws.nombre }));
  let n = 1; while (n < jugadores.length) n *= 2;
  // Primera ronda: n/2 partidos. Quien no tiene rival (b = null) pasa directo.
  const primera = Array.from({ length: n / 2 }, (_, k) => ({ a: k, b: n / 2 + k < jugadores.length ? n / 2 + k : null, g: undefined }));
  const rondas = [primera];
  while (rondas.at(-1).length > 1) rondas.push(Array.from({ length: rondas.at(-1).length / 2 }, () => ({ a: undefined, b: undefined, g: undefined })));
  s.torneo = { jugadores, rondas, actual: null, campeon: undefined };
  s.finEn = 0;
  avanzarTorneo(s);
}
// Busca el siguiente partido jugable; resuelve solos los pases directos y los abandonos.
// En un partido, a/b/g son índices de jugador; null = nadie (pase directo o los dos se fueron).
function avanzarTorneo(s) {
  const t = s.torneo, presente = (i) => i !== null && i !== undefined && !!t.jugadores[i].ws;
  [0, 1].forEach((i) => vaciarPuesto(s, i, 'abierto'));
  s.estado = 'esperando'; t.actual = null;
  for (let r = 0; r < t.rondas.length; r++) {
    for (let k = 0; k < t.rondas[r].length; k++) {
      const p = t.rondas[r][k];
      if (r > 0) { p.a = t.rondas[r - 1][2 * k].g; p.b = t.rondas[r - 1][2 * k + 1].g; }
      if (p.g !== undefined) continue;
      if (presente(p.a) && presente(p.b)) {
        t.actual = { r, k };
        sentar(s, t.jugadores[p.a].ws, 0); sentar(s, t.jugadores[p.b].ws, 1);
        s.puestos.forEach((q) => { q.abierto = false; });     // nadie más puede sentarse
        return;
      }
      p.g = presente(p.a) ? p.a : presente(p.b) ? p.b : null;
    }
  }
  t.campeon = t.rondas.at(-1)[0].g;                           // se acabó: puestos libres otra vez
}
function cerrarPartido(s, ganador) {   // ganador: índice de jugador
  const t = s.torneo;
  if (!t?.actual) return;
  t.rondas[t.actual.r][t.actual.k].g = ganador;
  s.finEn = 0;
  avanzarTorneo(s);
  revisarInicio(s);
}
function cancelarTorneo(s) {
  if (!s.torneo) return;
  s.torneo = null; s.finEn = 0; s.estado = 'esperando';
  [0, 1].forEach((i) => vaciarPuesto(s, i, 'abierto'));
}

function iniciar(s) {
  s.estado = 'pelea'; s.terminada = false; s.finEn = 0;
  s.cerebros = [cerebroNuevo(), cerebroNuevo()];
  s.sim.nuevaPelea();
}
// Con todos los jugadores dentro, la pelea arranca sola… salvo que haya un admin mirando: entonces la inicia él.
// Tras una pelea terminada la sala espera a que quien manda dé otra salida (si no queda nadie que mande, arranca sola).
function revisarInicio(s) {
  if (s.estado === 'esperando' && listos(s) && !adminMirando(s) && !(s.terminada && alguienManda(s))) iniciar(s);
}

function entrar(ws, m) {
  const s = salas.get(String(m.sala ?? '').toLowerCase());
  if (!s) return rechazar(ws, 'Esa sala ya no existe.');
  if (s.conexiones.size >= MAX_POR_SALA) return rechazar(ws, 'La sala está llena.');
  const nombre = limpiar(m.nombre) || 'Jugador';
  let puesto = null;
  if (m.token) {
    puesto = s.puestos.findIndex((p) => p.token && igual(p.token, m.token));
    if (puesto < 0) return rechazar(ws, 'Esa invitación no es válida.');
  } else if (m.puesto === 0 || m.puesto === 1) {
    const p = s.puestos[m.puesto];
    if (p.tipo === 'humano' && p.abierto && !p.ws) puesto = m.puesto;   // si no está libre, entra a mirar
  }
  let esAdmin = false;
  if (ADMIN_CLAVE !== '' && typeof m.admin === 'string' && m.admin !== '') {
    // Cinco fallos por IP (o 40 entre todos) cada 10 minutos: adivinarla probando deja de ser viable.
    if (cuenta(`a:${ws.ip}`) >= 5 || cuenta('a:*') >= 40) return rechazar(ws, 'Demasiados intentos con la clave de admin. Espera unos minutos.');
    if (!igual(ADMIN_CLAVE, m.admin)) { permitido(`a:${ws.ip}`, 5, 600_000); permitido('a:*', 40, 600_000); return rechazar(ws, 'Clave de admin incorrecta.'); }
    esAdmin = true;
  }
  const esDueno = igual(s.clave, m.clave) || esAdmin;
  if (puesto === null && !esDueno && !s.espectadores) return rechazar(ws, 'Esa sala no admite espectadores.');
  ws.sala = s; ws.puesto = puesto; ws.nombre = nombre; ws.id = idNuevo(4);
  ws.anfitrion = esDueno;
  if (puesto !== null) {
    const p = s.puestos[puesto];
    if (p.ws && p.ws !== ws) { p.ws.puesto = null; enviar(p.ws, { t: 'error', mensaje: 'Alguien más entró con tu invitación.' }); p.ws.close(); }
    Object.assign(p, { ws, nombre, llego: true, mando: mandoVacio() });
  }
  s.conexiones.add(ws); s.vaciaDesde = 0;
  revisarInicio(s);
  anunciarSala(s);
  enviar(ws, estadoDe(s, []));
}

function rechazar(ws, mensaje) { enviar(ws, { t: 'error', mensaje }); ws.close(); }

function salir(ws) {
  const s = ws.sala;
  if (!s) return;
  ws.sala = null;
  s.conexiones.delete(ws);
  if (s.camara === ws) s.camara = null;
  const t = s.torneo, yo = t ? t.jugadores.findIndex((j) => j.ws === ws) : -1;
  if (yo >= 0) {                                   // abandona el campeonato: si estaba en el partido en curso, gana el rival
    t.jugadores[yo].ws = null;
    const p = t.actual && t.rondas[t.actual.r][t.actual.k];
    if (p && (p.a === yo || p.b === yo)) { ws.puesto = null; cerrarPartido(s, p.a === yo ? p.b : p.a); }
  }
  if (ws.puesto !== null && s.puestos[ws.puesto].ws === ws) {
    const p = s.puestos[ws.puesto];
    p.ws = null; p.mando = mandoVacio();
    if (p.abierto) { p.nombre = ''; if (s.estado === 'esperando') p.llego = false; }
  }
  if (!s.conexiones.size) s.vaciaDesde = Date.now();
  else { revisarInicio(s); anunciarSala(s); }   // si el admin se va con todos listos, la pelea arranca sola
}

function recibirMando(ws, m) {
  const s = ws.sala;
  if (!s || ws.puesto === null || !m || typeof m !== 'object') return;
  const d = s.puestos[ws.puesto].mando, num = (v) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
  let mx = num(m.mx), mz = num(m.mz); const l = Math.hypot(mx, mz);
  if (l > 1) { mx /= l; mz /= l; }
  d.mx = mx; d.mz = mz; d.bloquear = !!m.b; d.cargar = !!m.c; d.recargar = !!m.r;
  if (m.s) d.saltar = true;
  if (m.d) d.dash = true;
  if (m.a === 'pico' || m.a === 'garras') { d.ataque = m.a; d.ataqueT = Date.now(); }
  if (m.h === 'basica' || m.h === 'definitiva' || m.h === 'trance') d.habilidad = m.h;
}

function lanzarEvento(s, nombre, origen) {
  if (s.estado !== 'pelea' || s.sim.fase !== 'pelea' || !Object.hasOwn(EVENTOS, nombre)) return false;
  const ahora = Date.now();
  if (ahora - s.ultimoEvento < 400) return false;
  s.ultimoEvento = ahora;
  s.sim.lanzarEvento(nombre, limpiar(origen, 24));
  return true;
}

// ───────────── IA de los gallos sin jugador ─────────────
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
async function pensar(s, i) {
  const c = s.cerebros[i], t0 = Date.now(), sec = c.sec;
  c.pendiente = true;
  const obs = observar(s.sim, i, c.bitacora);
  let decision = null, cerebro = 'instinto', error = null;
  // En las salas nunca se llama al modelo: si alguien se cae en plena pelea, su gallo sigue con instinto.
  if (!decision) { decision = instinto(obs, ESTILOS[i]); await dormir(350 + Math.random() * 300); }
  c.pendiente = false; c.ultimoFin = Date.now();
  if (c.sec !== sec || !salas.has(s.id)) return;        // pelea reiniciada mientras pensaba
  const d = validarDecision(decision);
  if (!d) return;
  if (typeof decision.nota === 'string') c.nota = decision.nota.slice(0, 300);
  const { pensamiento, ...tactica } = d;
  c.historial.push(tactica); if (c.historial.length > 6) c.historial.shift();
  if (s.sim.fase === 'pelea') s.sim.gallos[i].decision = tactica;
  difundir(s, { t: 'mente', i, info: { cerebro, modelo: null, ms: Date.now() - t0, pensamiento, decision: tactica, error } });
}

// ───────────── Bucle de las peleas ─────────────
const FUERA = new Set(['mando', 'humano', 'perfil', 'kit', 'decision', 'in', 'reflejo', 'stats', 'planCombo']);
const r3 = (k, v) => (FUERA.has(k) ? undefined : typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v);
function estadoDe(s, ev) {
  const sim = s.sim;
  return JSON.stringify({ t: 'e', f: sim.fase, r: sim.ronda, tm: sim.tiempo, m: sim.marcador, g: sim.gallos, p: sim.peligros, ev }, r3);
}

function tic() {
  const ahora = Date.now();
  for (const s of salas.values()) {
    if (!s.conexiones.size) { if (ahora - s.vaciaDesde > VACIA_MS) salas.delete(s.id); continue; }
    if (s.finEn && ahora >= s.finEn) {              // terminó la pelea: en campeonato pasa el ganador y se arma el siguiente; si no, todos vuelven a la sala
      const t = s.torneo, p = t?.actual && t.rondas[t.actual.r][t.actual.k];
      if (p) cerrarPartido(s, s.ganoPuesto === 0 ? p.a : p.b);
      else { s.estado = 'esperando'; s.terminada = true; }
      s.finEn = 0; anunciarSala(s);
    }
    if (s.estado !== 'pelea') continue;
    const sim = s.sim;
    s.puestos.forEach((p, i) => {
      const g = sim.gallos[i], humano = p.tipo === 'humano' && !!p.ws;
      g.humano = humano; g.mando = humano ? p.mando : null;
      if (p.mando.ataque && ahora - p.mando.ataqueT > 450) p.mando.ataque = null;
      const c = s.cerebros[i];
      if (!humano && sim.fase === 'pelea' && !c.pendiente && ahora - c.ultimoFin > 150) pensar(s, i).catch(() => { c.pendiente = false; });
    });
    sim.paso();
    const ev = sim.eventos.splice(0);
    for (const e of ev) {
      if (e.tipo === 'victoria' && !s.finEn) { s.ganoPuesto = e.ganador; s.finEn = ahora + 6000; }   // unos segundos para ver el resultado
      if (e.tipo === 'nueva_pelea') s.cerebros.forEach((c) => { c.sec++; c.nota = ''; c.historial.length = 0; c.bitacora.length = 0; });
      s.cerebros.forEach((c, i) => {
        const texto = describirEvento(e, i);
        if (texto) { c.bitacora.push({ t: e.t, texto }); if (c.bitacora.length > 14) c.bitacora.shift(); }
      });
    }
    const t = estadoDe(s, ev);
    for (const ws of s.conexiones) enviar(ws, t);
  }
}
setInterval(tic, 1000 * CFG.DT);

// ───────────── HTTP: web estática, salas y pasarela a la IA ─────────────
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.glb': 'model/gltf-binary' };
const CABECERAS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };   // no-referrer: los enlaces de invitación no se filtran a otros sitios
const json = (res, estado, cuerpo) => { res.writeHead(estado, { ...CABECERAS, 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(cuerpo)); };

function leerCuerpo(req, max = 64 * 1024) {
  return new Promise((ok, mal) => {
    let n = 0; const trozos = [];
    req.on('data', (d) => { n += d.length; if (n > max) { mal(new Error('grande')); req.destroy(); } else trozos.push(d); });
    req.on('end', () => ok(Buffer.concat(trozos)));
    req.on('error', mal);
  });
}

async function atender(req, res) {
  const url = new URL(req.url, 'http://x'), ruta = url.pathname, ip = ipDe(req), escribe = req.method === 'POST';
  if (!origenValido(req)) return json(res, 403, { error: 'Origen no permitido.' });
  if (!permitido(`h:${ip}`, 600, 10_000)) return json(res, 429, { error: 'Demasiadas peticiones. Espera un momento.' });
  // Exigir JSON hace que un navegador pida permiso antes de mandar la petición desde otro sitio, y ese permiso no se da.
  if (escribe && !String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return json(res, 415, { error: 'Se esperaba JSON.' });
  if (ruta === '/api/estado' && req.method === 'GET') return json(res, 200, { llm: ia.llm, modelo: ia.modelo, admin: ADMIN_CLAVE !== '' });
  if (ruta === '/api/sistema' && req.method === 'GET') {   // reglas del juego para quien usa su propia clave en el navegador
    try {
      const r = await fetch(`${IA_URL}/api/sistema`, { signal: AbortSignal.timeout(5000) });
      res.writeHead(r.status, { ...CABECERAS, 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(Buffer.from(await r.arrayBuffer()));
    } catch { return json(res, 503, { error: 'El servicio de IA no responde.' }); }
  }
  if (ruta === '/api/decidir' && req.method === 'POST') {
    // Dos gallos en modo local piden unas 2-4 decisiones por segundo; más que eso no es el juego.
    if (!permitido(`d:${ip}`, 60, 10_000)) return json(res, 429, { error: 'Demasiadas decisiones seguidas.', definitivo: false });
    const cuerpo = await leerCuerpo(req, 32 * 1024);
    try {
      const r = await fetch(`${IA_URL}/api/decidir`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: cuerpo, signal: AbortSignal.timeout(8000) });
      res.writeHead(r.status, { ...CABECERAS, 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(Buffer.from(await r.arrayBuffer()));
    } catch { return json(res, 503, { error: 'El servicio de IA no responde.', definitivo: false }); }
  }
  if (ruta === '/api/salas' && req.method === 'GET') {
    return json(res, 200, [...salas.values()].map((s) => {
      const v = vistaSala(s);
      v.puestos = s.puestos.map((p) => ({ tipo: p.tipo, nombre: p.nombre, conectado: p.tipo === 'ia' || !!p.ws, libre: p.tipo === 'humano' && p.abierto && !p.ws }));
      return v;
    }));
  }
  if (ruta === '/api/salas' && req.method === 'POST') {
    let d; try { d = JSON.parse(await leerCuerpo(req, 2048)); } catch { return json(res, 400, { error: 'Petición mal formada.' }); }
    const tipos = d?.puestos;
    if (!Array.isArray(tipos) || tipos.length !== 2 || !tipos.every((t) => TIPOS_PUESTO.has(t)) || tipos.filter((t) => t === 'anfitrion').length > 1) return json(res, 400, { error: 'Puestos no válidos.' });
    if (salas.size >= MAX_SALAS) return json(res, 429, { error: 'Hay demasiadas salas abiertas. Espera a que termine alguna.' });
    if ([...salas.values()].filter((x) => x.ip === ip).length >= MAX_SALAS_IP) return json(res, 429, { error: 'Ya tienes varias salas abiertas. Cierra alguna primero.' });
    if (!permitido(`s:${ip}`, 8, 60_000)) return json(res, 429, { error: 'Estás creando salas muy rápido. Espera un minuto.' });
    const s = crearSala(d.nombre, tipos, { ip, torneo: d.torneo === true, espectadores: d.espectadores !== false, caos: d.caos !== false });
    return json(res, 201, { id: s.id, clave: s.clave, puestos: s.puestos.map((p) => ({ token: p.token })) });
  }
  const m = /^\/api\/salas\/([a-f0-9]{6})\/evento$/.exec(ruta);
  if (m && req.method === 'POST') {   // para bots (bits, subs…): requiere la clave del anfitrión
    if (!permitido(`v:${ip}`, 40, 10_000)) return json(res, 429, { error: 'Demasiados eventos seguidos.' });
    let d; try { d = JSON.parse(await leerCuerpo(req, 2048)); } catch { return json(res, 400, { error: 'Petición mal formada.' }); }
    const s = salas.get(m[1]);
    if (!s || !igual(s.clave, d?.clave)) return json(res, 403, { error: 'Sala o clave incorrecta.' });
    return json(res, 200, { lanzado: lanzarEvento(s, String(d.nombre), d.origen) });
  }
  if (ruta.startsWith('/api/')) return json(res, 404, { error: 'No existe.' });
  if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Método no permitido.' });

  let rel; try { rel = decodeURIComponent(ruta); } catch { return json(res, 400, { error: 'Ruta no válida.' }); }
  if (rel.endsWith('/')) rel += 'index.html';
  const archivo = path.resolve(WEB, `.${rel}`);
  if (archivo !== WEB && !archivo.startsWith(WEB + path.sep)) return json(res, 403, { error: 'Fuera de la web.' });
  if (rel.split('/').some((p) => p.startsWith('.'))) return json(res, 404, { error: 'No existe.' });
  try {
    const datos = await readFile(archivo);
    res.writeHead(200, { ...CABECERAS, 'Content-Type': MIME[path.extname(archivo).toLowerCase()] ?? 'application/octet-stream' });
    res.end(req.method === 'HEAD' ? undefined : datos);
  } catch { json(res, 404, { error: 'No existe.' }); }
}

const servidor = http.createServer((req, res) => { atender(req, res).catch(() => { if (!res.headersSent) json(res, 500, { error: 'Error interno.' }); else res.end(); }); });

servidor.headersTimeout = 10_000; servidor.requestTimeout = 15_000; servidor.keepAliveTimeout = 5_000;

// ───────────── WebSocket ─────────────
const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
servidor.on('upgrade', (req, socket, cabeza) => {
  const ip = ipDe(req);
  if (new URL(req.url, 'http://x').pathname !== '/ws' || !origenValido(req) || !permitido(`w:${ip}`, 60, 10_000)
    || wss.clients.size >= MAX_WS || (wsPorIp.get(ip) ?? 0) >= MAX_WS_IP) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, cabeza, (ws) => { ws.ip = ip; wss.emit('connection', ws); });
});
wss.on('connection', (ws) => {
  Object.assign(ws, { sala: null, puesto: null, anfitrion: false, mira: false, viva: true, cuenta: 0, ventana: Date.now() });
  ws.on('pong', () => { ws.viva = true; });
  ws.on('error', () => {});
  wsPorIp.set(ws.ip, (wsPorIp.get(ws.ip) ?? 0) + 1);
  ws.on('close', () => { const n = (wsPorIp.get(ws.ip) ?? 1) - 1; if (n > 0) wsPorIp.set(ws.ip, n); else wsPorIp.delete(ws.ip); salir(ws); });
  setTimeout(() => { if (!ws.sala) ws.close(); }, 10_000).unref();   // conectarse y no entrar a ninguna sala no sirve de nada
  ws.on('message', (datos, binario) => {
    const ahora = Date.now();
    if (ahora - ws.ventana > 1000) { ws.ventana = ahora; ws.cuenta = 0; }
    if (binario || ++ws.cuenta > 120) return ws.close();   // un cliente normal manda mucho menos
    let m; try { m = JSON.parse(datos.toString()); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'entrar') { if (!ws.sala) entrar(ws, m); }
    else if (!ws.sala) return;
    else if (m.t === 'mando') recibirMando(ws, m.m);
    else if (m.t === 'evento') { if (poder(ws)) lanzarEvento(ws.sala, String(m.nombre), ws.nombre); }
    else if (m.t === 'iniciar') { const s = ws.sala; if (poder(ws) && s.estado === 'esperando' && listos(s)) { iniciar(s); anunciarSala(s); } }
    else if (m.t === 'revancha') { if (poder(ws) && ws.sala.estado === 'pelea' && !ws.sala.torneo) { ws.sala.finEn = 0; ws.sala.sim.nuevaPelea(); } }
    else if (m.t === 'camara' || m.t === 'sentar' || m.t === 'levantar' || m.t === 'puesto' || m.t === 'participa') gestionar(ws, m);
    else if (m.t === 'torneo') {
      const s = ws.sala;
      if (!poder(ws)) return;
      if (m.accion === 'crear') crearTorneo(s); else if (m.accion === 'cancelar') cancelarTorneo(s);
      revisarInicio(s); anunciarSala(s);
    }
  });
});
setInterval(() => {   // conexiones muertas fuera
  for (const ws of wss.clients) { if (!ws.viva) { ws.terminate(); continue; } ws.viva = false; ws.ping(); }
}, 20_000).unref();

servidor.listen(PUERTO, '0.0.0.0', () => console.log(`Coliseo (juego) en el puerto ${PUERTO} · IA en ${IA_URL}`));
