// Fight simulation. It is the sole owner of the truth: positions, health,
// stamina and hits. It knows nothing about graphics or AI: it only reads the latest
// validated `decision` of each rooster and executes it tick by tick.

export const CFG = {
  R: 11,               // arena radius (m)
  RADIUS: 0.55,         // radius of a rooster's body
  DT: 1 / 30,          // fixed step
  G: 28,
  SPEED: 4.4, BLOCK_SPEED: 1.6, TURN_RATE: 10,
  JUMP: 10.5, MAX_JUMPS: 2,
  DASH_SPEED: 17, DASH_DUR: 0.22, DASH_CD: 1.4, DASH_COST: 22, DASH_INVUL: 0.16,
  HEALTH: 100, STAMINA: 100, REGEN: 12, BLOCK_REGEN: 5,
  // Stamina: running spends it; at zero the rooster is exhausted (walks only) until it
  // recovers EXHAUSTED_UNTIL. Recharging (still, with an aura) restores stamina and rage per second.
  WALK_SPEED: 2.1, RUN_COST: 6, EXHAUSTED_UNTIL: 40, RECHARGE_STAMINA: 55, RECHARGE_RAGE: 13,
  // Hit combo: every hit of a streak gives back rage (SP) and stamina, per accumulated hit.
  COMBO_BONUS_SP: 2, COMBO_BONUS_STA: 3,
  // Chaos: automatic arena events. CHAOS = 0 turns them off; 2 = twice as often.
  CHAOS: 1, CHAOS_INTERVAL: 10,
  ROUND_SECONDS: 60, ROUNDS_TO_WIN: 2,
  RAGE_ON_HIT: 1.2, RAGE_ON_HURT: 0.8,   // rage gained per point of damage dealt / taken
  // Combos: window to chain the next hit, fraction of the wind-up that a chained
  // hit skips and forced rest after a finisher.
  COMBO_WINDOW: 0.55, COMBO_PREP: 0.45, COMBO_CD: 1.2,
};

// range: distance between surfaces. arc: frontal half angle (rad).
export const ATTACKS = {
  peck:        { prep: 0.18, active: 0.10, recovery: 0.26, range: 1.15, arc: 0.6,  damage: 8,  cost: 8,  knockback: 5,  impulse: 6, stun: 0.28, chip: 0.15 },
  claws:      { prep: 0.36, active: 0.14, recovery: 0.40, range: 1.35, arc: 0.75, damage: 17, cost: 18, knockback: 10, impulse: 7, stun: 0.45, chip: 0.15 },
  air_claws: { prep: 0.10, active: 0.60, recovery: 0.30, range: 1.45, arc: 1.6,  damage: 22, cost: 20, knockback: 11, impulse: 0, stun: 0.50, chip: 0.40 },
  // Combo finishers (see COMBOS). launch: throws the rival into the air. drain: stamina it takes from whoever blocks.
  flurry:      { prep: 0.12, active: 0.30, recovery: 0.45, range: 1.3,  arc: 0.7,  damage: 12, cost: 10, knockback: 12, impulse: 8, stun: 0.50, chip: 0.2 },
  rising:  { prep: 0.16, active: 0.14, recovery: 0.50, range: 1.3,  arc: 0.8,  damage: 14, cost: 14, knockback: 2,  impulse: 5, stun: 0.75, chip: 0.2, launch: 10.5 },
  tornado:     { prep: 0.20, active: 0.35, recovery: 0.60, range: 1.6,  arc: 3.2,  damage: 20, cost: 20, knockback: 14, impulse: 4, stun: 0.60, chip: 0.3 },
  feint:       { prep: 0.14, active: 0.12, recovery: 0.40, range: 1.25, arc: 0.7,  damage: 6,  cost: 10, knockback: 4,  impulse: 6, stun: 0.45, chip: 0.5, drain: 70 },
};

// Combos: L = peck (light), H = claws (heavy). On completing the sequence, the last hit is the finisher.
export const COMBOS = { LLLL: 'flurry', LLH: 'rising', HHH: 'tornado', LHL: 'feint' };
export const ATTACK_NAME = {
  peck: 'picotazo', claws: 'garras', air_claws: 'garras en picada',
  flurry: 'Ráfaga de Pico', rising: 'Espolón Ascendente', tornado: 'Tornado de Garras', feint: 'Finta Rompeguardias',
};
const PREFIXES = new Set(Object.keys(COMBOS).flatMap((s) => [...s].map((_, i) => s.slice(0, i + 1))));


// Special abilities: they spend rage and then have a cooldown (in s).
// min/max: distance to the rival to cast them. block_drain: stamina it costs to block them.
// Everything in CFG, ATTACKS, ABILITIES and PROFILES is balance: it can be changed in
// web/balance.json or live from the game's "Balance" panel.
export const ABILITIES = {
  fire_spurs:  { name: 'Espuelas de Fuego', cost: 50, cooldown: 8, min: 2.5, max: 9, damage: 20, knockback: 13, stun: 0.6, block_drain: 38, speed: 24, burn_seconds: 3, burn_dps: 3 },
  meteor:         { name: 'Meteoro', cost: 100, cooldown: 20, min: 0, max: 9.5, damage: 30, knockback: 14, stun: 0.8, block_drain: 40, radius: 3.6, unblockable: 1 },
  lightning_step:  { name: 'Paso Relámpago', cost: 50, cooldown: 8, min: 0, max: 10, damage: 7, hits: 3, knockback: 2.5, stun: 0.3, block_drain: 12 },
  feather_storm: { name: 'Tormenta de Plumas', cost: 100, cooldown: 20, min: 0, max: 4.6, damage: 26, knockback: 11, stun: 0.6, block_drain: 30, radius: 6, unblockable: 1 },
  // Trance: does not hit. For `duration` seconds the rival moves at `slow` of its speed.
  crimson_gaze:  { name: 'Mirada Carmesí', cost: 40, cooldown: 18, min: 0, max: 99, duration: 3.5, slow: 0.45 },
  sapphire_gaze:   { name: 'Mirada Zafiro', cost: 40, cooldown: 18, min: 0, max: 99, duration: 3.5, slow: 0.45 },
  // Rayo Cargado: held to charge (spends `consumption` rage per second, up to `charge_max` s)
  // and on release fires a beam in a straight line; damage goes from damage_min to damage_max with the charge.
  charged_lightning:    { name: 'Rayo Cargado', cost: 15, cooldown: 4, min: 0, max: 99, consumption: 32, charge_max: 1.5, damage_min: 8, damage_max: 34, range: 16, width: 0.9, knockback: 12, stun: 0.6, block_drain: 30 },
};
// Each rooster's own attributes. speed, strength (damage dealt) and endurance
// (stamina recovery) are multipliers over the general values.
export const PROFILES = [
  { health: 100, speed: 1, strength: 1, endurance: 1 },   // Brasa
  { health: 100, speed: 1, strength: 1, endurance: 1 },   // Zafiro
];
export const KITS = [
  { basic: 'fire_spurs', ultimate: 'meteor', trance: 'crimson_gaze', charge: 'charged_lightning' },
  { basic: 'lightning_step', ultimate: 'feather_storm', trance: 'sapphire_gaze', charge: 'charged_lightning' },
];
export const RAGE_MAX = 100;

