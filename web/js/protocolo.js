// Contrato entre el árbitro y los agentes. Lo único que cruza la frontera es:
//   árbitro → agente : una observación (solo lo que ese gallo percibe)
//   agente → árbitro : una decisión con este esquema cerrado
import { CFG, ATAQUES, HABILIDADES, ARENA, NOMBRE_ATAQUE, difAngulo } from './sim.js';

export const OPCIONES = {
  movimiento: ['presionar', 'retroceder', 'rodear_izquierda', 'rodear_derecha', 'mantener_distancia', 'al_centro'],
  ataque: ['pico', 'garras', 'salto_garras', 'ninguno'],
  defensa: ['bloquear', 'esquivar', 'saltar', 'contraatacar', 'ninguna'],
  dash: ['para_atacar', 'para_escapar', 'no'],
  habilidad: ['ninguna', 'basica', 'definitiva', 'trance', 'carga'],
};

export const ESQUEMA = {
  type: 'object',
  properties: {
    pensamiento: { type: 'string', description: 'Una frase corta: qué ves y por qué eliges esto.' },
    movimiento: { type: 'string', enum: OPCIONES.movimiento },
    ataque: { type: 'string', enum: OPCIONES.ataque },
    defensa: { type: 'string', enum: OPCIONES.defensa },
    dash: { type: 'string', enum: OPCIONES.dash },
    habilidad: { type: 'string', enum: OPCIONES.habilidad },
    nota: { type: 'string', description: 'Memoria privada para tu próxima decisión (patrones del rival, plan).' },
  },
  required: ['pensamiento', 'movimiento', 'ataque', 'defensa', 'dash', 'habilidad', 'nota'],
  additionalProperties: false,
};

// El árbitro no confía en nada de lo que llega: o encaja en el esquema o se descarta.
export function validarDecision(d) {
  if (!d || typeof d !== 'object') return null;
  for (const k of Object.keys(OPCIONES)) if (!OPCIONES[k].includes(d[k])) return null;
  return {
    movimiento: d.movimiento, ataque: d.ataque, defensa: d.defensa, dash: d.dash, habilidad: d.habilidad,
    pensamiento: typeof d.pensamiento === 'string' ? d.pensamiento.slice(0, 180) : '',
  };
}

const r1 = (n) => Math.round(n * 10) / 10;
const nivel = (e) => (e > 60 ? 'alta' : e > 25 ? 'media' : 'baja');
const estadoTexto = (g) => (g.estado === 'ataque' ? `atacando_${g.ataque.tipo}_${g.ataque.fase}`
  : g.estado === 'habilidad' ? `habilidad_${g.hab.clave}_${g.hab.fase}` : g.estado);
const RANURAS = ['basica', 'definitiva', 'trance', 'carga'];
const kit = (g) => RANURAS.map((k) => {
  const h = HABILIDADES[g.kit[k]];
  const recarga = Math.round(g.cdHab[k] * 10) / 10;
  return { opcion: k, nombre: h.nombre, costo: h.costo, recarga_restante: recarga, lista: g.furia >= h.costo && recarga <= 0 };
});

// Los números vigentes del balance viajan en cada observación: así el agente
// decide con las reglas reales aunque se cambien en mitad de una pelea.
const reglasDe = (g, r) => ({
  ataques: Object.fromEntries(Object.entries(ATAQUES).filter(([k]) => ['pico', 'garras', 'garras_aire'].includes(k)).map(([k, a]) => [k === 'garras_aire' ? 'salto_garras' : k,
    { dano: a.dano, preparacion_s: a.prep, estamina: a.costo }])),
  dash: { estamina: CFG.DASH_COSTO, recarga_s: CFG.DASH_CD },
  estamina: { correr_por_segundo: CFG.CORRER_COSTO, agotado_hasta: CFG.AGOTADO_HASTA, nota: 'Golpear y correr gastan estamina. En cero quedas agotado: solo caminas hasta recuperarte. Lejos del rival tu gallo recarga solo (quieto, vulnerable) y repone estamina y furia.' },
  combo: { furia_por_golpe: CFG.COMBO_BONO_SP, estamina_por_golpe: CFG.COMBO_BONO_STA },
  mis_habilidades: RANURAS.map((k) => {
    const { nombre, costo, cooldown, dano, dano_max, duracion, imbloqueable } = HABILIDADES[g.kit[k]];
    return { opcion: k, nombre, furia: costo, recarga_s: cooldown, dano: dano ?? dano_max, duracion_s: duracion, imbloqueable: !!imbloqueable };
  }),
  habilidades_del_rival: RANURAS.map((k) => {
    const { nombre, costo, cooldown, dano, dano_max, duracion, imbloqueable } = HABILIDADES[r.kit[k]];
    return { nombre, furia: costo, recarga_s: cooldown, dano: dano ?? dano_max, duracion_s: duracion, imbloqueable: !!imbloqueable };
  }),
  mis_atributos: { ...g.perfil }, atributos_del_rival: { ...r.perfil },
});

