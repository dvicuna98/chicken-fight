// Simulación de la pelea. Es la única dueña de la verdad: posiciones, vida,
// estamina y golpes. No sabe nada de gráficos ni de IA: solo lee la última
// `decision` validada de cada gallo y la ejecuta tick a tick.

export const CFG = {
  R: 11,               // radio de la arena (m)
  RADIO: 0.55,         // radio del cuerpo de un gallo
  DT: 1 / 30,          // paso fijo
  G: 28,
  VEL: 4.4, VEL_BLOQUEO: 1.6, GIRO: 10,
  SALTO: 10.5, SALTOS_MAX: 2,
  DASH_VEL: 17, DASH_DUR: 0.22, DASH_CD: 1.4, DASH_COSTO: 22, DASH_INVUL: 0.16,
  VIDA: 100, ESTAMINA: 100, REGEN: 12, REGEN_BLOQUEO: 5,
  // Estamina: correr la gasta; al llegar a cero el gallo queda agotado (solo camina) hasta
  // recuperar AGOTADO_HASTA. Recargar (quieto, con aura) repone estamina y furia por segundo.
  VEL_CAMINAR: 2.1, CORRER_COSTO: 6, AGOTADO_HASTA: 40, RECARGA_EST: 55, RECARGA_FURIA: 13,
  // Hit combo: cada golpe de una racha devuelve furia (SP) y estamina, por golpe acumulado.
  COMBO_BONO_SP: 2, COMBO_BONO_STA: 3,
  // Caos: eventos de arena automáticos. CAOS = 0 los apaga; 2 = el doble de seguidos.
  CAOS: 1, CAOS_INTERVALO: 10,
  RONDA_SEG: 60, RONDAS_PARA_GANAR: 2,
  FURIA_GOLPEAR: 1.2, FURIA_RECIBIR: 0.8,   // furia ganada por punto de daño hecho / recibido
  // Combos: ventana para encadenar el siguiente golpe, fracción de preparación que se salta
  // un golpe encadenado y descanso obligado tras un remate.
  COMBO_VENTANA: 0.55, COMBO_PREP: 0.45, COMBO_CD: 1.2,
};

// alcance: distancia entre superficies. arco: medio ángulo frontal (rad).
export const ATAQUES = {
  pico:        { prep: 0.18, activo: 0.10, recup: 0.26, alcance: 1.15, arco: 0.6,  dano: 8,  costo: 8,  empuje: 5,  impulso: 6, aturde: 0.28, chip: 0.15 },
  garras:      { prep: 0.36, activo: 0.14, recup: 0.40, alcance: 1.35, arco: 0.75, dano: 17, costo: 18, empuje: 10, impulso: 7, aturde: 0.45, chip: 0.15 },
  garras_aire: { prep: 0.10, activo: 0.60, recup: 0.30, alcance: 1.45, arco: 1.6,  dano: 22, costo: 20, empuje: 11, impulso: 0, aturde: 0.50, chip: 0.40 },
  // Remates de combo (ver COMBOS). elevar: lanza al rival por el aire. drena: estamina que quita al que bloquea.
  rafaga:      { prep: 0.12, activo: 0.30, recup: 0.45, alcance: 1.3,  arco: 0.7,  dano: 12, costo: 10, empuje: 12, impulso: 8, aturde: 0.50, chip: 0.2 },
  ascendente:  { prep: 0.16, activo: 0.14, recup: 0.50, alcance: 1.3,  arco: 0.8,  dano: 14, costo: 14, empuje: 2,  impulso: 5, aturde: 0.75, chip: 0.2, elevar: 10.5 },
  tornado:     { prep: 0.20, activo: 0.35, recup: 0.60, alcance: 1.6,  arco: 3.2,  dano: 20, costo: 20, empuje: 14, impulso: 4, aturde: 0.60, chip: 0.3 },
  finta:       { prep: 0.14, activo: 0.12, recup: 0.40, alcance: 1.25, arco: 0.7,  dano: 6,  costo: 10, empuje: 4,  impulso: 6, aturde: 0.45, chip: 0.5, drena: 70 },
};

// Combos: L = pico (ligero), H = garras (fuerte). Al completar la secuencia, el último golpe es el remate.
export const COMBOS = { LLLL: 'rafaga', LLH: 'ascendente', HHH: 'tornado', LHL: 'finta' };
export const NOMBRE_ATAQUE = {
  pico: 'picotazo', garras: 'garras', garras_aire: 'garras en picada',
  rafaga: 'Ráfaga de Pico', ascendente: 'Espolón Ascendente', tornado: 'Tornado de Garras', finta: 'Finta Rompeguardias',
};
const PREFIJOS = new Set(Object.keys(COMBOS).flatMap((s) => [...s].map((_, i) => s.slice(0, i + 1))));


// Habilidades especiales: gastan furia y luego tienen un tiempo de recarga (cooldown, en s).
// min/max: distancia al rival para lanzarlas. drenaje: estamina que cuesta bloquearlas.
// Todo lo de CFG, ATAQUES, HABILIDADES y PERFILES es balance: se puede cambiar en
// web/balance.json o en vivo desde el panel "Balance" del juego.
export const HABILIDADES = {
  espuelas_fuego:  { nombre: 'Espuelas de Fuego', costo: 50, cooldown: 8, min: 2.5, max: 9, dano: 20, empuje: 13, aturde: 0.6, drenaje: 38, velocidad: 24, quema_seg: 3, quema_dps: 3 },
  meteoro:         { nombre: 'Meteoro', costo: 100, cooldown: 20, min: 0, max: 9.5, dano: 30, empuje: 14, aturde: 0.8, drenaje: 40, radio: 3.6, imbloqueable: 1 },
  paso_relampago:  { nombre: 'Paso Relámpago', costo: 50, cooldown: 8, min: 0, max: 10, dano: 7, golpes: 3, empuje: 2.5, aturde: 0.3, drenaje: 12 },
  tormenta_plumas: { nombre: 'Tormenta de Plumas', costo: 100, cooldown: 20, min: 0, max: 4.6, dano: 26, empuje: 11, aturde: 0.6, drenaje: 30, radio: 6, imbloqueable: 1 },
  // Trance: no golpea. Durante `duracion` segundos el rival se mueve a `lentitud` de su velocidad.
  mirada_carmesi:  { nombre: 'Mirada Carmesí', costo: 40, cooldown: 18, min: 0, max: 99, duracion: 3.5, lentitud: 0.45 },
  mirada_zafiro:   { nombre: 'Mirada Zafiro', costo: 40, cooldown: 18, min: 0, max: 99, duracion: 3.5, lentitud: 0.45 },
  // Rayo Cargado: se mantiene para cargar (gasta `consumo` de furia por segundo, hasta `carga_max` s)
  // y al soltar dispara un rayo en línea recta; el daño va de dano_min a dano_max según la carga.
  rayo_cargado:    { nombre: 'Rayo Cargado', costo: 15, cooldown: 4, min: 0, max: 99, consumo: 32, carga_max: 1.5, dano_min: 8, dano_max: 34, alcance: 16, ancho: 0.9, empuje: 12, aturde: 0.6, drenaje: 30 },
};
// Atributos propios de cada gallo. velocidad, fuerza (daño que hace) y aguante
// (recuperación de estamina) son multiplicadores sobre los valores generales.
export const PERFILES = [
  { vida: 100, velocidad: 1, fuerza: 1, aguante: 1 },   // Brasa
  { vida: 100, velocidad: 1, fuerza: 1, aguante: 1 },   // Zafiro
];
export const KITS = [
  { basica: 'espuelas_fuego', definitiva: 'meteoro', trance: 'mirada_carmesi', carga: 'rayo_cargado' },
  { basica: 'paso_relampago', definitiva: 'tormenta_plumas', trance: 'mirada_zafiro', carga: 'rayo_cargado' },
];
export const FURIA_MAX = 100;