// Arena hazards. fuse/warning: seconds from when the mark appears until it blows up.
export const ARENA = {
  bomb:   { name: 'Bomba', fuse: 2.2, radius: 3.2, damage: 16, knockback: 15, stun: 0.8, launch: 7 },
  lightning:    { name: 'Rayo', warning: 0.9, radius: 1.9, damage: 13, knockback: 6, stun: 0.7, launch: 3 },
  meteor: { name: 'Meteorito', warning: 1.4, radius: 2.6, damage: 19, knockback: 13, stun: 0.9, launch: 8, leaves_fire: 3.5 },
  fire:   { name: 'Fuego', lasts: 6, radius: 2.3, dps: 5 },
};
// Events that can be launched (by the server, the automatic chaos or an ultimate).
export const EVENTS = {
  bomb: 'Bombas', bombardment: 'Bombardeo', lightning: 'Rayos', storm: 'Tormenta eléctrica',
  meteor_shower: 'Lluvia de meteoritos', blaze: 'Incendio', chaos: 'Caos total',
};
const RANDOM_CHAOS = ['bomb', 'lightning', 'bomb', 'lightning', 'blaze', 'meteor_shower', 'storm', 'bombardment'];

export const INITIAL_DECISION = Object.freeze({
  movement: 'keep_distance', attack: 'no_attack', defense: 'block', dash: 'no', ability: 'none',
});

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

function createRooster(id) {
  return {
    id, x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, yaw: 0,
    health: PROFILES[id].health, healthMax: PROFILES[id].health, stamina: CFG.STAMINA, rage: 0, burn: 0, burnDps: 0,
    profile: PROFILES[id], abilityCd: { basic: 0, ultimate: 0, trance: 0, charge: 0 }, charge: null,   // cooldown left for each ability
    trance: 0,                 // seconds of trance it has left (the rival goes slow)
    exhausted: false,            // out of stamina: walks only until it recovers or recharges
    combo: { seq: '', t: -9 }, comboCd: 0, comboPlan: null, streak: { n: 0, t: -9 },
    human: false, input: null, // if a person controls it, `input` carries their keys
    kit: KITS[id], ability: null,  // ability: { key, phase, t, id, danger, ... } while it executes an ability
    state: 'free',           // free | block | attack | dash | stunned | ability | charge | recharge | ko
    attack: null,              // { type, phase: prep|active|recovery, t, landed, id }
    onGround: true, jumps: 0, airPlan: false,
    dashCd: 0, dashT: 0, dashDir: [0, 0], invul: 0,
    stunT: 0, attackCd: 0, jumpCd: 0,
    reflex: null, lastThreat: 0, side: id === 0 ? 1 : -1,
    decision: { ...INITIAL_DECISION },
    in: null,
    stats: { landed: 0, taken: 0, blocked: 0, dodged: 0 },
  };
}

const EMPTY_INPUT = () => ({ mx: 0, mz: 0, jump: false, dash: null, attack: null, block: false, ability: null, charge: false, recharge: false, walk: false });
const mix = (a, b, k) => a + (b - a) * k;

export class Simulation {
  constructor(seed = 1) {
    this.rng = mulberry32(seed);
    this.t = 0;
    this.attackId = 0; this.hazardId = 0;
    this.events = [];           // the referee empties them every tick
    this.roosters = [createRooster(0), createRooster(1)];
    this.autoRematch = true;    // when a fight ends another starts by itself (the background show); rooms and whoever plays turn it off
    this.newFight();
  }

  emit(type, data = {}) { this.events.push({ type, t: this.t, ...data }); }

  newFight() {
    this.score = [0, 0];
    this.round = 0;
    this.emit('new_fight');
    this.startRound();
  }

  startRound() {
    this.round++;
    this.time = CFG.ROUND_SECONDS;
    this.phase = 'intro';
    this.phaseT = 2.4;
    this.roundWinner = null;
    this.hazards = []; this.scheduled = []; this.chaosT = CFG.CHAOS_INTERVAL * 0.6;
    this.roosters.forEach((g, i) => {
      const s = i === 0 ? -1 : 1;
      Object.assign(g, {
        x: s * 5, y: 0, z: 0, px: s * 5, py: 0, pz: 0, vx: 0, vy: 0, vz: 0,
        yaw: i === 0 ? Math.PI / 2 : -Math.PI / 2,
        health: g.profile.health, healthMax: g.profile.health, stamina: CFG.STAMINA, state: 'free', attack: null,
        abilityCd: { basic: 0, ultimate: 0, trance: 0, charge: 0 }, charge: null, trance: 0, exhausted: false,
        combo: { seq: '', t: -9 }, comboCd: 0, comboPlan: null, streak: { n: 0, t: -9 },
        onGround: true, jumps: 0, airPlan: false, dashCd: 0, dashT: 0, invul: 0,
        stunT: 0, attackCd: 0, jumpCd: 0, reflex: null, rage: 0, burn: 0, ability: null,
        decision: { ...INITIAL_DECISION },
      });
    });
    this.emit('round', { round: this.round });
  }

  step() {
    const dt = CFG.DT;
    const [a, b] = this.roosters;
    for (const g of this.roosters) { g.px = g.x; g.py = g.y; g.pz = g.z; }
    if (this.freeze > 0) { this.freeze -= dt; return; }   // dramatic pause when an ability is activated
    this.t += dt;

    // Trance: whoever has it active makes the rival's time run slower.
    for (const g of this.roosters) g.trance = Math.max(0, g.trance - dt);
    const pace = (g, r) => (r.trance > 0 ? ABILITIES[r.kit.trance].slow : 1);
    const dtA = dt * pace(a, b), dtB = dt * pace(b, a);
    const inputFor = (g, r, d) => (g.human ? this.humanInput(g, r) : this.control(g, r, d));
    if (this.phase === 'fight') {
      a.in = inputFor(a, b, dtA);
      b.in = inputFor(b, a, dtB);
    } else {
      a.in = EMPTY_INPUT(); b.in = EMPTY_INPUT();
    }
    this.integrate(a, b, dtA);
    this.integrate(b, a, dtB);
    this.separate(a, b);
    if (this.phase === 'fight') {
      this.resolveHit(a, b);
      this.resolveHit(b, a);
      this.updateArena(dt);
      this.time -= dt;
      if (this.phase === 'fight' && this.time <= 0) {
        this.time = 0;
        const g = a.health === b.health ? null : (a.health > b.health ? 0 : 1);
        this.endRound(g, 'time');
      }
    } else {
      this.phaseT -= dt;
      if (this.phaseT <= 0) {
        if (this.phase === 'intro') { this.phase = 'fight'; this.emit('fight'); }
        else if (this.phase === 'round_end') {
          const g = this.roundWinner;
          if (g !== null && this.score[g] >= CFG.ROUNDS_TO_WIN) {
            this.phase = 'end'; this.phaseT = 7; this.emit('victory', { winner: g });
          } else this.startRound();
        } else if (this.phase === 'end' && this.autoRematch) this.newFight();   // otherwise it stays on the result until someone asks for another
      }
    }
  }

  endRound(winner, reason) {
    this.phase = 'round_end'; this.phaseT = 4; this.roundWinner = winner;
    if (winner !== null) this.score[winner]++;
    this.emit('round_end', { winner, reason });
  }

