// Instinct: simple rules with the same decision format as the LLM. Used by the
// browser agent and the server when there is no key or the API fails.
export function instinct(o, style = "aggressive") {
  const me = o.me, rv = o.rival, d = rv.distance, roll = Math.random();
  const aggressive = style === "aggressive";
  const side = roll < 0.5 ? 'circle_left' : 'circle_right';
  const D = (movement, attack, defense, dash, thought) => ({ movement, attack, defense, dash, ability: 'none', thought, note: '' });
  const pressure = () => (d > 5
    ? D('pressure', roll < 0.55 ? 'jump_claws' : 'peck', 'block', 'to_attack', 'Cierro distancia de un salto.')
    : D('pressure', roll < 0.5 ? 'peck' : roll < 0.8 ? 'claws' : 'jump_claws', roll < 0.6 ? 'block' : 'counter', 'no', 'Presión constante, sin dejarlo respirar.'));

  let dec;
  if (rv.state === 'stunned') dec = D('pressure', 'claws', 'block', 'to_attack', 'Está aturdido: garras ya.');
  else if (me.exhausted) dec = D(me.wall_distance < 2 ? side : 'retreat', 'no_attack', 'dodge', 'no', 'Agotado: me alejo y recargo.');
  else if (me.stamina < 22) dec = D(me.wall_distance < 2 ? side : 'retreat', 'no_attack', 'jump', 'no', 'Sin aire. Me alejo para recuperar.');
  else if (me.wall_distance < 1.6 && d < 4) dec = D(side, 'peck', 'dodge', 'to_escape', 'Estoy contra la pared: salgo por el costado.');
  else if (rv.airborne && d < 6) dec = D(side, 'claws', 'dodge', 'no', 'Viene por el aire: me aparto y castigo la caída.');
  else if (rv.stamina === 'low') dec = D('pressure', 'claws', 'block', 'to_attack', 'Está sin estamina: le rompo la guardia.');
  else if (rv.wall_distance < 2 && d < 5) dec = D('pressure', 'claws', 'counter', 'no', 'Lo tengo acorralado.');
  else if (aggressive) dec = pressure();
  else if (o.time_left < 12 && me.health > rv.health) dec = D(side, 'no_attack', 'dodge', 'to_escape', 'Voy ganando: corro el reloj.');
  else if (me.health < rv.health - 15 || (o.time_left < 15 && me.health <= rv.health)) dec = { ...pressure(), thought: 'Voy abajo: toca arriesgar.' };
  else if (d > 4.5) dec = D('keep_distance', 'peck', 'counter', 'no', 'Espero su error.');
  else dec = D(side, roll < 0.65 ? 'peck' : 'claws', roll < 0.7 ? 'counter' : 'dodge', 'to_escape', 'Rodeo y castigo.');

  // If the rival has an ability ready, prepare the response that best avoids it.
  if (rv.ready_abilities.length && me.stamina > 25) dec.defense = rv.ready_abilities.some((n) => /Tormenta|Meteoro/.test(n)) ? 'jump' : 'dodge';

  // Rage: the ultimate as soon as it is up; the basic one if the moment is good or it is not worth saving.
  const [basic, ultimate, trance, charge] = me.abilities;
  if (ultimate.ready) { dec.ability = 'ultimate'; dec.thought = `¡${ultimate.name}!`; if (ultimate.name.startsWith('Tormenta')) dec.movement = 'pressure'; }
  else if (basic.ready && (rv.state === 'stunned' || rv.stamina === 'low' || me.health < 40 || (aggressive ? roll < 0.6 : roll < 0.25))) {
    dec.ability = 'basic'; dec.thought = `¡${basic.name}!`;
  } else if (trance.ready && !o.me.in_trance && d < 5 && (rv.state.startsWith('attacking') || roll < 0.3)) {
    dec.ability = 'trance'; dec.movement = 'pressure'; dec.attack = roll < 0.5 ? 'peck' : 'claws'; dec.thought = `¡${trance.name}!`;
  } else if (charge.ready && d > 5 && me.rage >= 35 && !rv.state.startsWith('attacking') && roll < 0.45) {
    dec.ability = 'charge'; dec.movement = 'keep_distance'; dec.thought = `Cargo el ${charge.name}.`;
  }
  return dec;
}