// Peligros de la arena. mecha/aviso: segundos desde que aparece la marca hasta que estalla.
export const ARENA = {
  bomba:   { nombre: 'Bomba', mecha: 2.2, radio: 3.2, dano: 16, empuje: 15, aturde: 0.8, elevar: 7 },
  rayo:    { nombre: 'Rayo', aviso: 0.9, radio: 1.9, dano: 13, empuje: 6, aturde: 0.7, elevar: 3 },
  meteoro: { nombre: 'Meteorito', aviso: 1.4, radio: 2.6, dano: 19, empuje: 13, aturde: 0.9, elevar: 8, deja_fuego: 3.5 },
  fuego:   { nombre: 'Fuego', dura: 6, radio: 2.3, dps: 5 },
};
// Eventos que se pueden lanzar (el servidor, el caos automático o una definitiva).
export const EVENTOS = {
  bomba: 'Bombas', bombardeo: 'Bombardeo', rayo: 'Rayos', tormenta: 'Tormenta eléctrica',
  meteoritos: 'Lluvia de meteoritos', incendio: 'Incendio', caos: 'Caos total',
};
const CAOS_AL_AZAR = ['bomba', 'rayo', 'bomba', 'rayo', 'incendio', 'meteoritos', 'tormenta', 'bombardeo'];