  // ───────────── Controller: translates the agent's decision into inputs ─────────────
  control(g, r, dt) {
    const e = EMPTY_INPUT();
    if (g.state === 'charge') {   // keeps charging while the rival is not on top of it
      const dc = Math.hypot(r.x - g.x, r.z - g.z);
      e.charge = g.decision.ability === 'charge' && dc > 3.2 && !(r.attack && dc < 4.5);
      return e;
    }
    if (g.state === 'ko' || g.state === 'stunned' || g.state === 'dash' || g.state === 'ability') return e;
    const d = g.decision;
    const dx = r.x - g.x, dz = r.z - g.z;
    const dist = Math.hypot(dx, dz) || 1e-6;
    const nx = dx / dist, nz = dz / dist;
    const tx = -nz, tz = nx;
    const rc = Math.hypot(g.x, g.z) || 1e-6;
    const wallDist = CFG.R - CFG.RADIUS - rc;
    const dashReady = g.dashCd <= 0 && g.stamina >= CFG.DASH_COST && g.onGround && !g.exhausted;

    // Arena hazards: if it is inside a mark, it leaves it before anything else.
    let zone = null;
    for (const p of this.hazards) {
      if (p.from === g.id) continue;
      const dp = Math.hypot(g.x - p.x, g.z - p.z);
      if (dp < p.radius + 0.9 && (!zone || p.t < zone.t)) zone = { ...p, dp };
    }
    if (zone && g.state !== 'attack') {
      let ux = zone.dp > 0.1 ? (g.x - zone.x) / zone.dp : -g.x / rc, uz = zone.dp > 0.1 ? (g.z - zone.z) / zone.dp : -g.z / rc;
      if (wallDist < 1.2) { ux -= (g.x / rc) * 1.2; uz -= (g.z / rc) * 1.2; const u = Math.hypot(ux, uz) || 1; ux /= u; uz /= u; }
      if (zone.type !== 'fire' && zone.t < 0.5 && dashReady && g.state === 'free') e.dash = [ux, uz];
      e.mx = ux; e.mz = uz;
      return e;
    }
    // Out of stamina: walks away and recharges as soon as it has room.
    const harassed = dist < 3.8 || (r.attack && dist < 5) || (r.state === 'ability' && r.ability.danger);
    if (g.state === 'recharge') {
      if (!harassed && (g.stamina < CFG.STAMINA - 3 || (g.rage < 50 && dist > 6))) { e.recharge = true; return e; }
    } else if (g.onGround && g.state !== 'attack' && (g.exhausted || (g.stamina < 22 && dist > 5))) {
      if (!harassed) { e.recharge = true; return e; }
      if (g.exhausted) {
        let ux = -nx, uz = -nz;
        if (wallDist < 1.5) { ux = -g.z / rc * g.side; uz = g.x / rc * g.side; }
        e.mx = ux; e.mz = uz;
        return e;
      }
    }

    // Escape direction: backwards, unless the wall is right there.
    const escape = () => {
      const cands = [[-nx, -nz], [tx, tz], [-tx, -tz]];
      let best = cands[0], bestR = Infinity;
      for (const c of cands) {
        const rr = Math.hypot(g.x + c[0] * 3.6, g.z + c[1] * 3.6);
        const pen = c === cands[0] ? -1.5 : 0;   // preference for retreating
        if (rr + pen < bestR) { bestR = rr + pen; best = c; }
      }
      return best;
    };

    // Reflexes: the policy is set by the agent; the trigger is immediate.
    const threat = r.attack && r.attack.phase !== 'recovery' && dist < 4.5;
    if (threat && !g.reflex && r.attack.id !== g.lastThreat && d.defense !== 'none' && g.state !== 'attack') {
      g.lastThreat = r.attack.id;
      g.reflex = { type: d.defense, wait: 0.09 + this.rng() * 0.17, attackId: r.attack.id, done: false };
    }
    // The same against an ability, when it enters its dangerous phase.
    const hr = r.state === 'ability' ? r.ability : null;
    if (hr && hr.danger && hr.id !== g.lastThreat && !g.reflex && d.defense !== 'none' && g.state !== 'attack') {
      g.lastThreat = hr.id;
      g.reflex = { type: d.defense, wait: 0.04 + this.rng() * 0.12, abilityId: hr.id, special: hr.key, done: false };
    }
    if (g.reflex) {
      const rf = g.reflex;
      const over = rf.special
        ? !(hr && hr.id === rf.abilityId && hr.phase !== 'recovery')
        : (!r.attack || r.attack.id !== rf.attackId || r.attack.phase === 'recovery');
      if (over) {
        g.reflex = null;
        if (rf.type === 'counter' && rf.done && g.state !== 'attack' && g.onGround &&
            dist < ATTACKS.peck.range + 2 * CFG.RADIUS && g.stamina >= ATTACKS.peck.cost) {
          e.attack = 'peck';
          return e;
        }
      } else if (g.state !== 'attack') {
        rf.wait -= dt;
        if (rf.wait <= 0) {
          if (rf.type === 'block' || rf.type === 'counter') { e.block = true; rf.done = true; }
          else if (rf.type === 'dodge') {
            if (!rf.done && dashReady) {
              const lateral = this.rng() < 0.5 ? [tx, tz] : [-tx, -tz];
              // A rush is dodged sideways; an area, by getting out of it.
              e.dash = rf.special === 'fire_spurs' || rf.special === 'charged_lightning' ? lateral : rf.special ? escape() : (this.rng() < 0.5 ? escape() : lateral);
              rf.done = true;
            }
            else if (!rf.done) { e.block = true; }
            else { e.mx = -nx; e.mz = -nz; }
          } else if (rf.type === 'jump') {
            if (!rf.done && g.onGround) { e.jump = true; rf.done = true; }
            else if (!rf.done) e.block = true;
            else if (rf.special && !g.onGround && g.vy < 1 && g.jumps < CFG.MAX_JUMPS) e.jump = true;   // double jump to stay up
            e.mx = -nx; e.mz = -nz;
          }
          return e;
        }
      }
    }
    if (g.state === 'attack') {
      // Combo: if the hit landed, chains the next one of the sequence it was going for.
      const at = g.attack;
      if (at.phase === 'recovery' && at.landed && !at.finisher && at.type !== 'air_claws' && g.comboPlan?.startsWith(g.combo.seq)) {
        const next = g.comboPlan[g.combo.seq.length];
        const type = next === 'L' ? 'peck' : next === 'H' ? 'claws' : null;
        if (type && g.stamina >= ATTACKS[type].cost + 4 && dist < 3.2) e.attack = type;
      }
      return e;
    }

    // Ability: cast as soon as there is rage and the rival is in range.
    if (g.exhausted) { /* exhausted casts nothing */ } else if (d.ability === 'charge') {
      if (g.onGround && dist > 4 && g.abilityCd.charge <= 0 && g.rage >= ABILITIES[g.kit.charge].cost + 12) { e.charge = true; return e; }
    } else if (d.ability !== 'none' && g.onGround && r.state !== 'ko') {
      const key = g.kit[d.ability], h = ABILITIES[key];
      if (g.rage >= h.cost && g.abilityCd[d.ability] <= 0 && dist >= h.min && dist <= h.max) { e.ability = d.ability; return e; }
    }

    // Movement
    let mx = 0, mz = 0;
    switch (d.movement) {
      case 'pressure':
        if (dist > 1.7) { mx = nx; mz = nz; }
        break;
      case 'retreat':
        mx = -nx; mz = -nz;
        if (wallDist < 1.6) {       // slides along the wall instead of staying cornered
          let wx = -g.z / rc, wz = g.x / rc;
          if (wx * -nx + wz * -nz < 0) { wx = -wx; wz = -wz; }
          if (Math.abs(wx * -nx + wz * -nz) < 0.2) { wx *= g.side; wz *= g.side; }
          mx = wx; mz = wz;
        }
        break;
      case 'circle_left':
      case 'circle_right': {
        const s = d.movement === 'circle_left' ? 1 : -1;
        const radial = Math.max(-1, Math.min(1, (dist - 2.1) * 0.8));
        mx = tx * s + nx * radial; mz = tz * s + nz * radial;
        break;
      }
      case 'keep_distance':
        if (dist > 4) { mx = nx; mz = nz; }
        else if (dist < 3) { mx = -nx; mz = -nz; }
        else { mx = tx * g.side; mz = tz * g.side; e.walk = true; }
        break;
      case 'to_center':
        if (rc > 1) { mx = -g.x / rc; mz = -g.z / rc; }
        break;
    }
    const m = Math.hypot(mx, mz);
    if (m > 1) { mx /= m; mz /= m; }

    // Attack
    const can = (t) => g.stamina >= ATTACKS[t].cost && g.attackCd <= 0 && g.comboCd <= 0 && !g.exhausted;
    const reach = (t) => ATTACKS[t].range + 2 * CFG.RADIUS - 0.2;
    const facing = Math.abs(angleDiff(Math.atan2(dx, dz), g.yaw)) < 0.5;
    if (g.onGround) {
      const near = Math.abs(r.y - g.y) < 1.0;
      if (d.attack === 'peck' && dist < reach('peck') && near && facing && can('peck')) e.attack = 'peck';
      else if (d.attack === 'claws' && dist < reach('claws') && near && facing && can('claws')) e.attack = 'claws';
      else if (d.attack === 'jump_claws') {
        if (dist < 2.3 && near && facing && can('claws')) e.attack = 'claws';
        else if (dist < 8 && g.jumpCd <= 0 && g.stamina >= ATTACKS.air_claws.cost + 5) {
          e.jump = true; g.airPlan = true; mx = nx; mz = nz;
        }
      }
    } else if (g.airPlan) {
      mx = nx; mz = nz;
      if (dist < 2.7 && g.y > 0.7 && can('air_claws')) e.attack = 'air_claws';
      else if (g.vy < 1 && g.jumps < CFG.MAX_JUMPS && dist > 3.2) e.jump = true;   // double jump
    }

    // When opening an attack from scratch, picks which combo it will go for if it lands.
    if (e.attack === 'peck') { const a = this.rng(); g.comboPlan = r.state === 'block' ? 'LHL' : a < 0.45 ? 'LLLL' : a < 0.8 ? 'LLH' : 'LHL'; }
    else if (e.attack === 'claws') g.comboPlan = 'HHH';

    // Dash
    if (!e.attack && dashReady) {
      if (d.dash === 'to_attack' && d.movement === 'pressure' && dist > 4.2) e.dash = [nx, nz];
      else if (d.dash === 'to_escape' && dist < 2.6 &&
               (r.attack || g.stamina < 30 || d.movement === 'retreat')) e.dash = escape();
    }
    e.mx = mx; e.mz = mz;
    return e;
  }

