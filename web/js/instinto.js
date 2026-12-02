// Instinto: reglas simples con el mismo formato de decisión que el LLM. Lo usan el
// agente del navegador y el servidor cuando no hay clave o la API falla.
export function instinto(o, estilo = "agresivo") {
  const yo = o.yo, rv = o.rival, d = rv.distancia, azar = Math.random();
  const agresivo = estilo === "agresivo";
  const lado = azar < 0.5 ? 'rodear_izquierda' : 'rodear_derecha';
  const D = (movimiento, ataque, defensa, dash, pensamiento) => ({ movimiento, ataque, defensa, dash, habilidad: 'ninguna', pensamiento, nota: '' });
  const presion = () => (d > 5
    ? D('presionar', azar < 0.55 ? 'salto_garras' : 'pico', 'bloquear', 'para_atacar', 'Cierro distancia de un salto.')
    : D('presionar', azar < 0.5 ? 'pico' : azar < 0.8 ? 'garras' : 'salto_garras', azar < 0.6 ? 'bloquear' : 'contraatacar', 'no', 'Presión constante, sin dejarlo respirar.'));

  let dec;
  if (rv.estado === 'aturdido') dec = D('presionar', 'garras', 'bloquear', 'para_atacar', 'Está aturdido: garras ya.');
  else if (yo.agotado) dec = D(yo.distancia_a_pared < 2 ? lado : 'retroceder', 'ninguno', 'esquivar', 'no', 'Agotado: me alejo y recargo.');
  else if (yo.estamina < 22) dec = D(yo.distancia_a_pared < 2 ? lado : 'retroceder', 'ninguno', 'saltar', 'no', 'Sin aire. Me alejo para recuperar.');
  else if (yo.distancia_a_pared < 1.6 && d < 4) dec = D(lado, 'pico', 'esquivar', 'para_escapar', 'Estoy contra la pared: salgo por el costado.');
  else if (rv.en_el_aire && d < 6) dec = D(lado, 'garras', 'esquivar', 'no', 'Viene por el aire: me aparto y castigo la caída.');
  else if (rv.estamina === 'baja') dec = D('presionar', 'garras', 'bloquear', 'para_atacar', 'Está sin estamina: le rompo la guardia.');
  else if (rv.distancia_a_pared < 2 && d < 5) dec = D('presionar', 'garras', 'contraatacar', 'no', 'Lo tengo acorralado.');
  else if (agresivo) dec = presion();
  else if (o.tiempo_restante < 12 && yo.vida > rv.vida) dec = D(lado, 'ninguno', 'esquivar', 'para_escapar', 'Voy ganando: corro el reloj.');
  else if (yo.vida < rv.vida - 15 || (o.tiempo_restante < 15 && yo.vida <= rv.vida)) dec = { ...presion(), pensamiento: 'Voy abajo: toca arriesgar.' };
  else if (d > 4.5) dec = D('mantener_distancia', 'pico', 'contraatacar', 'no', 'Espero su error.');
  else dec = D(lado, azar < 0.65 ? 'pico' : 'garras', azar < 0.7 ? 'contraatacar' : 'esquivar', 'para_escapar', 'Rodeo y castigo.');

  // Si el rival tiene una habilidad lista, preparar la respuesta que mejor la evita.
  if (rv.habilidades_listas.length && yo.estamina > 25) dec.defensa = rv.habilidades_listas.some((n) => /Tormenta|Meteoro/.test(n)) ? 'saltar' : 'esquivar';

  // Furia: la definitiva en cuanto está; la básica si el momento es bueno o no vale la pena ahorrar.
  const [basica, definitiva, trance, carga] = yo.habilidades;
  if (definitiva.lista) { dec.habilidad = 'definitiva'; dec.pensamiento = `¡${definitiva.nombre}!`; if (definitiva.nombre.startsWith('Tormenta')) dec.movimiento = 'presionar'; }
  else if (basica.lista && (rv.estado === 'aturdido' || rv.estamina === 'baja' || yo.vida < 40 || (agresivo ? azar < 0.6 : azar < 0.25))) {
    dec.habilidad = 'basica'; dec.pensamiento = `¡${basica.nombre}!`;
  } else if (trance.lista && !o.yo.en_trance && d < 5 && (rv.estado.startsWith('atacando') || azar < 0.3)) {
    dec.habilidad = 'trance'; dec.movimiento = 'presionar'; dec.ataque = azar < 0.5 ? 'pico' : 'garras'; dec.pensamiento = `¡${trance.nombre}!`;
  } else if (carga.lista && d > 5 && yo.furia >= 35 && !rv.estado.startsWith('atacando') && azar < 0.45) {
    dec.habilidad = 'carga'; dec.movimiento = 'mantener_distancia'; dec.pensamiento = `Cargo el ${carga.nombre}.`;
  }
  return dec;
}

