// Contract between the referee and the agents. The only things that cross the border are:
//   referee → agent : an observation (only what that rooster perceives)
//   agent → referee : a decision with this closed schema
import { CFG, ATTACKS, ABILITIES, ARENA, ATTACK_NAME, angleDiff } from './sim.js';

export const OPTIONS = {
  movement: ['pressure', 'retreat', 'circle_left', 'circle_right', 'keep_distance', 'to_center'],
  attack: ['peck', 'claws', 'jump_claws', 'no_attack'],
  defense: ['block', 'dodge', 'jump', 'counter', 'none'],
  dash: ['to_attack', 'to_escape', 'no'],
  ability: ['none', 'basic', 'ultimate', 'trance', 'charge'],
};

export const SCHEMA = {
  type: 'object',
  properties: {
    thought: { type: 'string', description: 'Una frase corta: qué ves y por qué eliges esto.' },
    movement: { type: 'string', enum: OPTIONS.movement },
    attack: { type: 'string', enum: OPTIONS.attack },
    defense: { type: 'string', enum: OPTIONS.defense },
    dash: { type: 'string', enum: OPTIONS.dash },
    ability: { type: 'string', enum: OPTIONS.ability },
    note: { type: 'string', description: 'Memoria privada para tu próxima decisión (patrones del rival, plan).' },
  },
  required: ['thought', 'movement', 'attack', 'defense', 'dash', 'ability', 'note'],
  additionalProperties: false,
};

// The referee trusts nothing that arrives: either it fits the schema or it is discarded.
export function validateDecision(d) {
  if (!d || typeof d !== 'object') return null;
  for (const k of Object.keys(OPTIONS)) if (!OPTIONS[k].includes(d[k])) return null;
  return {
    movement: d.movement, attack: d.attack, defense: d.defense, dash: d.dash, ability: d.ability,
    thought: typeof d.thought === 'string' ? d.thought.slice(0, 180) : '',
  };
}

const r1 = (n) => Math.round(n * 10) / 10;
const level = (e) => (e > 60 ? 'high' : e > 25 ? 'medium' : 'low');
const stateText = (g) => (g.state === 'attack' ? `attacking_${g.attack.type}_${g.attack.phase}`
  : g.state === 'ability' ? `ability_${g.ability.key}_${g.ability.phase}` : g.state);
const SLOTS = ['basic', 'ultimate', 'trance', 'charge'];
const kit = (g) => SLOTS.map((k) => {
  const h = ABILITIES[g.kit[k]];
  const cd = Math.round(g.abilityCd[k] * 10) / 10;
  return { option: k, name: h.name, cost: h.cost, cooldown_left: cd, ready: g.rage >= h.cost && cd <= 0 };
});

// The current balance numbers travel in every observation: that way the agent
// decides with the real rules even if they are changed in the middle of a fight.
const rulesFor = (g, r) => ({
  attacks: Object.fromEntries(Object.entries(ATTACKS).filter(([k]) => ['peck', 'claws', 'air_claws'].includes(k)).map(([k, a]) => [k === 'air_claws' ? 'jump_claws' : k,
    { damage: a.damage, windup_s: a.prep, stamina: a.cost }])),
  dash: { stamina: CFG.DASH_COST, cooldown_s: CFG.DASH_CD },
  stamina: { run_per_second: CFG.RUN_COST, exhausted_until: CFG.EXHAUSTED_UNTIL, note: 'Golpear y correr gastan estamina. En cero quedas agotado: solo caminas hasta recuperarte. Lejos del rival tu gallo recarga solo (quieto, vulnerable) y repone estamina y furia.' },
  combo: { rage_per_hit: CFG.COMBO_BONUS_SP, stamina_per_hit: CFG.COMBO_BONUS_STA },
  my_abilities: SLOTS.map((k) => {
    const { name, cost, cooldown, damage, damage_max, duration, unblockable } = ABILITIES[g.kit[k]];
    return { option: k, name, rage: cost, cooldown_s: cooldown, damage: damage ?? damage_max, duration_s: duration, unblockable: !!unblockable };
  }),
  rival_abilities: SLOTS.map((k) => {
    const { name, cost, cooldown, damage, damage_max, duration, unblockable } = ABILITIES[r.kit[k]];
    return { name, rage: cost, cooldown_s: cooldown, damage: damage ?? damage_max, duration_s: duration, unblockable: !!unblockable };
  }),
  my_attributes: { ...g.profile }, rival_attributes: { ...r.profile },
});