  // ───────────── Manual control: a person's keys, with the same rules ─────────────
  humanInput(g, r) {
    const e = EMPTY_INPUT(), m = g.input;
    if (m && g.state === 'charge') { e.charge = m.charge; return e; }
    if (m && g.state === 'recharge') { e.recharge = !!m.recharge; return e; }
    if (!m || g.state === 'ko' || g.state === 'stunned' || g.state === 'dash' || g.state === 'ability') return e;
    if (g.state === 'attack') { e.attack = m.attack; return e; }   // resolved as chained in integrate
    e.mx = m.mx; e.mz = m.mz; e.block = m.block && !g.exhausted;
    if (m.recharge && g.onGround) { e.recharge = true; return e; }
    if (g.exhausted) { m.jump = false; m.dash = false; m.ability = null; m.attack = null; return e; }   // exhausted: walks only
    if (m.charge) { e.charge = true; return e; }
    if (m.jump) { e.jump = true; m.jump = false; }
    if (m.dash) {
      m.dash = false;
      if (g.dashCd <= 0 && g.stamina >= CFG.DASH_COST && g.onGround) {
        const n = Math.hypot(m.mx, m.mz);
        const dx = r.x - g.x, dz = r.z - g.z, d = Math.hypot(dx, dz) || 1;
        e.dash = n > 0.1 ? [m.mx / n, m.mz / n] : [-dx / d, -dz / d];   // no direction: backwards
      }
    }
    if (m.ability) {
      const op = m.ability, h = ABILITIES[g.kit[op]];
      m.ability = null;
      const dist = Math.hypot(r.x - g.x, r.z - g.z);
      if (g.onGround && g.rage >= h.cost && g.abilityCd[op] <= 0 && dist >= h.min && dist <= h.max) { e.ability = op; return e; }
    }
    if (m.attack && g.attackCd <= 0 && g.comboCd <= 0) {
      const type = g.onGround ? m.attack : (m.attack === 'claws' ? 'air_claws' : null);
      if (type && g.stamina > 0) e.attack = type;   // can spend the last it has left: afterwards it is exhausted
    }
    return e;
  }

  // Opens an attack. If it comes chained within the window, advances the combo sequence
  // and, if it completes it, turns it into the matching finisher.
  startAttack(g, r, base) {
    let type = base, finisher = false, chained = false;
    if (base === 'peck' || base === 'claws') {
      const letter = base === 'peck' ? 'L' : 'H';
      let seq = g.combo.seq && this.t - g.combo.t < CFG.COMBO_WINDOW ? g.combo.seq + letter : letter;
      if (!PREFIXES.has(seq)) seq = letter;
      chained = seq.length > 1;
      if (COMBOS[seq]) { type = COMBOS[seq]; finisher = true; seq = ''; }
      g.combo = { seq, t: this.t };
    } else g.combo.seq = '';
    const def = ATTACKS[type];
    g.state = 'attack';
    g.attack = { type, phase: 'prep', t: chained ? def.prep * CFG.COMBO_PREP : 0, landed: false, id: ++this.attackId, finisher };
    this.spend(g, def.cost);
    if (g.input) g.input.attack = null;
    if (chained && g.onGround) {
      // Chase step: a chained hit sticks to the rival even if the previous one pushed it away.
      const dx = r.x - g.x, dz = r.z - g.z, d = Math.hypot(dx, dz) || 1;
      const gap = d - (2 * CFG.RADIUS + def.range * 0.5);
      if (gap > 0 && d < 5.5) {
        const v = Math.min(22, (gap * 1.9) / Math.max(0.06, def.prep * (1 - CFG.COMBO_PREP)));
        g.vx = (dx / d) * v; g.vz = (dz / d) * v; g.yaw = Math.atan2(dx, dz);
      }
    }
    if (type === 'air_claws') {
      const dx = r.x - g.x, dz = r.z - g.z, d = Math.hypot(dx, dz) || 1;
      g.vx = (dx / d) * 9; g.vz = (dz / d) * 9; g.vy = Math.min(g.vy, -5);
    }
    this.emit('attack', { from: g.id, attack: type, finisher });
  }