export const DECISION_INICIAL = Object.freeze({
  movimiento: 'mantener_distancia', ataque: 'ninguno', defensa: 'bloquear', dash: 'no', habilidad: 'ninguna',
});

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function difAngulo(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

function crearGallo(id) {
  return {
    id, x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, yaw: 0,
    vida: PERFILES[id].vida, vidaMax: PERFILES[id].vida, estamina: CFG.ESTAMINA, furia: 0, quemadura: 0, quemaDps: 0,
    perfil: PERFILES[id], cdHab: { basica: 0, definitiva: 0, trance: 0, carga: 0 }, carga: null,   // recarga restante de cada habilidad
    trance: 0,                 // segundos de trance que le quedan (el rival va lento)
    agotado: false,            // sin estamina: solo camina hasta recuperarse o recargar
    combo: { seq: '', t: -9 }, cdCombo: 0, planCombo: null, racha: { n: 0, t: -9 },
    humano: false, mando: null, // si lo controla una persona, `mando` trae sus teclas
    kit: KITS[id], hab: null,  // hab: { clave, fase, t, id, peligro, ... } mientras ejecuta una habilidad
    estado: 'libre',           // libre | bloqueo | ataque | dash | aturdido | habilidad | carga | recarga | ko
    ataque: null,              // { tipo, fase: prep|activo|recup, t, golpeo, id }
    enSuelo: true, saltos: 0, planAereo: false,
    dashCd: 0, dashT: 0, dashDir: [0, 0], invul: 0,
    aturdidoT: 0, cdAtaque: 0, cdSalto: 0,
    reflejo: null, ultimaAmenaza: 0, lado: id === 0 ? 1 : -1,
    decision: { ...DECISION_INICIAL },
    in: null,
    stats: { conectados: 0, recibidos: 0, bloqueados: 0, esquivados: 0 },
  };
}

const ENTRADA_VACIA = () => ({ mx: 0, mz: 0, saltar: false, dash: null, atacar: null, bloquear: false, habilidad: null, cargar: false, recargar: false, caminar: false });
const mezclar = (a, b, k) => a + (b - a) * k;

export class Simulacion {
  constructor(semilla = 1) {
    this.rng = mulberry32(semilla);
    this.t = 0;
    this.idAtaque = 0; this.idPeligro = 0;
    this.eventos = [];           // el árbitro los vacía cada tick
    this.gallos = [crearGallo(0), crearGallo(1)];
    this.revanchaSola = true;    // al acabar una pelea arranca otra sola (el espectáculo de fondo); las salas y quien juega la apagan
    this.nuevaPelea();
  }

  emitir(tipo, datos = {}) { this.eventos.push({ tipo, t: this.t, ...datos }); }

  nuevaPelea() {
    this.marcador = [0, 0];
    this.ronda = 0;
    this.emitir('nueva_pelea');
    this.iniciarRonda();
  }

  iniciarRonda() {
    this.ronda++;
    this.tiempo = CFG.RONDA_SEG;
    this.fase = 'presentacion';
    this.faseT = 2.4;
    this.ganadorRonda = null;
    this.peligros = []; this.programados = []; this.caosT = CFG.CAOS_INTERVALO * 0.6;
    this.gallos.forEach((g, i) => {
      const s = i === 0 ? -1 : 1;
      Object.assign(g, {
        x: s * 5, y: 0, z: 0, px: s * 5, py: 0, pz: 0, vx: 0, vy: 0, vz: 0,
        yaw: i === 0 ? Math.PI / 2 : -Math.PI / 2,
        vida: g.perfil.vida, vidaMax: g.perfil.vida, estamina: CFG.ESTAMINA, estado: 'libre', ataque: null,
        cdHab: { basica: 0, definitiva: 0, trance: 0, carga: 0 }, carga: null, trance: 0, agotado: false,
        combo: { seq: '', t: -9 }, cdCombo: 0, planCombo: null, racha: { n: 0, t: -9 },
        enSuelo: true, saltos: 0, planAereo: false, dashCd: 0, dashT: 0, invul: 0,
        aturdidoT: 0, cdAtaque: 0, cdSalto: 0, reflejo: null, furia: 0, quemadura: 0, hab: null,
        decision: { ...DECISION_INICIAL },
      });
    });
    this.emitir('ronda', { ronda: this.ronda });
  }

  paso() {
    const dt = CFG.DT;
    const [a, b] = this.gallos;
    for (const g of this.gallos) { g.px = g.x; g.py = g.y; g.pz = g.z; }
    if (this.congelar > 0) { this.congelar -= dt; return; }   // pausa dramática al activar una habilidad
    this.t += dt;

    // Trance: quien lo tiene activo hace que el tiempo del rival corra más lento.
    for (const g of this.gallos) g.trance = Math.max(0, g.trance - dt);
    const ritmo = (g, r) => (r.trance > 0 ? HABILIDADES[r.kit.trance].lentitud : 1);
    const dtA = dt * ritmo(a, b), dtB = dt * ritmo(b, a);
    const entrada = (g, r, d) => (g.humano ? this.entradaHumana(g, r) : this.controlar(g, r, d));
    if (this.fase === 'pelea') {
      a.in = entrada(a, b, dtA);
      b.in = entrada(b, a, dtB);
    } else {
      a.in = ENTRADA_VACIA(); b.in = ENTRADA_VACIA();
    }
    this.integrar(a, b, dtA);
    this.integrar(b, a, dtB);
    this.separar(a, b);
    if (this.fase === 'pelea') {
      this.resolverGolpe(a, b);
      this.resolverGolpe(b, a);
      this.actualizarArena(dt);
      this.tiempo -= dt;
      if (this.fase === 'pelea' && this.tiempo <= 0) {
        this.tiempo = 0;
        const g = a.vida === b.vida ? null : (a.vida > b.vida ? 0 : 1);
        this.finRonda(g, 'tiempo');
      }
    } else {
      this.faseT -= dt;
      if (this.faseT <= 0) {
        if (this.fase === 'presentacion') { this.fase = 'pelea'; this.emitir('pelea'); }
        else if (this.fase === 'fin_ronda') {
          const g = this.ganadorRonda;
          if (g !== null && this.marcador[g] >= CFG.RONDAS_PARA_GANAR) {
            this.fase = 'fin'; this.faseT = 7; this.emitir('victoria', { ganador: g });
          } else this.iniciarRonda();
        } else if (this.fase === 'fin' && this.revanchaSola) this.nuevaPelea();   // si no, se queda en el resultado hasta que alguien pida otra
      }
    }
  }

  finRonda(ganador, motivo) {
    this.fase = 'fin_ronda'; this.faseT = 4; this.ganadorRonda = ganador;
    if (ganador !== null) this.marcador[ganador]++;
    this.emitir('fin_ronda', { ganador, motivo });
  }

  // ───────────── Controlador: traduce la decisión del agente en entradas ─────────────
  controlar(g, r, dt) {
    const e = ENTRADA_VACIA();
    if (g.estado === 'carga') {   // sigue cargando mientras el rival no se le eche encima
      const dc = Math.hypot(r.x - g.x, r.z - g.z);
      e.cargar = g.decision.habilidad === 'carga' && dc > 3.2 && !(r.ataque && dc < 4.5);
      return e;
    }
    if (g.estado === 'ko' || g.estado === 'aturdido' || g.estado === 'dash' || g.estado === 'habilidad') return e;
    const d = g.decision;
    const dx = r.x - g.x, dz = r.z - g.z;
    const dist = Math.hypot(dx, dz) || 1e-6;
    const nx = dx / dist, nz = dz / dist;
    const tx = -nz, tz = nx;
    const rc = Math.hypot(g.x, g.z) || 1e-6;
    const distPared = CFG.R - CFG.RADIO - rc;
    const dashListo = g.dashCd <= 0 && g.estamina >= CFG.DASH_COSTO && g.enSuelo && !g.agotado;

    // Peligros de la arena: si está dentro de una marca, sale de ella antes que cualquier otra cosa.
    let zona = null;
    for (const p of this.peligros) {
      if (p.de === g.id) continue;
      const dp = Math.hypot(g.x - p.x, g.z - p.z);
      if (dp < p.radio + 0.9 && (!zona || p.t < zona.t)) zona = { ...p, dp };
    }
    if (zona && g.estado !== 'ataque') {
      let ux = zona.dp > 0.1 ? (g.x - zona.x) / zona.dp : -g.x / rc, uz = zona.dp > 0.1 ? (g.z - zona.z) / zona.dp : -g.z / rc;
      if (distPared < 1.2) { ux -= (g.x / rc) * 1.2; uz -= (g.z / rc) * 1.2; const u = Math.hypot(ux, uz) || 1; ux /= u; uz /= u; }
      if (zona.tipo !== 'fuego' && zona.t < 0.5 && dashListo && g.estado === 'libre') e.dash = [ux, uz];
      e.mx = ux; e.mz = uz;
      return e;
    }
    // Sin estamina: se aparta caminando y recarga en cuanto tiene espacio.
    const acosado = dist < 3.8 || (r.ataque && dist < 5) || (r.estado === 'habilidad' && r.hab.peligro);
    if (g.estado === 'recarga') {
      if (!acosado && (g.estamina < CFG.ESTAMINA - 3 || (g.furia < 50 && dist > 6))) { e.recargar = true; return e; }
    } else if (g.enSuelo && g.estado !== 'ataque' && (g.agotado || (g.estamina < 22 && dist > 5))) {
      if (!acosado) { e.recargar = true; return e; }
      if (g.agotado) {
        let ux = -nx, uz = -nz;
        if (distPared < 1.5) { ux = -g.z / rc * g.lado; uz = g.x / rc * g.lado; }
        e.mx = ux; e.mz = uz;
        return e;
      }
    }

    // Dirección de escape: atrás, salvo que la pared esté pegada.
    const escape = () => {
      const cands = [[-nx, -nz], [tx, tz], [-tx, -tz]];
      let mejor = cands[0], mejorR = Infinity;
      for (const c of cands) {
        const rr = Math.hypot(g.x + c[0] * 3.6, g.z + c[1] * 3.6);
        const pen = c === cands[0] ? -1.5 : 0;   // preferencia por retroceder
        if (rr + pen < mejorR) { mejorR = rr + pen; mejor = c; }
      }
      return mejor;
    };

    // Reflejos: la política la fija el agente; el disparo es inmediato.
    const amenaza = r.ataque && r.ataque.fase !== 'recup' && dist < 4.5;
    if (amenaza && !g.reflejo && r.ataque.id !== g.ultimaAmenaza && d.defensa !== 'ninguna' && g.estado !== 'ataque') {
      g.ultimaAmenaza = r.ataque.id;
      g.reflejo = { tipo: d.defensa, espera: 0.09 + this.rng() * 0.17, ataqueId: r.ataque.id, hecho: false };
    }
    // Lo mismo contra una habilidad, cuando entra en su fase peligrosa.
    const hr = r.estado === 'habilidad' ? r.hab : null;
    if (hr && hr.peligro && hr.id !== g.ultimaAmenaza && !g.reflejo && d.defensa !== 'ninguna' && g.estado !== 'ataque') {
      g.ultimaAmenaza = hr.id;
      g.reflejo = { tipo: d.defensa, espera: 0.04 + this.rng() * 0.12, habId: hr.id, especial: hr.clave, hecho: false };
    }
    if (g.reflejo) {
      const rf = g.reflejo;
      const terminada = rf.especial
        ? !(hr && hr.id === rf.habId && hr.fase !== 'recup')
        : (!r.ataque || r.ataque.id !== rf.ataqueId || r.ataque.fase === 'recup');
      if (terminada) {
        g.reflejo = null;
        if (rf.tipo === 'contraatacar' && rf.hecho && g.estado !== 'ataque' && g.enSuelo &&
            dist < ATAQUES.pico.alcance + 2 * CFG.RADIO && g.estamina >= ATAQUES.pico.costo) {
          e.atacar = 'pico';
          return e;
        }
      } else if (g.estado !== 'ataque') {
        rf.espera -= dt;
        if (rf.espera <= 0) {
          if (rf.tipo === 'bloquear' || rf.tipo === 'contraatacar') { e.bloquear = true; rf.hecho = true; }
          else if (rf.tipo === 'esquivar') {
            if (!rf.hecho && dashListo) {
              const lateral = this.rng() < 0.5 ? [tx, tz] : [-tx, -tz];
              // Una embestida se esquiva de lado; un área, saliendo de ella.
              e.dash = rf.especial === 'espuelas_fuego' || rf.especial === 'rayo_cargado' ? lateral : rf.especial ? escape() : (this.rng() < 0.5 ? escape() : lateral);
              rf.hecho = true;
            }
            else if (!rf.hecho) { e.bloquear = true; }
            else { e.mx = -nx; e.mz = -nz; }
          } else if (rf.tipo === 'saltar') {
            if (!rf.hecho && g.enSuelo) { e.saltar = true; rf.hecho = true; }
            else if (!rf.hecho) e.bloquear = true;
            else if (rf.especial && !g.enSuelo && g.vy < 1 && g.saltos < CFG.SALTOS_MAX) e.saltar = true;   // doble salto para seguir arriba
            e.mx = -nx; e.mz = -nz;
          }
          return e;
        }
      }
    }
    if (g.estado === 'ataque') {
      // Combo: si el golpe conectó, encadena el siguiente de la secuencia que venía buscando.
      const at = g.ataque;
      if (at.fase === 'recup' && at.golpeo && !at.remate && at.tipo !== 'garras_aire' && g.planCombo?.startsWith(g.combo.seq)) {
        const sig = g.planCombo[g.combo.seq.length];
        const tipo = sig === 'L' ? 'pico' : sig === 'H' ? 'garras' : null;
        if (tipo && g.estamina >= ATAQUES[tipo].costo + 4 && dist < 3.2) e.atacar = tipo;
      }
      return e;
    }

    // Habilidad: se lanza en cuanto hay furia y el rival está a tiro.
    if (g.agotado) { /* agotado no lanza nada */ } else if (d.habilidad === 'carga') {
      if (g.enSuelo && dist > 4 && g.cdHab.carga <= 0 && g.furia >= HABILIDADES[g.kit.carga].costo + 12) { e.cargar = true; return e; }
    } else if (d.habilidad !== 'ninguna' && g.enSuelo && r.estado !== 'ko') {
      const clave = g.kit[d.habilidad], h = HABILIDADES[clave];
      if (g.furia >= h.costo && g.cdHab[d.habilidad] <= 0 && dist >= h.min && dist <= h.max) { e.habilidad = d.habilidad; return e; }
    }

    // Movimiento
    let mx = 0, mz = 0;
    switch (d.movimiento) {
      case 'presionar':
        if (dist > 1.7) { mx = nx; mz = nz; }
        break;
      case 'retroceder':
        mx = -nx; mz = -nz;
        if (distPared < 1.6) {       // resbala por la pared en vez de quedarse acorralado
          let wx = -g.z / rc, wz = g.x / rc;
          if (wx * -nx + wz * -nz < 0) { wx = -wx; wz = -wz; }
          if (Math.abs(wx * -nx + wz * -nz) < 0.2) { wx *= g.lado; wz *= g.lado; }
          mx = wx; mz = wz;
        }
        break;
      case 'rodear_izquierda':
      case 'rodear_derecha': {
        const s = d.movimiento === 'rodear_izquierda' ? 1 : -1;
        const radial = Math.max(-1, Math.min(1, (dist - 2.1) * 0.8));
        mx = tx * s + nx * radial; mz = tz * s + nz * radial;
        break;
      }
      case 'mantener_distancia':
        if (dist > 4) { mx = nx; mz = nz; }
        else if (dist < 3) { mx = -nx; mz = -nz; }
        else { mx = tx * g.lado; mz = tz * g.lado; e.caminar = true; }
        break;
      case 'al_centro':
        if (rc > 1) { mx = -g.x / rc; mz = -g.z / rc; }
        break;
    }
    const m = Math.hypot(mx, mz);
    if (m > 1) { mx /= m; mz /= m; }

    // Ataque
    const puede = (t) => g.estamina >= ATAQUES[t].costo && g.cdAtaque <= 0 && g.cdCombo <= 0 && !g.agotado;
    const alc = (t) => ATAQUES[t].alcance + 2 * CFG.RADIO - 0.2;
    const deFrente = Math.abs(difAngulo(Math.atan2(dx, dz), g.yaw)) < 0.5;
    if (g.enSuelo) {
      const cerca = Math.abs(r.y - g.y) < 1.0;
      if (d.ataque === 'pico' && dist < alc('pico') && cerca && deFrente && puede('pico')) e.atacar = 'pico';
      else if (d.ataque === 'garras' && dist < alc('garras') && cerca && deFrente && puede('garras')) e.atacar = 'garras';
      else if (d.ataque === 'salto_garras') {
        if (dist < 2.3 && cerca && deFrente && puede('garras')) e.atacar = 'garras';
        else if (dist < 8 && g.cdSalto <= 0 && g.estamina >= ATAQUES.garras_aire.costo + 5) {
          e.saltar = true; g.planAereo = true; mx = nx; mz = nz;
        }
      }
    } else if (g.planAereo) {
      mx = nx; mz = nz;
      if (dist < 2.7 && g.y > 0.7 && puede('garras_aire')) e.atacar = 'garras_aire';
      else if (g.vy < 1 && g.saltos < CFG.SALTOS_MAX && dist > 3.2) e.saltar = true;   // doble salto
    }

    // Al abrir un ataque desde cero, elige qué combo va a buscar si conecta.
    if (e.atacar === 'pico') { const a = this.rng(); g.planCombo = r.estado === 'bloqueo' ? 'LHL' : a < 0.45 ? 'LLLL' : a < 0.8 ? 'LLH' : 'LHL'; }
    else if (e.atacar === 'garras') g.planCombo = 'HHH';

    // Dash
    if (!e.atacar && dashListo) {
      if (d.dash === 'para_atacar' && d.movimiento === 'presionar' && dist > 4.2) e.dash = [nx, nz];
      else if (d.dash === 'para_escapar' && dist < 2.6 &&
               (r.ataque || g.estamina < 30 || d.movimiento === 'retroceder')) e.dash = escape();
    }
    e.mx = mx; e.mz = mz;
    return e;
  }

  // ───────────── Control manual: las teclas de una persona, con las mismas reglas ─────────────
  entradaHumana(g, r) {
    const e = ENTRADA_VACIA(), m = g.mando;
    if (m && g.estado === 'carga') { e.cargar = m.cargar; return e; }
    if (m && g.estado === 'recarga') { e.recargar = !!m.recargar; return e; }
    if (!m || g.estado === 'ko' || g.estado === 'aturdido' || g.estado === 'dash' || g.estado === 'habilidad') return e;
    if (g.estado === 'ataque') { e.atacar = m.ataque; return e; }   // se resuelve como encadenado en integrar
    e.mx = m.mx; e.mz = m.mz; e.bloquear = m.bloquear && !g.agotado;
    if (m.recargar && g.enSuelo) { e.recargar = true; return e; }
    if (g.agotado) { m.saltar = false; m.dash = false; m.habilidad = null; m.ataque = null; return e; }   // agotado: solo camina
    if (m.cargar) { e.cargar = true; return e; }
    if (m.saltar) { e.saltar = true; m.saltar = false; }
    if (m.dash) {
      m.dash = false;
      if (g.dashCd <= 0 && g.estamina >= CFG.DASH_COSTO && g.enSuelo) {
        const n = Math.hypot(m.mx, m.mz);
        const dx = r.x - g.x, dz = r.z - g.z, d = Math.hypot(dx, dz) || 1;
        e.dash = n > 0.1 ? [m.mx / n, m.mz / n] : [-dx / d, -dz / d];   // sin dirección: hacia atrás
      }
    }
    if (m.habilidad) {
      const op = m.habilidad, h = HABILIDADES[g.kit[op]];
      m.habilidad = null;
      const dist = Math.hypot(r.x - g.x, r.z - g.z);
      if (g.enSuelo && g.furia >= h.costo && g.cdHab[op] <= 0 && dist >= h.min && dist <= h.max) { e.habilidad = op; return e; }
    }
    if (m.ataque && g.cdAtaque <= 0 && g.cdCombo <= 0) {
      const tipo = g.enSuelo ? m.ataque : (m.ataque === 'garras' ? 'garras_aire' : null);
      if (tipo && g.estamina > 0) e.atacar = tipo;   // puede gastar lo último que le queda: después queda agotado
    }
    return e;
  }

  // Abre un ataque. Si viene encadenado dentro de la ventana, avanza la secuencia de combo
  // y, si la completa, lo convierte en el remate correspondiente.
  iniciarAtaque(g, r, base) {
    let tipo = base, remate = false, encadenado = false;
    if (base === 'pico' || base === 'garras') {
      const letra = base === 'pico' ? 'L' : 'H';
      let seq = g.combo.seq && this.t - g.combo.t < CFG.COMBO_VENTANA ? g.combo.seq + letra : letra;
      if (!PREFIJOS.has(seq)) seq = letra;
      encadenado = seq.length > 1;
      if (COMBOS[seq]) { tipo = COMBOS[seq]; remate = true; seq = ''; }
      g.combo = { seq, t: this.t };
    } else g.combo.seq = '';
    const def = ATAQUES[tipo];
    g.estado = 'ataque';
    g.ataque = { tipo, fase: 'prep', t: encadenado ? def.prep * CFG.COMBO_PREP : 0, golpeo: false, id: ++this.idAtaque, remate };
    this.gastar(g, def.costo);
    if (g.mando) g.mando.ataque = null;
    if (encadenado && g.enSuelo) {
      // Paso de persecución: un golpe encadenado se pega al rival aunque el anterior lo haya empujado.
      const dx = r.x - g.x, dz = r.z - g.z, d = Math.hypot(dx, dz) || 1;
      const falta = d - (2 * CFG.RADIO + def.alcance * 0.5);
      if (falta > 0 && d < 5.5) {
        const v = Math.min(22, (falta * 1.9) / Math.max(0.06, def.prep * (1 - CFG.COMBO_PREP)));
        g.vx = (dx / d) * v; g.vz = (dz / d) * v; g.yaw = Math.atan2(dx, dz);
      }
    }
    if (tipo === 'garras_aire') {
      const dx = r.x - g.x, dz = r.z - g.z, d = Math.hypot(dx, dz) || 1;
      g.vx = (dx / d) * 9; g.vz = (dz / d) * 9; g.vy = Math.min(g.vy, -5);
    }
    this.emitir('ataque', { de: g.id, ataque: tipo, remate });
  }

  // ───────────── Física y máquina de estados ─────────────
  integrar(g, r, dt) {
    const e = g.in;
    g.dashCd = Math.max(0, g.dashCd - dt);
    g.cdAtaque = Math.max(0, g.cdAtaque - dt);
    g.cdCombo = Math.max(0, g.cdCombo - dt);
    g.cdSalto = Math.max(0, g.cdSalto - dt);
    g.invul = Math.max(0, g.invul - dt);
    if (this.fase === 'pelea') for (const k in g.cdHab) g.cdHab[k] = Math.max(0, g.cdHab[k] - dt);
    const dx = r.x - g.x, dz = r.z - g.z;
    const dist = Math.hypot(dx, dz) || 1e-6;
    const nx = dx / dist, nz = dz / dist;

    let objX = 0, objZ = 0, acel = 6;

    if (g.quemadura > 0 && this.fase === 'pelea') {
      g.quemadura -= dt; g.vida = Math.max(1, g.vida - g.quemaDps * dt);
    }
    if (g.estado === 'habilidad') {
      this.actualizarHabilidad(g, r, dt);
      const rc0 = Math.hypot(g.x, g.z), lim0 = CFG.R - CFG.RADIO;
      if (rc0 > lim0) { g.x *= lim0 / rc0; g.z *= lim0 / rc0; }
      return;
    }

    // Cargando: quieto, gastando furia. Al soltar (o al agotarse) dispara según lo acumulado.
    if (g.estado !== 'carga') g.carga = null;
    else {
      const H = HABILIDADES[g.kit.carga], c = g.carga;
      if (e.cargar && g.furia > 0 && c.t < H.carga_max) {
        c.t += dt; g.furia = Math.max(0, g.furia - H.consumo * dt); c.nivel = Math.min(1, c.t / H.carga_max);
      } else if (c.nivel >= 0.2) {
        g.estado = 'habilidad'; g.cdHab.carga = H.cooldown;
        g.hab = { clave: g.kit.carga, fase: 'disparo', t: 0, id: ++this.idAtaque, peligro: true, golpeo: false, nivel: c.nivel, dx: Math.sin(g.yaw), dz: Math.cos(g.yaw) };
        this.emitir('habilidad', { de: g.id, clave: g.kit.carga, nombre: H.nombre, sinCorte: true });
        return;
      } else g.estado = 'libre';
    }

    if (g.estado === 'recarga') {
      // Recargando: quieto y con aura, repone estamina y furia. Cualquier golpe lo corta.
      if (!e.recargar || !g.enSuelo) g.estado = 'libre';
      else {
        g.estamina = Math.min(CFG.ESTAMINA, g.estamina + CFG.RECARGA_EST * g.perfil.aguante * dt);
        if (this.fase === 'pelea') this.sumarFuria(g, CFG.RECARGA_FURIA * dt);
        g.recargaT = (g.recargaT ?? 0) + dt;
      }
    } else if (g.estado === 'aturdido') {
      g.aturdidoT -= dt;
      if (g.aturdidoT <= 0) g.estado = 'libre';
    } else if (g.estado === 'dash') {
      g.dashT -= dt;
      g.vx = g.dashDir[0] * CFG.DASH_VEL; g.vz = g.dashDir[1] * CFG.DASH_VEL;
      if (g.dashT <= 0) { g.estado = 'libre'; g.vx *= 0.35; g.vz *= 0.35; }
    } else if (g.estado === 'ataque') {
      const at = g.ataque, def = ATAQUES[at.tipo];
      at.t += dt;
      if (at.fase === 'prep' && at.t >= def.prep) {
        at.fase = 'activo';
        if (def.impulso) { g.vx = Math.sin(g.yaw) * def.impulso; g.vz = Math.cos(g.yaw) * def.impulso; }
        this.emitir('tajo', { de: g.id, ataque: at.tipo });
      }
      const finActivo = at.tipo === 'garras_aire' ? (g.enSuelo || at.t >= def.prep + def.activo) : at.t >= def.prep + def.activo;
      if (at.fase === 'activo' && finActivo) {
        at.fase = 'recup'; at.t = def.prep + def.activo;
        if (!at.golpeo) this.emitir('fallo', { de: g.id, ataque: at.tipo });
      }
      const enRecup = at.fase === 'recup' ? at.t - def.prep - def.activo : -1;
      if (enRecup >= 0) g.combo.t = this.t;   // la ventana de combo cuenta desde que acaba el golpe
      if (at.remate && enRecup >= def.recup) g.cdCombo = CFG.COMBO_CD;
      if (enRecup >= 0.05 && e.atacar && !at.remate && at.tipo !== 'garras_aire' && g.enSuelo &&
          g.estamina > 0 && !g.agotado) {
        this.iniciarAtaque(g, r, e.atacar);   // cancela la recuperación con el siguiente golpe del combo
      } else if (enRecup >= def.recup) {
        g.estado = 'libre'; g.ataque = null; g.cdAtaque = 0.12;
      }
    }

    if (g.estado === 'libre' || g.estado === 'bloqueo') {
      g.estado = e.bloquear && g.enSuelo && g.estamina > 1 && !g.agotado ? 'bloqueo' : 'libre';
      if (e.recargar && g.enSuelo) {
        g.estado = 'recarga'; g.recargaT = 0;
        this.emitir('recarga', { de: g.id });
      } else if (g.agotado) {
        objX = e.mx * CFG.VEL_CAMINAR * g.perfil.velocidad; objZ = e.mz * CFG.VEL_CAMINAR * g.perfil.velocidad; acel = 10;
      } else if (e.cargar && g.enSuelo && g.cdHab.carga <= 0 && g.furia >= HABILIDADES[g.kit.carga].costo) {
        g.estado = 'carga'; g.carga = { t: 0, nivel: 0 };
        this.emitir('carga', { de: g.id });
      } else if (e.habilidad) {
        this.iniciarHabilidad(g, r, e.habilidad);
        return;
      } else if (e.dash && g.estado === 'libre') {
        g.estado = 'dash'; g.dashT = CFG.DASH_DUR; g.dashDir = e.dash; g.dashCd = CFG.DASH_CD;
        g.invul = CFG.DASH_INVUL; this.gastar(g, CFG.DASH_COSTO);
        this.emitir('dash', { de: g.id });
      } else if (e.atacar) {
        this.iniciarAtaque(g, r, e.atacar);
      } else {
        if (e.saltar && g.saltos < CFG.SALTOS_MAX) {
          g.vy = CFG.SALTO; g.saltos++; g.enSuelo = false;
          this.emitir('salto', { de: g.id, n: g.saltos });
        }
        const vel = (g.estado === 'bloqueo' ? CFG.VEL_BLOQUEO : e.caminar ? CFG.VEL_CAMINAR : CFG.VEL) * g.perfil.velocidad;
        objX = e.mx * vel; objZ = e.mz * vel; acel = g.enSuelo ? 14 : 4;
        g.corriendo = g.estado === 'libre' && g.enSuelo && !e.caminar && Math.hypot(e.mx, e.mz) > 0.3;
      }
    }

    if (g.estado !== 'dash' && !(g.estado === 'ataque' && g.ataque.tipo === 'garras_aire' && !g.enSuelo)) {
      const controla = g.estado === 'libre' || g.estado === 'bloqueo';
      const k = Math.min(1, (controla ? acel : (g.enSuelo ? 7 : 0.6)) * dt);
      g.vx += ((controla ? objX : 0) - g.vx) * k;
      g.vz += ((controla ? objZ : 0) - g.vz) * k;
    }

    // Orientación: siempre encara al rival; comprometido en un golpe gira lento.
    if (g.agotado && g.estamina >= CFG.AGOTADO_HASTA) { g.agotado = false; this.emitir('recuperado', { de: g.id }); }
    if (g.estado !== 'ko') {
      const giro = (g.estado === 'ataque' ? 2.5 : g.estado === 'aturdido' ? 1 : CFG.GIRO) * dt;
      const dif = difAngulo(Math.atan2(dx, dz), g.yaw);
      g.yaw += Math.max(-giro, Math.min(giro, dif));
    }

    if (!g.enSuelo) g.vy -= CFG.G * dt;
    g.x += g.vx * dt; g.y += g.vy * dt; g.z += g.vz * dt;
    if (g.y <= 0 && !g.enSuelo) {
      g.y = 0; g.vy = 0; g.enSuelo = true;
      if (g.saltos > 0) g.cdSalto = 1.0;
      g.saltos = 0; g.planAereo = false;
      this.emitir('aterriza', { de: g.id });
    }
    if (g.y < 0) g.y = 0;

    // Pared del coliseo
    const rc = Math.hypot(g.x, g.z);
    const lim = CFG.R - CFG.RADIO;
    if (rc > lim) {
      const ox = g.x / rc, oz = g.z / rc;
      g.x = ox * lim; g.z = oz * lim;
      const fuera = g.vx * ox + g.vz * oz;
      if (fuera > 0) {
        if (g.estado === 'aturdido' && fuera > 6.5 && this.fase === 'pelea') {
          g.vida = Math.max(1, g.vida - 4);
          g.aturdidoT += 0.25;
          g.vx -= 1.4 * fuera * ox; g.vz -= 1.4 * fuera * oz;
          this.emitir('pared', { de: g.id, dano: 4 });
        } else { g.vx -= fuera * ox; g.vz -= fuera * oz; }
      }
    }

    if (g.estado !== 'libre' || g.agotado) g.corriendo = false;
    if (g.estado === 'libre' && g.corriendo && this.fase === 'pelea') this.gastar(g, CFG.CORRER_COSTO * dt);
    else if (g.estado === 'libre') g.estamina = Math.min(CFG.ESTAMINA, g.estamina + CFG.REGEN * (g.agotado ? 0.6 : 1) * g.perfil.aguante * dt);
    else if (g.estado === 'bloqueo') g.estamina = Math.min(CFG.ESTAMINA, g.estamina + CFG.REGEN_BLOQUEO * g.perfil.aguante * dt);
  }

  separar(a, b) {
    if (Math.abs(a.y - b.y) > 1.0) return;
    const dx = b.x - a.x, dz = b.z - a.z;
    const d = Math.hypot(dx, dz) || 1e-6;
    const min = 2 * CFG.RADIO;
    if (d < min) {
      const p = (min - d) / 2, nx = dx / d, nz = dz / d;
      a.x -= nx * p; a.z -= nz * p; b.x += nx * p; b.z += nz * p;
    }
  }

  resolverGolpe(g, r) {
    const at = g.ataque;
    if (!at || at.fase !== 'activo' || at.golpeo || r.estado === 'ko' || r.estado === 'habilidad') return;
    const def = ATAQUES[at.tipo];
    const dx = r.x - g.x, dz = r.z - g.z;
    const dist = Math.hypot(dx, dz) || 1e-6;
    const dy = Math.abs(g.y - r.y);
    if (dist - 2 * CFG.RADIO > def.alcance) return;
    if (dy > (at.tipo === 'garras_aire' ? 1.7 : 1.1)) return;
    if (Math.abs(difAngulo(Math.atan2(dx, dz), g.yaw)) > def.arco) return;
    at.golpeo = true;
    const nx = dx / dist, nz = dz / dist;

    if (r.invul > 0) {
      r.stats.esquivados++;
      this.emitir('esquiva', { de: g.id, a: r.id, ataque: at.tipo });
      return;
    }
    const cubierto = r.estado === 'bloqueo' && Math.abs(difAngulo(Math.atan2(-dx, -dz), r.yaw)) < 1.3;
    if (cubierto) {
      const dano = Math.max(1, Math.round(def.dano * g.perfil.fuerza * def.chip));
      r.vida = Math.max(1, r.vida - dano);
      r.estamina -= def.drena ?? def.dano * 1.3;
      r.vx = nx * def.empuje * 0.4; r.vz = nz * def.empuje * 0.4;
      r.stats.bloqueados++;
      this.sumarFuria(r, 4); this.sumarFuria(g, 3);
      at.fase = 'recup'; at.t = def.prep + def.activo - 0.15;   // castigo: recuperación más larga
      g.vx *= 0.2; g.vz *= 0.2;
      if (r.estamina <= 0) {
        r.estamina = 0; r.agotado = true; r.estado = 'aturdido'; r.aturdidoT = 0.9; r.reflejo = null;
        this.emitir('guardia_rota', { de: g.id, a: r.id, ataque: at.tipo, dano });
      } else this.emitir('bloqueo', { de: g.id, a: r.id, ataque: at.tipo, dano });
      return;
    }
    const danoGolpe = Math.round(def.dano * g.perfil.fuerza);
    r.vida = Math.max(0, r.vida - danoGolpe);
    r.estado = 'aturdido'; r.aturdidoT = def.aturde;
    r.ataque = null; r.reflejo = null; r.planAereo = false; r.combo.seq = '';
    // Los golpes sueltos de un combo empujan poco para que el siguiente llegue; el remate sí manda lejos.
    const suelto = at.tipo === 'pico' || at.tipo === 'garras';
    const empuje = def.empuje * (suelto ? 0.45 : 1);
    r.vx = nx * empuje; r.vz = nz * empuje;
    const elevar = def.elevar ?? (at.tipo === 'pico' || at.tipo === 'finta' ? 0 : suelto ? 2.5 : 4.5);
    if (elevar) { r.vy = Math.max(r.vy, elevar); r.enSuelo = false; }
    g.stats.conectados++; r.stats.recibidos++;
    this.sumarFuria(g, danoGolpe * CFG.FURIA_GOLPEAR); this.sumarFuria(r, danoGolpe * CFG.FURIA_RECIBIR);
    // Racha: golpes seguidos sin que el rival llegue a recuperarse.
    g.racha = { n: this.t - g.racha.t < 1.3 ? g.racha.n + 1 : 1, t: this.t }; r.racha.n = 0;
    // Hit combo: a partir del segundo golpe seguido, cada golpe devuelve furia y estamina.
    const nCombo = Math.min(8, g.racha.n), bonoSP = nCombo >= 2 ? CFG.COMBO_BONO_SP * nCombo : 0, bonoSTA = nCombo >= 2 ? CFG.COMBO_BONO_STA * nCombo : 0;
    if (bonoSP) { this.sumarFuria(g, bonoSP); g.estamina = Math.min(CFG.ESTAMINA, g.estamina + bonoSTA); }
    this.emitir('golpe', { de: g.id, a: r.id, ataque: at.tipo, dano: danoGolpe, racha: g.racha.n, remate: at.remate, bonoSP, bonoSTA });
    if (r.vida <= 0) {
      r.estado = 'ko'; r.vy = 6; r.enSuelo = false;
      this.finRonda(g.id, 'ko');
    }
  }

  sumarFuria(g, n) { g.furia = Math.min(FURIA_MAX, g.furia + n); }

  // Gasta estamina; si se acaba, el gallo queda agotado.
  gastar(g, n) {
    g.estamina = Math.max(0, g.estamina - n);
    if (g.estamina <= 0 && !g.agotado) { g.agotado = true; this.emitir('agotado', { de: g.id }); }
  }

  // ───────────── Arena: peligros y eventos de caos ─────────────
  puntoAzar(cerca = null, disp = 2.5) {
    let x, z;
    if (cerca) { const a = this.rng() * 6.283, d = this.rng() * disp; x = cerca.x + Math.cos(a) * d; z = cerca.z + Math.sin(a) * d; }
    else { const a = this.rng() * 6.283, d = Math.sqrt(this.rng()) * (CFG.R - 1.5); x = Math.cos(a) * d; z = Math.sin(a) * d; }
    const rr = Math.hypot(x, z), lim = CFG.R - 1.2;
    return rr > lim ? [x * lim / rr, z * lim / rr] : [x, z];
  }

  peligro(tipo, x, z, extra = {}) {
    const A = ARENA[tipo], total = extra.dura ?? A.dura ?? A.mecha ?? A.aviso;
    const p = { id: ++this.idPeligro, tipo, x, z, radio: extra.radio ?? A.radio, t: total, total, de: extra.de ?? null };
    this.peligros.push(p);
    this.emitir('peligro', { id: p.id, clase: tipo, x, z, radio: p.radio, seg: total });
    return p;
  }

  // Deja un peligro para dentro de `en` segundos; `objetivo` (índice de gallo) lo apunta a donde esté entonces.
  programar(en, tipo, { objetivo = null, disp = 2.5, x = null, z = null, de = null } = {}) {
    this.programados.push({ en: this.t + en, tipo, objetivo, disp, x, z, de });
  }

  lanzarEvento(nombre, origen = '') {
    if (!EVENTOS[nombre] || this.fase !== 'pelea') return false;
    const azar = () => (this.rng() < 0.5 ? 0 : 1);
    switch (nombre) {
      case 'bomba': this.programar(0, 'bomba', { objetivo: azar() }); this.programar(0.3, 'bomba'); break;
      case 'bombardeo': for (let i = 0; i < 7; i++) this.programar(i * 0.35, 'bomba', i % 3 === 0 ? { objetivo: azar(), disp: 3.5 } : {}); break;
      case 'rayo': this.programar(0, 'rayo', { objetivo: 0, disp: 0.6 }); this.programar(0.25, 'rayo', { objetivo: 1, disp: 0.6 }); this.programar(0.5, 'rayo'); break;
      case 'tormenta': for (let i = 0; i < 12; i++) this.programar(i * 0.38, 'rayo', i % 2 ? { objetivo: azar(), disp: 1.6 } : {}); break;
      case 'meteoritos': for (let i = 0; i < 6; i++) this.programar(i * 0.55, 'meteoro', i % 2 ? { objetivo: azar(), disp: 2.2 } : {}); break;
      case 'incendio': for (let i = 0; i < 3; i++) this.programar(i * 0.2, 'fuego', i === 0 ? { objetivo: azar(), disp: 3 } : {}); break;
      case 'caos':
        for (let i = 0; i < 5; i++) { this.programar(i * 0.5, 'bomba'); this.programar(0.25 + i * 0.5, 'rayo', { objetivo: azar(), disp: 2 }); }
        for (let i = 0; i < 3; i++) this.programar(1 + i * 0.8, 'meteoro');
        break;
    }
    this.emitir('evento_arena', { nombre, titulo: EVENTOS[nombre], origen: String(origen).slice(0, 40) });
    return true;
  }

  actualizarArena(dt) {
    if (CFG.CAOS > 0 && !this.sinCaos) {   // sinCaos: la sala se creó con los eventos automáticos apagados
      this.caosT -= dt * CFG.CAOS;
      if (this.caosT <= 0) {
        this.caosT = CFG.CAOS_INTERVALO * (0.7 + this.rng() * 0.6);
        this.lanzarEvento(CAOS_AL_AZAR[(this.rng() * CAOS_AL_AZAR.length) | 0]);
      }
    }
    for (let i = this.programados.length - 1; i >= 0; i--) {
      const q = this.programados[i];
      if (q.en > this.t) continue;
      this.programados.splice(i, 1);
      const [x, z] = q.x !== null ? [q.x, q.z] : this.puntoAzar(q.objetivo !== null ? this.gallos[q.objetivo] : null, q.disp);
      this.peligro(q.tipo, x, z, { de: q.de });
    }
    for (let i = this.peligros.length - 1; i >= 0; i--) {
      const p = this.peligros[i], A = ARENA[p.tipo];
      p.t -= dt;
      if (p.tipo === 'fuego') {
        for (const g of this.gallos) {
          if (g.id === p.de || g.estado === 'ko' || g.y > 0.8 || Math.hypot(g.x - p.x, g.z - p.z) > p.radio) continue;
          g.quemadura = Math.max(g.quemadura, 0.5); g.quemaDps = A.dps;
        }
      } else if (p.t <= 0) this.detonar(p, A);
      if (p.t <= 0) this.peligros.splice(i, 1);
    }
  }

  detonar(p, A) {
    this.emitir('explosion', { id: p.id, clase: p.tipo, x: p.x, z: p.z, radio: p.radio });
    if (A.deja_fuego) this.peligro('fuego', p.x, p.z, { dura: A.deja_fuego, radio: p.radio * 0.75, de: p.de });
    for (const g of this.gallos) {
      if (this.fase !== 'pelea') return;
      const d = Math.hypot(g.x - p.x, g.z - p.z);
      if (g.id === p.de || g.estado === 'ko' || g.estado === 'habilidad' || d > p.radio + CFG.RADIO * 0.5 || g.y > 2.6) continue;
      if (g.invul > 0) { g.stats.esquivados++; this.emitir('esquiva', { de: -1, a: g.id, ataque: p.tipo }); continue; }
      const nx = d > 0.05 ? (g.x - p.x) / d : Math.sin(g.yaw + 3.14), nz = d > 0.05 ? (g.z - p.z) / d : Math.cos(g.yaw + 3.14);
      let dano = Math.round(A.dano * (1 - 0.4 * Math.min(1, d / p.radio)));
      if (g.estado === 'bloqueo') {
        dano = Math.max(1, Math.round(dano * 0.5));
        g.vida = Math.max(1, g.vida - dano); this.gastar(g, 25);
        g.vx = nx * A.empuje * 0.5; g.vz = nz * A.empuje * 0.5;
        this.emitir('golpe_arena', { a: g.id, clase: p.tipo, dano, bloqueado: true });
        continue;
      }
      g.vida = Math.max(0, g.vida - dano);
      g.estado = 'aturdido'; g.aturdidoT = A.aturde;
      g.ataque = null; g.reflejo = null; g.planAereo = false; g.combo.seq = ''; g.carga = null;
      g.vx = nx * A.empuje; g.vz = nz * A.empuje;
      if (A.elevar) { g.vy = Math.max(g.vy, A.elevar); g.enSuelo = false; }
      g.stats.recibidos++;
      this.sumarFuria(g, dano * CFG.FURIA_RECIBIR);
      this.emitir('golpe_arena', { a: g.id, clase: p.tipo, dano });
      if (g.vida <= 0) { g.estado = 'ko'; g.vy = 7; g.enSuelo = false; this.finRonda(1 - g.id, 'ko'); }
    }
  }

  // ───────────── Habilidades ─────────────
  iniciarHabilidad(g, r, opcion) {
    const clave = g.kit[opcion];
    g.furia -= HABILIDADES[clave].costo;
    g.cdHab[opcion] = HABILIDADES[clave].cooldown;
    if (opcion === 'trance') {          // no ocupa al gallo: activa el trance y sigue peleando
      g.trance = HABILIDADES[clave].duracion;
      this.congelar = 0.8;
      this.emitir('habilidad', { de: g.id, clave, nombre: HABILIDADES[clave].nombre, trance: true });
      return;
    }
    g.estado = 'habilidad';
    g.hab = { clave, fase: 'carga', t: 0, id: ++this.idAtaque, peligro: false, golpeo: false, n: 0, tx: r.x, tz: r.z, radio: 0 };
    g.vx = 0; g.vz = 0; g.reflejo = null; g.planAereo = false; g.ataque = null;
    this.congelar = 0.95;   // la simulación se detiene mientras el visor muestra el corte
    this.emitir('habilidad', { de: g.id, clave, nombre: HABILIDADES[clave].nombre });
  }

  // Golpe de una habilidad sobre r. Devuelve true si conectó (aunque fuera bloqueado).
  impactoHabilidad(g, r, { nx, nz, quema = 0, elevar = 0, base }) {
    const H = HABILIDADES[g.hab.clave], { empuje, aturde, drenaje } = H;
    const dano = Math.round((base ?? H.dano) * g.perfil.fuerza);
    if (this.fase !== 'pelea' || r.estado === 'ko' || r.estado === 'habilidad') return false;
    const clave = g.hab.clave;
    if (r.invul > 0) {
      r.stats.esquivados++;
      this.emitir('esquiva', { de: g.id, a: r.id, ataque: clave });
      return false;
    }
    // Si le cae encima (Meteoro) no hay "frente": la guardia cuenta igual.
    const encima = Math.hypot(g.x - r.x, g.z - r.z) < 1.3;
    const guardia = r.estado === 'bloqueo' && (encima || Math.abs(difAngulo(Math.atan2(g.x - r.x, g.z - r.z), r.yaw)) < 1.3);
    // Las definitivas atraviesan el escudo.
    if (guardia && H.imbloqueable) this.emitir('escudo_roto', { de: g.id, a: r.id });
    const cubierto = guardia && !H.imbloqueable;
    if (cubierto) {
      const reducido = Math.round(dano * 0.45);
      r.vida = Math.max(1, r.vida - reducido);
      r.estamina -= drenaje;
      r.vx = nx * empuje * 0.5; r.vz = nz * empuje * 0.5;
      r.stats.bloqueados++; this.sumarFuria(r, reducido);
      if (r.estamina <= 0) {
        r.estamina = 0; r.agotado = true; r.estado = 'aturdido'; r.aturdidoT = 0.9; r.reflejo = null;
        this.emitir('guardia_rota', { de: g.id, a: r.id, ataque: clave, dano: reducido });
      } else this.emitir('bloqueo', { de: g.id, a: r.id, ataque: clave, dano: reducido });
      return true;
    }
    r.vida = Math.max(0, r.vida - dano);
    r.estado = 'aturdido'; r.aturdidoT = aturde;
    r.ataque = null; r.reflejo = null; r.planAereo = false;
    r.vx = nx * empuje; r.vz = nz * empuje;
    if (elevar) { r.vy = Math.max(r.vy, elevar); r.enSuelo = false; }
    if (quema) { r.quemadura = quema; r.quemaDps = H.quema_dps; }
    g.stats.conectados++; r.stats.recibidos++;
    this.sumarFuria(r, dano * CFG.FURIA_RECIBIR);
    this.emitir('golpe', { de: g.id, a: r.id, ataque: clave, dano, especial: true });
    if (r.vida <= 0) {
      r.estado = 'ko'; r.vy = 7; r.enSuelo = false;
      this.finRonda(g.id, 'ko');
    }
    return true;
  }

  actualizarHabilidad(g, r, dt) {
    const h = g.hab, H = HABILIDADES[h.clave];
    h.t += dt;
    const dx = r.x - g.x, dz = r.z - g.z;
    const dist = Math.hypot(dx, dz) || 1e-6;
    const nx = dx / dist, nz = dz / dist;
    const terminar = (recup) => { h.fase = 'recup'; h.t = 0; h.recup = recup; h.peligro = false; };
    const impacto = (x, z) => this.emitir('hab_impacto', { de: g.id, clave: h.clave, x, z });

    if (h.fase === 'recup') {
      if (h.t >= h.recup) { g.estado = 'libre'; g.hab = null; g.cdAtaque = 0.2; }
      return;
    }
    switch (h.clave) {
      case 'espuelas_fuego':
        if (h.fase === 'carga') {
          g.yaw = Math.atan2(dx, dz);
          if (h.t >= 0.35) { h.fase = 'embestida'; h.t = 0; h.peligro = true; h.dx = nx; h.dz = nz; }
        } else {
          g.x += h.dx * H.velocidad * dt; g.z += h.dz * H.velocidad * dt;
          if (!h.golpeo && dist < 1.9 && Math.abs(r.y - g.y) < 1.3) {
            h.golpeo = true;
            if (this.impactoHabilidad(g, r, { nx: h.dx, nz: h.dz, quema: H.quema_seg, elevar: 4 })) {
              impacto(r.x, r.z); terminar(0.35); break;
            }
          }
          if (h.t >= 0.5 || Math.hypot(g.x, g.z) > CFG.R - CFG.RADIO - 0.05) terminar(0.45);
        }
        break;

      case 'meteoro':
        if (h.fase === 'carga') {             // ascenso: sigue al rival con la mira
          const k = Math.min(1, h.t / 0.5);
          g.y = 9 * (1 - (1 - k) * (1 - k)); g.enSuelo = false;
          h.tx = r.x; h.tz = r.z;
          if (k >= 1) { h.fase = 'caida'; h.t = 0; h.peligro = true; h.sx = g.x; h.sz = g.z; }
        } else {                              // caída sobre el punto ya fijado
          const k = Math.min(1, h.t / 0.4);
          g.x = mezclar(h.sx, h.tx, k); g.z = mezclar(h.sz, h.tz, k); g.y = 9 * (1 - k * k);
          if (k >= 1) {
            g.y = 0; g.vy = 0; g.enSuelo = true; g.saltos = 0;
            impacto(g.x, g.z);
            const d2 = Math.hypot(r.x - g.x, r.z - g.z);
            if (d2 < H.radio && r.y < 1.6) {
              const ux = d2 > 0.05 ? (r.x - g.x) / d2 : 1, uz = d2 > 0.05 ? (r.z - g.z) / d2 : 0;
              this.impactoHabilidad(g, r, { nx: ux, nz: uz, elevar: 7 });
            }
            // Caos: el cráter queda ardiendo y caen más meteoritos alrededor.
            if (this.fase === 'pelea') {
              this.peligro('fuego', g.x, g.z, { dura: 4, de: g.id });
              for (let i = 0; i < 4; i++) this.programar(0.25 + i * 0.3, 'meteoro', i < 2 ? { objetivo: r.id, disp: 3, de: g.id } : { de: g.id });
            }
            terminar(0.5);
          }
        }
        break;

      case 'paso_relampago':
        if (h.fase === 'carga') {
          if (h.t >= 0.25) {
            let bx = r.x - Math.sin(r.yaw) * 1.5, bz = r.z - Math.cos(r.yaw) * 1.5;
            const rb = Math.hypot(bx, bz), lim = CFG.R - CFG.RADIO - 0.1;
            if (rb > lim) { bx *= lim / rb; bz *= lim / rb; }
            this.emitir('hab_teleport', { de: g.id, x0: g.x, z0: g.z, x1: bx, z1: bz });
            g.x = bx; g.z = bz; g.px = bx; g.pz = bz;
            g.yaw = Math.atan2(r.x - bx, r.z - bz);
            h.fase = 'rafaga'; h.t = 0; h.peligro = true;
          }
        } else {
          g.yaw = Math.atan2(dx, dz);
          if (dist > 1.5) { g.x += nx * 9 * dt; g.z += nz * 9 * dt; }
          if (h.t >= 0.1 + h.n * 0.13) {
            h.n++;
            if (dist < 2.6 && Math.abs(r.y - g.y) < 1.3) {
              this.impactoHabilidad(g, r, { nx, nz });
            }
            if (h.n >= H.golpes) terminar(0.3);
          }
        }
        break;

      case 'rayo_cargado':
        if (h.t >= 0.15) {   // un instante de aviso y sale el rayo, recto hacia donde apuntaba al soltar
          const largo = dx * h.dx + dz * h.dz, lado = Math.abs(dx * h.dz - dz * h.dx);
          const fin = Math.min(H.alcance, CFG.R * 2);
          this.emitir('rayo', { de: g.id, nivel: h.nivel, x0: g.x, z0: g.z, x1: g.x + h.dx * fin, z1: g.z + h.dz * fin });
          if (largo > 0 && largo < H.alcance && lado < H.ancho * (0.6 + h.nivel * 0.6) + CFG.RADIO && r.y < 2.2) {
            this.impactoHabilidad(g, r, { nx: h.dx, nz: h.dz, elevar: 3 + h.nivel * 4, base: H.dano_min + (H.dano_max - H.dano_min) * h.nivel });
          }
          terminar(0.35);
        }
        break;

      case 'tormenta_plumas':
        if (h.fase === 'carga') {
          g.yaw += 18 * dt;
          if (h.t >= 0.4) {
            h.fase = 'onda'; h.t = 0; h.peligro = true; h.radio = 0;
            // Caos: la tormenta trae rayos por toda la arena.
            for (let i = 0; i < 7; i++) this.programar(0.15 + i * 0.25, 'rayo', i % 2 ? { objetivo: r.id, disp: 2, de: g.id } : { de: g.id });
          }
        } else {
          g.yaw += 26 * dt;
          h.radio = h.t * 10;
          if (!h.golpeo && Math.abs(h.radio - dist) < 0.7 && r.y < 0.9) {
            h.golpeo = true;
            this.impactoHabilidad(g, r, { nx, nz, elevar: 5 });
          }
          if (h.radio >= H.radio) terminar(0.4);
        }
        break;
    }
  }
}