export function observe(sim, i, log) {
  const g = sim.roosters[i], r = sim.roosters[1 - i];
  const dx = r.x - g.x, dz = r.z - g.z;
  const dist = Math.hypot(dx, dz) || 1e-6;
  const closing = -((r.vx - g.vx) * dx + (r.vz - g.vz) * dz) / dist;
  const wall = (q) => r1(CFG.R - CFG.RADIUS - Math.hypot(q.x, q.z));
  return {
    round: sim.round,
    time_left: Math.ceil(sim.time),
    score: { me: sim.score[i], rival: sim.score[1 - i] },
    arena: { shape: 'circular', radius: CFG.R, center: [0, 0] },
    rules: rulesFor(g, r),
    me: {
      pos: [r1(g.x), r1(g.y), r1(g.z)], health: Math.round(g.health), max_health: g.healthMax, stamina: Math.round(g.stamina),
      state: stateText(g), airborne: !g.onGround, jumps_left: CFG.MAX_JUMPS - g.jumps,
      dash_ready: g.dashCd <= 0 && g.stamina >= CFG.DASH_COST, wall_distance: wall(g),
      in_trance: g.trance > 0, slowed: r.trance > 0,
      rage: Math.round(g.rage), abilities: kit(g), burning: g.burn > 0, exhausted: g.exhausted, recharging: g.state === 'recharge',
    },
    arena_hazards: sim.hazards.filter((p) => p.from !== i).map((p) => ({
      type: p.type, pos: [r1(p.x), r1(p.z)], radius: r1(p.radius), seconds: r1(p.t), my_distance: r1(Math.hypot(g.x - p.x, g.z - p.z)),
    })),
    rival: {
      pos: [r1(r.x), r1(r.y), r1(r.z)], health: Math.round(r.health), max_health: r.healthMax, stamina: level(r.stamina),
      state: stateText(r), airborne: !r.onGround, distance: r1(dist),
      relative_angle: Math.round(angleDiff(Math.atan2(dx, dz), g.yaw) * 57.3),
      closing_speed: r1(closing), wall_distance: wall(r),
      exhausted: r.exhausted, recharging: r.state === 'recharge',
      rage: Math.round(r.rage), ready_abilities: kit(r).filter((h) => h.ready).map((h) => h.name),
    },
    balance: { ...g.stats },
    recent_events: log.slice(-8).map((b) => `hace ${r1(sim.t - b.t)}s: ${b.text}`),
  };
}

const NAME = ATTACK_NAME;

// Text of an event from the point of view of rooster i (or null if it does not concern it).
export function describeEvent(ev, i) {
  const mine = ev.from === i, n = NAME[ev.attack] ?? ABILITIES[ev.attack]?.name;
  switch (ev.type) {
    case 'hit': return mine ? `Conectaste ${n} (-${ev.damage} al rival)` : `Recibiste ${n} (-${ev.damage})`;
    case 'block': return mine ? `El rival bloqueó tu ${n}` : `Bloqueaste su ${n}`;
    case 'guard_break': return mine ? `Rompiste su guardia con ${n}: está aturdido` : `Te rompieron la guardia (sin estamina)`;
    case 'dodge': if (ev.from < 0) return ev.a === i ? 'Esquivaste un peligro de la arena' : null; return mine ? `El rival esquivó tu ${n} con dash` : `Esquivaste su ${n} con dash`;
    case 'miss': return mine ? `Tu ${n} no alcanzó` : `El rival falló ${n}`;
    case 'wall': return mine ? 'Te estrellaron contra la pared (-4)' : 'Estrellaste al rival contra la pared';
    case 'jump': return mine ? null : (ev.n === 2 ? 'El rival hizo doble salto' : 'El rival saltó');
    case 'dash': return mine ? null : 'El rival hizo dash';
    case 'ability': return mine ? `Activaste ${ev.name}` : `El rival activó ${ev.name}`;
    case 'arena_hit': return ev.a === i ? `Te alcanzó nombre de la arena (-)` : `Al rival lo alcanzó nombre de la arena`;
    case 'arena_event': return `Evento de arena: . Sal de las marcas del suelo.`;
    case 'exhausted': return mine ? 'Te quedaste sin estamina: estás agotado' : 'El rival está agotado: no puede atacar ni bloquear';
    case 'recharge': return mine ? null : 'El rival se puso a recargar (está quieto y vulnerable)';
    case 'round': return `Empieza la ronda ${ev.round}`;
    case 'round_end':
      return ev.winner === null ? 'Ronda empatada' : (ev.winner === i ? `Ganaste la ronda (${ev.reason})` : `Perdiste la ronda (${ev.reason})`);
    default: return null;
  }
}