  // ───────────── Physics and state machine ─────────────
  integrate(g, r, dt) {
    const e = g.in;
    g.dashCd = Math.max(0, g.dashCd - dt);
    g.attackCd = Math.max(0, g.attackCd - dt);
    g.comboCd = Math.max(0, g.comboCd - dt);
    g.jumpCd = Math.max(0, g.jumpCd - dt);
    g.invul = Math.max(0, g.invul - dt);
    if (this.phase === 'fight') for (const k in g.abilityCd) g.abilityCd[k] = Math.max(0, g.abilityCd[k] - dt);
    const dx = r.x - g.x, dz = r.z - g.z;
    const dist = Math.hypot(dx, dz) || 1e-6;
    const nx = dx / dist, nz = dz / dist;

    let tgtX = 0, tgtZ = 0, accel = 6;

    if (g.burn > 0 && this.phase === 'fight') {
      g.burn -= dt; g.health = Math.max(1, g.health - g.burnDps * dt);
    }
    if (g.state === 'ability') {
      this.updateAbility(g, r, dt);
      const rc0 = Math.hypot(g.x, g.z), lim0 = CFG.R - CFG.RADIUS;
      if (rc0 > lim0) { g.x *= lim0 / rc0; g.z *= lim0 / rc0; }
      return;
    }

    // Charging: still, spending rage. On release (or when it runs out) fires according to what was built up.
    if (g.state !== 'charge') g.charge = null;
    else {
      const H = ABILITIES[g.kit.charge], c = g.charge;
      if (e.charge && g.rage > 0 && c.t < H.charge_max) {
        c.t += dt; g.rage = Math.max(0, g.rage - H.consumption * dt); c.level = Math.min(1, c.t / H.charge_max);
      } else if (c.level >= 0.2) {
        g.state = 'ability'; g.abilityCd.charge = H.cooldown;
        g.ability = { key: g.kit.charge, phase: 'shot', t: 0, id: ++this.attackId, danger: true, landed: false, level: c.level, dx: Math.sin(g.yaw), dz: Math.cos(g.yaw) };
        this.emit('ability', { from: g.id, key: g.kit.charge, name: H.name, noCutIn: true });
        return;
      } else g.state = 'free';
    }

    if (g.state === 'recharge') {
      // Recharging: still and with an aura, restores stamina and rage. Any hit cuts it short.
      if (!e.recharge || !g.onGround) g.state = 'free';
      else {
        g.stamina = Math.min(CFG.STAMINA, g.stamina + CFG.RECHARGE_STAMINA * g.profile.endurance * dt);
        if (this.phase === 'fight') this.addRage(g, CFG.RECHARGE_RAGE * dt);
        g.rechargeT = (g.rechargeT ?? 0) + dt;
      }
    } else if (g.state === 'stunned') {
      g.stunT -= dt;
      if (g.stunT <= 0) g.state = 'free';
    } else if (g.state === 'dash') {
      g.dashT -= dt;
      g.vx = g.dashDir[0] * CFG.DASH_SPEED; g.vz = g.dashDir[1] * CFG.DASH_SPEED;
      if (g.dashT <= 0) { g.state = 'free'; g.vx *= 0.35; g.vz *= 0.35; }
    } else if (g.state === 'attack') {
      const at = g.attack, def = ATTACKS[at.type];
      at.t += dt;
      if (at.phase === 'prep' && at.t >= def.prep) {
        at.phase = 'active';
        if (def.impulse) { g.vx = Math.sin(g.yaw) * def.impulse; g.vz = Math.cos(g.yaw) * def.impulse; }
        this.emit('slash', { from: g.id, attack: at.type });
      }
      const activeEnd = at.type === 'air_claws' ? (g.onGround || at.t >= def.prep + def.active) : at.t >= def.prep + def.active;
      if (at.phase === 'active' && activeEnd) {
        at.phase = 'recovery'; at.t = def.prep + def.active;
        if (!at.landed) this.emit('miss', { from: g.id, attack: at.type });
      }
      const inRecovery = at.phase === 'recovery' ? at.t - def.prep - def.active : -1;
      if (inRecovery >= 0) g.combo.t = this.t;   // the combo window counts from when the hit ends
      if (at.finisher && inRecovery >= def.recovery) g.comboCd = CFG.COMBO_CD;
      if (inRecovery >= 0.05 && e.attack && !at.finisher && at.type !== 'air_claws' && g.onGround &&
          g.stamina > 0 && !g.exhausted) {
        this.startAttack(g, r, e.attack);   // cancels the recovery with the next hit of the combo
      } else if (inRecovery >= def.recovery) {
        g.state = 'free'; g.attack = null; g.attackCd = 0.12;
      }
    }

    if (g.state === 'free' || g.state === 'block') {
      g.state = e.block && g.onGround && g.stamina > 1 && !g.exhausted ? 'block' : 'free';
      if (e.recharge && g.onGround) {
        g.state = 'recharge'; g.rechargeT = 0;
        this.emit('recharge', { from: g.id });
      } else if (g.exhausted) {
        tgtX = e.mx * CFG.WALK_SPEED * g.profile.speed; tgtZ = e.mz * CFG.WALK_SPEED * g.profile.speed; accel = 10;
      } else if (e.charge && g.onGround && g.abilityCd.charge <= 0 && g.rage >= ABILITIES[g.kit.charge].cost) {
        g.state = 'charge'; g.charge = { t: 0, level: 0 };
        this.emit('charge', { from: g.id });
      } else if (e.ability) {
        this.startAbility(g, r, e.ability);
        return;
      } else if (e.dash && g.state === 'free') {
        g.state = 'dash'; g.dashT = CFG.DASH_DUR; g.dashDir = e.dash; g.dashCd = CFG.DASH_CD;
        g.invul = CFG.DASH_INVUL; this.spend(g, CFG.DASH_COST);
        this.emit('dash', { from: g.id });
      } else if (e.attack) {
        this.startAttack(g, r, e.attack);
      } else {
        if (e.jump && g.jumps < CFG.MAX_JUMPS) {
          g.vy = CFG.JUMP; g.jumps++; g.onGround = false;
          this.emit('jump', { from: g.id, n: g.jumps });
        }
        const speed = (g.state === 'block' ? CFG.BLOCK_SPEED : e.walk ? CFG.WALK_SPEED : CFG.SPEED) * g.profile.speed;
        tgtX = e.mx * speed; tgtZ = e.mz * speed; accel = g.onGround ? 14 : 4;
        g.running = g.state === 'free' && g.onGround && !e.walk && Math.hypot(e.mx, e.mz) > 0.3;
      }
    }

    if (g.state !== 'dash' && !(g.state === 'attack' && g.attack.type === 'air_claws' && !g.onGround)) {
      const inControl = g.state === 'free' || g.state === 'block';
      const k = Math.min(1, (inControl ? accel : (g.onGround ? 7 : 0.6)) * dt);
      g.vx += ((inControl ? tgtX : 0) - g.vx) * k;
      g.vz += ((inControl ? tgtZ : 0) - g.vz) * k;
    }

    // Facing: always faces the rival; committed to a hit it turns slowly.
    if (g.exhausted && g.stamina >= CFG.EXHAUSTED_UNTIL) { g.exhausted = false; this.emit('recovered', { from: g.id }); }
    if (g.state !== 'ko') {
      const turn = (g.state === 'attack' ? 2.5 : g.state === 'stunned' ? 1 : CFG.TURN_RATE) * dt;
      const diff = angleDiff(Math.atan2(dx, dz), g.yaw);
      g.yaw += Math.max(-turn, Math.min(turn, diff));
    }

    if (!g.onGround) g.vy -= CFG.G * dt;
    g.x += g.vx * dt; g.y += g.vy * dt; g.z += g.vz * dt;
    if (g.y <= 0 && !g.onGround) {
      g.y = 0; g.vy = 0; g.onGround = true;
      if (g.jumps > 0) g.jumpCd = 1.0;
      g.jumps = 0; g.airPlan = false;
      this.emit('land', { from: g.id });
    }
    if (g.y < 0) g.y = 0;

    // Coliseum wall
    const rc = Math.hypot(g.x, g.z);
    const lim = CFG.R - CFG.RADIUS;
    if (rc > lim) {
      const ox = g.x / rc, oz = g.z / rc;
      g.x = ox * lim; g.z = oz * lim;
      const outward = g.vx * ox + g.vz * oz;
      if (outward > 0) {
        if (g.state === 'stunned' && outward > 6.5 && this.phase === 'fight') {
          g.health = Math.max(1, g.health - 4);
          g.stunT += 0.25;
          g.vx -= 1.4 * outward * ox; g.vz -= 1.4 * outward * oz;
          this.emit('wall', { from: g.id, damage: 4 });
        } else { g.vx -= outward * ox; g.vz -= outward * oz; }
      }
    }

    if (g.state !== 'free' || g.exhausted) g.running = false;
    if (g.state === 'free' && g.running && this.phase === 'fight') this.spend(g, CFG.RUN_COST * dt);
    else if (g.state === 'free') g.stamina = Math.min(CFG.STAMINA, g.stamina + CFG.REGEN * (g.exhausted ? 0.6 : 1) * g.profile.endurance * dt);
    else if (g.state === 'block') g.stamina = Math.min(CFG.STAMINA, g.stamina + CFG.BLOCK_REGEN * g.profile.endurance * dt);
  }