export function observar(sim, i, bitacora) {
  const g = sim.gallos[i], r = sim.gallos[1 - i];
  const dx = r.x - g.x, dz = r.z - g.z;
  const dist = Math.hypot(dx, dz) || 1e-6;
  const cierre = -((r.vx - g.vx) * dx + (r.vz - g.vz) * dz) / dist;
  const pared = (q) => r1(CFG.R - CFG.RADIO - Math.hypot(q.x, q.z));
  return {
    ronda: sim.ronda,
    tiempo_restante: Math.ceil(sim.tiempo),
    marcador: { yo: sim.marcador[i], rival: sim.marcador[1 - i] },
    arena: { forma: 'circular', radio: CFG.R, centro: [0, 0] },
    reglas: reglasDe(g, r),
    yo: {
      pos: [r1(g.x), r1(g.y), r1(g.z)], vida: Math.round(g.vida), vida_maxima: g.vidaMax, estamina: Math.round(g.estamina),
      estado: estadoTexto(g), en_el_aire: !g.enSuelo, saltos_disponibles: CFG.SALTOS_MAX - g.saltos,
      dash_listo: g.dashCd <= 0 && g.estamina >= CFG.DASH_COSTO, distancia_a_pared: pared(g),
      en_trance: g.trance > 0, ralentizado: r.trance > 0,
      furia: Math.round(g.furia), habilidades: kit(g), ardiendo: g.quemadura > 0, agotado: g.agotado, recargando: g.estado === 'recarga',
    },
    peligros_de_arena: sim.peligros.filter((p) => p.de !== i).map((p) => ({
      tipo: p.tipo, pos: [r1(p.x), r1(p.z)], radio: r1(p.radio), segundos: r1(p.t), mi_distancia: r1(Math.hypot(g.x - p.x, g.z - p.z)),
    })),
    rival: {
      pos: [r1(r.x), r1(r.y), r1(r.z)], vida: Math.round(r.vida), vida_maxima: r.vidaMax, estamina: nivel(r.estamina),
      estado: estadoTexto(r), en_el_aire: !r.enSuelo, distancia: r1(dist),
      angulo_relativo: Math.round(difAngulo(Math.atan2(dx, dz), g.yaw) * 57.3),
      velocidad_de_acercamiento: r1(cierre), distancia_a_pared: pared(r),
      agotado: r.agotado, recargando: r.estado === 'recarga',
      furia: Math.round(r.furia), habilidades_listas: kit(r).filter((h) => h.lista).map((h) => h.nombre),
    },
    balance: { ...g.stats },
    eventos_recientes: bitacora.slice(-8).map((b) => `hace ${r1(sim.t - b.t)}s: ${b.texto}`),
  };
}

const NOMBRE = NOMBRE_ATAQUE;

// Texto de un evento desde el punto de vista del gallo i (o null si no le incumbe).
export function describirEvento(ev, i) {
  const mio = ev.de === i, n = NOMBRE[ev.ataque] ?? HABILIDADES[ev.ataque]?.nombre;
  switch (ev.tipo) {
    case 'golpe': return mio ? `Conectaste ${n} (-${ev.dano} al rival)` : `Recibiste ${n} (-${ev.dano})`;
    case 'bloqueo': return mio ? `El rival bloqueó tu ${n}` : `Bloqueaste su ${n}`;
    case 'guardia_rota': return mio ? `Rompiste su guardia con ${n}: está aturdido` : `Te rompieron la guardia (sin estamina)`;
    case 'esquiva': if (ev.de < 0) return ev.a === i ? 'Esquivaste un peligro de la arena' : null; return mio ? `El rival esquivó tu ${n} con dash` : `Esquivaste su ${n} con dash`;
    case 'fallo': return mio ? `Tu ${n} no alcanzó` : `El rival falló ${n}`;
    case 'pared': return mio ? 'Te estrellaron contra la pared (-4)' : 'Estrellaste al rival contra la pared';
    case 'salto': return mio ? null : (ev.n === 2 ? 'El rival hizo doble salto' : 'El rival saltó');
    case 'dash': return mio ? null : 'El rival hizo dash';
    case 'habilidad': return mio ? `Activaste ${ev.nombre}` : `El rival activó ${ev.nombre}`;
    case 'golpe_arena': return ev.a === i ? `Te alcanzó nombre de la arena (-)` : `Al rival lo alcanzó nombre de la arena`;
    case 'evento_arena': return `Evento de arena: . Sal de las marcas del suelo.`;
    case 'agotado': return mio ? 'Te quedaste sin estamina: estás agotado' : 'El rival está agotado: no puede atacar ni bloquear';
    case 'recarga': return mio ? null : 'El rival se puso a recargar (está quieto y vulnerable)';
    case 'ronda': return `Empieza la ronda ${ev.ronda}`;
    case 'fin_ronda':
      return ev.ganador === null ? 'Ronda empatada' : (ev.ganador === i ? `Ganaste la ronda (${ev.motivo})` : `Perdiste la ronda (${ev.motivo})`);
    default: return null;
  }
}