  separate(a, b) {
    if (Math.abs(a.y - b.y) > 1.0) return;
    const dx = b.x - a.x, dz = b.z - a.z;
    const d = Math.hypot(dx, dz) || 1e-6;
    const min = 2 * CFG.RADIUS;
    if (d < min) {
      const p = (min - d) / 2, nx = dx / d, nz = dz / d;
      a.x -= nx * p; a.z -= nz * p; b.x += nx * p; b.z += nz * p;
    }
  }

  resolveHit(g, r) {
    const at = g.attack;
    if (!at || at.phase !== 'active' || at.landed || r.state === 'ko' || r.state === 'ability') return;
    const def = ATTACKS[at.type];
    const dx = r.x - g.x, dz = r.z - g.z;
    const dist = Math.hypot(dx, dz) || 1e-6;
    const dy = Math.abs(g.y - r.y);
    if (dist - 2 * CFG.RADIUS > def.range) return;
    if (dy > (at.type === 'air_claws' ? 1.7 : 1.1)) return;
    if (Math.abs(angleDiff(Math.atan2(dx, dz), g.yaw)) > def.arc) return;
    at.landed = true;
    const nx = dx / dist, nz = dz / dist;

    if (r.invul > 0) {
      r.stats.dodged++;
      this.emit('dodge', { from: g.id, a: r.id, attack: at.type });
      return;
    }
    const covered = r.state === 'block' && Math.abs(angleDiff(Math.atan2(-dx, -dz), r.yaw)) < 1.3;
    if (covered) {
      const damage = Math.max(1, Math.round(def.damage * g.profile.strength * def.chip));
      r.health = Math.max(1, r.health - damage);
      r.stamina -= def.drain ?? def.damage * 1.3;
      r.vx = nx * def.knockback * 0.4; r.vz = nz * def.knockback * 0.4;
      r.stats.blocked++;
      this.addRage(r, 4); this.addRage(g, 3);
      at.phase = 'recovery'; at.t = def.prep + def.active - 0.15;   // punishment: longer recovery
      g.vx *= 0.2; g.vz *= 0.2;
      if (r.stamina <= 0) {
        r.stamina = 0; r.exhausted = true; r.state = 'stunned'; r.stunT = 0.9; r.reflex = null;
        this.emit('guard_break', { from: g.id, a: r.id, attack: at.type, damage });
      } else this.emit('block', { from: g.id, a: r.id, attack: at.type, damage });
      return;
    }
    const hitDamage = Math.round(def.damage * g.profile.strength);
    r.health = Math.max(0, r.health - hitDamage);
    r.state = 'stunned'; r.stunT = def.stun;
    r.attack = null; r.reflex = null; r.airPlan = false; r.combo.seq = '';
    // Single hits of a combo push little so the next one reaches; the finisher does send far.
    const single = at.type === 'peck' || at.type === 'claws';
    const knockback = def.knockback * (single ? 0.45 : 1);
    r.vx = nx * knockback; r.vz = nz * knockback;
    const launch = def.launch ?? (at.type === 'peck' || at.type === 'feint' ? 0 : single ? 2.5 : 4.5);
    if (launch) { r.vy = Math.max(r.vy, launch); r.onGround = false; }
    g.stats.landed++; r.stats.taken++;
    this.addRage(g, hitDamage * CFG.RAGE_ON_HIT); this.addRage(r, hitDamage * CFG.RAGE_ON_HURT);
    // Streak: consecutive hits without the rival getting to recover.
    g.streak = { n: this.t - g.streak.t < 1.3 ? g.streak.n + 1 : 1, t: this.t }; r.streak.n = 0;
    // Hit combo: from the second consecutive hit on, every hit gives back rage and stamina.
    const nCombo = Math.min(8, g.streak.n), bonusSP = nCombo >= 2 ? CFG.COMBO_BONUS_SP * nCombo : 0, bonusSTA = nCombo >= 2 ? CFG.COMBO_BONUS_STA * nCombo : 0;
    if (bonusSP) { this.addRage(g, bonusSP); g.stamina = Math.min(CFG.STAMINA, g.stamina + bonusSTA); }
    this.emit('hit', { from: g.id, a: r.id, attack: at.type, damage: hitDamage, streak: g.streak.n, finisher: at.finisher, bonusSP, bonusSTA });
    if (r.health <= 0) {
      r.state = 'ko'; r.vy = 6; r.onGround = false;
      this.endRound(g.id, 'ko');
    }
  }

  addRage(g, n) { g.rage = Math.min(RAGE_MAX, g.rage + n); }

  // Spends stamina; if it runs out, the rooster is exhausted.
  spend(g, n) {
    g.stamina = Math.max(0, g.stamina - n);
    if (g.stamina <= 0 && !g.exhausted) { g.exhausted = true; this.emit('exhausted', { from: g.id }); }
  }

  // ───────────── Arena: hazards and chaos events ─────────────
  randomPoint(near = null, spread = 2.5) {
    let x, z;
    if (near) { const a = this.rng() * 6.283, d = this.rng() * spread; x = near.x + Math.cos(a) * d; z = near.z + Math.sin(a) * d; }
    else { const a = this.rng() * 6.283, d = Math.sqrt(this.rng()) * (CFG.R - 1.5); x = Math.cos(a) * d; z = Math.sin(a) * d; }
    const rr = Math.hypot(x, z), lim = CFG.R - 1.2;
    return rr > lim ? [x * lim / rr, z * lim / rr] : [x, z];
  }

  hazard(type, x, z, extra = {}) {
    const A = ARENA[type], total = extra.lasts ?? A.lasts ?? A.fuse ?? A.warning;
    const p = { id: ++this.hazardId, type, x, z, radius: extra.radius ?? A.radius, t: total, total, from: extra.from ?? null };
    this.hazards.push(p);
    this.emit('hazard', { id: p.id, kind: type, x, z, radius: p.radius, seconds: total });
    return p;
  }

  // Leaves a hazard for `at` seconds from now; `target` (rooster index) aims it at wherever that rooster is then.
  schedule(at, type, { target = null, spread = 2.5, x = null, z = null, from = null } = {}) {
    this.scheduled.push({ at: this.t + at, type, target, spread, x, z, from });
  }

  launchEvent(name, source = '') {
    if (!EVENTS[name] || this.phase !== 'fight') return false;
    const coin = () => (this.rng() < 0.5 ? 0 : 1);
    switch (name) {
      case 'bomb': this.schedule(0, 'bomb', { target: coin() }); this.schedule(0.3, 'bomb'); break;
      case 'bombardment': for (let i = 0; i < 7; i++) this.schedule(i * 0.35, 'bomb', i % 3 === 0 ? { target: coin(), spread: 3.5 } : {}); break;
      case 'lightning': this.schedule(0, 'lightning', { target: 0, spread: 0.6 }); this.schedule(0.25, 'lightning', { target: 1, spread: 0.6 }); this.schedule(0.5, 'lightning'); break;
      case 'storm': for (let i = 0; i < 12; i++) this.schedule(i * 0.38, 'lightning', i % 2 ? { target: coin(), spread: 1.6 } : {}); break;
      case 'meteor_shower': for (let i = 0; i < 6; i++) this.schedule(i * 0.55, 'meteor', i % 2 ? { target: coin(), spread: 2.2 } : {}); break;
      case 'blaze': for (let i = 0; i < 3; i++) this.schedule(i * 0.2, 'fire', i === 0 ? { target: coin(), spread: 3 } : {}); break;
      case 'chaos':
        for (let i = 0; i < 5; i++) { this.schedule(i * 0.5, 'bomb'); this.schedule(0.25 + i * 0.5, 'lightning', { target: coin(), spread: 2 }); }
        for (let i = 0; i < 3; i++) this.schedule(1 + i * 0.8, 'meteor');
        break;
    }
    this.emit('arena_event', { name, title: EVENTS[name], source: String(source).slice(0, 40) });
    return true;
  }

  updateArena(dt) {
    if (CFG.CHAOS > 0 && !this.noChaos) {   // noChaos: the room was created with the automatic events off
      this.chaosT -= dt * CFG.CHAOS;
      if (this.chaosT <= 0) {
        this.chaosT = CFG.CHAOS_INTERVAL * (0.7 + this.rng() * 0.6);
        this.launchEvent(RANDOM_CHAOS[(this.rng() * RANDOM_CHAOS.length) | 0]);
      }
    }
    for (let i = this.scheduled.length - 1; i >= 0; i--) {
      const q = this.scheduled[i];
      if (q.at > this.t) continue;
      this.scheduled.splice(i, 1);
      const [x, z] = q.x !== null ? [q.x, q.z] : this.randomPoint(q.target !== null ? this.roosters[q.target] : null, q.spread);
      this.hazard(q.type, x, z, { from: q.from });
    }
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const p = this.hazards[i], A = ARENA[p.type];
      p.t -= dt;
      if (p.type === 'fire') {
        for (const g of this.roosters) {
          if (g.id === p.from || g.state === 'ko' || g.y > 0.8 || Math.hypot(g.x - p.x, g.z - p.z) > p.radius) continue;
          g.burn = Math.max(g.burn, 0.5); g.burnDps = A.dps;
        }
      } else if (p.t <= 0) this.detonate(p, A);
      if (p.t <= 0) this.hazards.splice(i, 1);
    }
  }

  detonate(p, A) {
    this.emit('explosion', { id: p.id, kind: p.type, x: p.x, z: p.z, radius: p.radius });
    if (A.leaves_fire) this.hazard('fire', p.x, p.z, { lasts: A.leaves_fire, radius: p.radius * 0.75, from: p.from });
    for (const g of this.roosters) {
      if (this.phase !== 'fight') return;
      const d = Math.hypot(g.x - p.x, g.z - p.z);
      if (g.id === p.from || g.state === 'ko' || g.state === 'ability' || d > p.radius + CFG.RADIUS * 0.5 || g.y > 2.6) continue;
      if (g.invul > 0) { g.stats.dodged++; this.emit('dodge', { from: -1, a: g.id, attack: p.type }); continue; }
      const nx = d > 0.05 ? (g.x - p.x) / d : Math.sin(g.yaw + 3.14), nz = d > 0.05 ? (g.z - p.z) / d : Math.cos(g.yaw + 3.14);
      let damage = Math.round(A.damage * (1 - 0.4 * Math.min(1, d / p.radius)));
      if (g.state === 'block') {
        damage = Math.max(1, Math.round(damage * 0.5));
        g.health = Math.max(1, g.health - damage); this.spend(g, 25);
        g.vx = nx * A.knockback * 0.5; g.vz = nz * A.knockback * 0.5;
        this.emit('arena_hit', { a: g.id, kind: p.type, damage, blocked: true });
        continue;
      }
      g.health = Math.max(0, g.health - damage);
      g.state = 'stunned'; g.stunT = A.stun;
      g.attack = null; g.reflex = null; g.airPlan = false; g.combo.seq = ''; g.charge = null;
      g.vx = nx * A.knockback; g.vz = nz * A.knockback;
      if (A.launch) { g.vy = Math.max(g.vy, A.launch); g.onGround = false; }
      g.stats.taken++;
      this.addRage(g, damage * CFG.RAGE_ON_HURT);
      this.emit('arena_hit', { a: g.id, kind: p.type, damage });
      if (g.health <= 0) { g.state = 'ko'; g.vy = 7; g.onGround = false; this.endRound(1 - g.id, 'ko'); }
    }
  }

  // ───────────── Abilities ─────────────
  startAbility(g, r, slot) {
    const key = g.kit[slot];
    g.rage -= ABILITIES[key].cost;
    g.abilityCd[slot] = ABILITIES[key].cooldown;
    if (slot === 'trance') {          // does not occupy the rooster: activates the trance and keeps fighting
      g.trance = ABILITIES[key].duration;
      this.freeze = 0.8;
      this.emit('ability', { from: g.id, key, name: ABILITIES[key].name, trance: true });
      return;
    }
    g.state = 'ability';
    g.ability = { key, phase: 'charge', t: 0, id: ++this.attackId, danger: false, landed: false, n: 0, tx: r.x, tz: r.z, radius: 0 };
    g.vx = 0; g.vz = 0; g.reflex = null; g.airPlan = false; g.attack = null;
    this.freeze = 0.95;   // the simulation stops while the viewer shows the cut-in
    this.emit('ability', { from: g.id, key, name: ABILITIES[key].name });
  }

  // An ability's hit on r. Returns true if it landed (even if it was blocked).
  abilityImpact(g, r, { nx, nz, burn = 0, launch = 0, base }) {
    const H = ABILITIES[g.ability.key], { knockback, stun, block_drain } = H;
    const damage = Math.round((base ?? H.damage) * g.profile.strength);
    if (this.phase !== 'fight' || r.state === 'ko' || r.state === 'ability') return false;
    const key = g.ability.key;
    if (r.invul > 0) {
      r.stats.dodged++;
      this.emit('dodge', { from: g.id, a: r.id, attack: key });
      return false;
    }
    // If it lands on top of it (Meteoro) there is no "front": the guard counts all the same.
    const onTop = Math.hypot(g.x - r.x, g.z - r.z) < 1.3;
    const guard = r.state === 'block' && (onTop || Math.abs(angleDiff(Math.atan2(g.x - r.x, g.z - r.z), r.yaw)) < 1.3);
    // Ultimates go through the shield.
    if (guard && H.unblockable) this.emit('shield_break', { from: g.id, a: r.id });
    const covered = guard && !H.unblockable;
    if (covered) {
      const reduced = Math.round(damage * 0.45);
      r.health = Math.max(1, r.health - reduced);
      r.stamina -= block_drain;
      r.vx = nx * knockback * 0.5; r.vz = nz * knockback * 0.5;
      r.stats.blocked++; this.addRage(r, reduced);
      if (r.stamina <= 0) {
        r.stamina = 0; r.exhausted = true; r.state = 'stunned'; r.stunT = 0.9; r.reflex = null;
        this.emit('guard_break', { from: g.id, a: r.id, attack: key, damage: reduced });
      } else this.emit('block', { from: g.id, a: r.id, attack: key, damage: reduced });
      return true;
    }
    r.health = Math.max(0, r.health - damage);
    r.state = 'stunned'; r.stunT = stun;
    r.attack = null; r.reflex = null; r.airPlan = false;
    r.vx = nx * knockback; r.vz = nz * knockback;
    if (launch) { r.vy = Math.max(r.vy, launch); r.onGround = false; }
    if (burn) { r.burn = burn; r.burnDps = H.burn_dps; }
    g.stats.landed++; r.stats.taken++;
    this.addRage(r, damage * CFG.RAGE_ON_HURT);
    this.emit('hit', { from: g.id, a: r.id, attack: key, damage, special: true });
    if (r.health <= 0) {
      r.state = 'ko'; r.vy = 7; r.onGround = false;
      this.endRound(g.id, 'ko');
    }
    return true;
  }

  updateAbility(g, r, dt) {
    const h = g.ability, H = ABILITIES[h.key];
    h.t += dt;
    const dx = r.x - g.x, dz = r.z - g.z;
    const dist = Math.hypot(dx, dz) || 1e-6;
    const nx = dx / dist, nz = dz / dist;
    const finish = (recovery) => { h.phase = 'recovery'; h.t = 0; h.recovery = recovery; h.danger = false; };
    const impact = (x, z) => this.emit('ability_impact', { from: g.id, key: h.key, x, z });

    if (h.phase === 'recovery') {
      if (h.t >= h.recovery) { g.state = 'free'; g.ability = null; g.attackCd = 0.2; }
      return;
    }
    switch (h.key) {
      case 'fire_spurs':
        if (h.phase === 'charge') {
          g.yaw = Math.atan2(dx, dz);
          if (h.t >= 0.35) { h.phase = 'rush'; h.t = 0; h.danger = true; h.dx = nx; h.dz = nz; }
        } else {
          g.x += h.dx * H.speed * dt; g.z += h.dz * H.speed * dt;
          if (!h.landed && dist < 1.9 && Math.abs(r.y - g.y) < 1.3) {
            h.landed = true;
            if (this.abilityImpact(g, r, { nx: h.dx, nz: h.dz, burn: H.burn_seconds, launch: 4 })) {
              impact(r.x, r.z); finish(0.35); break;
            }
          }
          if (h.t >= 0.5 || Math.hypot(g.x, g.z) > CFG.R - CFG.RADIUS - 0.05) finish(0.45);
        }
        break;

      case 'meteor':
        if (h.phase === 'charge') {             // ascent: tracks the rival with the reticle
          const k = Math.min(1, h.t / 0.5);
          g.y = 9 * (1 - (1 - k) * (1 - k)); g.onGround = false;
          h.tx = r.x; h.tz = r.z;
          if (k >= 1) { h.phase = 'fall'; h.t = 0; h.danger = true; h.sx = g.x; h.sz = g.z; }
        } else {                              // fall onto the already fixed point
          const k = Math.min(1, h.t / 0.4);
          g.x = mix(h.sx, h.tx, k); g.z = mix(h.sz, h.tz, k); g.y = 9 * (1 - k * k);
          if (k >= 1) {
            g.y = 0; g.vy = 0; g.onGround = true; g.jumps = 0;
            impact(g.x, g.z);
            const d2 = Math.hypot(r.x - g.x, r.z - g.z);
            if (d2 < H.radius && r.y < 1.6) {
              const ux = d2 > 0.05 ? (r.x - g.x) / d2 : 1, uz = d2 > 0.05 ? (r.z - g.z) / d2 : 0;
              this.abilityImpact(g, r, { nx: ux, nz: uz, launch: 7 });
            }
            // Chaos: the crater is left burning and more meteorites fall around.
            if (this.phase === 'fight') {
              this.hazard('fire', g.x, g.z, { lasts: 4, from: g.id });
              for (let i = 0; i < 4; i++) this.schedule(0.25 + i * 0.3, 'meteor', i < 2 ? { target: r.id, spread: 3, from: g.id } : { from: g.id });
            }
            finish(0.5);
          }
        }
        break;

      case 'lightning_step':
        if (h.phase === 'charge') {
          if (h.t >= 0.25) {
            let bx = r.x - Math.sin(r.yaw) * 1.5, bz = r.z - Math.cos(r.yaw) * 1.5;
            const rb = Math.hypot(bx, bz), lim = CFG.R - CFG.RADIUS - 0.1;
            if (rb > lim) { bx *= lim / rb; bz *= lim / rb; }
            this.emit('ability_teleport', { from: g.id, x0: g.x, z0: g.z, x1: bx, z1: bz });
            g.x = bx; g.z = bz; g.px = bx; g.pz = bz;
            g.yaw = Math.atan2(r.x - bx, r.z - bz);
            h.phase = 'flurry'; h.t = 0; h.danger = true;
          }
        } else {
          g.yaw = Math.atan2(dx, dz);
          if (dist > 1.5) { g.x += nx * 9 * dt; g.z += nz * 9 * dt; }
          if (h.t >= 0.1 + h.n * 0.13) {
            h.n++;
            if (dist < 2.6 && Math.abs(r.y - g.y) < 1.3) {
              this.abilityImpact(g, r, { nx, nz });
            }
            if (h.n >= H.hits) finish(0.3);
          }
        }
        break;

      case 'charged_lightning':
        if (h.t >= 0.15) {   // an instant of warning and the beam comes out, straight to where it aimed on release
          const along = dx * h.dx + dz * h.dz, side = Math.abs(dx * h.dz - dz * h.dx);
          const far = Math.min(H.range, CFG.R * 2);
          this.emit('lightning', { from: g.id, level: h.level, x0: g.x, z0: g.z, x1: g.x + h.dx * far, z1: g.z + h.dz * far });
          if (along > 0 && along < H.range && side < H.width * (0.6 + h.level * 0.6) + CFG.RADIUS && r.y < 2.2) {
            this.abilityImpact(g, r, { nx: h.dx, nz: h.dz, launch: 3 + h.level * 4, base: H.damage_min + (H.damage_max - H.damage_min) * h.level });
          }
          finish(0.35);
        }
        break;

      case 'feather_storm':
        if (h.phase === 'charge') {
          g.yaw += 18 * dt;
          if (h.t >= 0.4) {
            h.phase = 'wave'; h.t = 0; h.danger = true; h.radius = 0;
            // Chaos: the storm brings lightning all over the arena.
            for (let i = 0; i < 7; i++) this.schedule(0.15 + i * 0.25, 'lightning', i % 2 ? { target: r.id, spread: 2, from: g.id } : { from: g.id });
          }
        } else {
          g.yaw += 26 * dt;
          h.radius = h.t * 10;
          if (!h.landed && Math.abs(h.radius - dist) < 0.7 && r.y < 0.9) {
            h.landed = true;
            this.abilityImpact(g, r, { nx, nz, launch: 5 });
          }
          if (h.radius >= H.radius) finish(0.4);
        }
        break;
    }
  }
}
