// Grabador de clips: avanza la pelea cuadro a cuadro (no depende de la velocidad
// real de la pantalla), dibuja encima un marcador sencillo y lo codifica a MP4.
// Uso desde la consola:  (await import('/js/grabar.js')).grabar(__pelea, { segundos: 20 })
// Sin `destino`, descarga el archivo; con `destino` (una URL), lo envía por POST.
import { CFG, HABILIDADES, NOMBRE_ATAQUE, FURIA_MAX } from './sim.js';

const EQUIPO = [{ nombre: 'BRASA', color: '#e2553a', brillo: '#ff7a2a' }, { nombre: 'ZAFIRO', color: '#4a8df0', brillo: '#5fc4ff' }];
const ceder = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });

export const estado = { fase: 'inactivo', cuadro: 0, total: 0, error: null, bytes: 0 };

export async function grabar(pelea, { segundos = 20, ancho = 1280, alto = 720, fps = 30, destino = null, furiaInicial = 60, captura = null } = {}) {
  const { sim, escena, agentes, procesarEventos, pintarMarcador } = pelea;
  Object.assign(estado, { fase: 'preparando', cuadro: 0, total: Math.round(segundos * fps), error: null, bytes: 0 });
  try {
    const { Muxer, ArrayBufferTarget } = await import('https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.1/+esm');
    const lienzo = document.querySelector('#lienzo');
    const c2 = Object.assign(document.createElement('canvas'), { width: ancho, height: alto });
    const ctx = c2.getContext('2d');

    const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: 'avc', width: ancho, height: alto }, fastStart: 'in-memory' });
    const codificador = new VideoEncoder({
      output: (trozo, meta) => muxer.addVideoChunk(trozo, meta),
      error: (e) => { estado.error = String(e); },
    });
    codificador.configure({ codec: 'avc1.640028', width: ancho, height: alto, bitrate: 3_500_000, framerate: fps });

    // Lo que el marcador necesita recordar de los eventos.
    const aviso = { texto: '', sub: '', lado: 0, t: 0 }, racha = [{ t: 0 }, { t: 0 }];
    const emitir = sim.emitir.bind(sim);
    sim.emitir = (tipo, d = {}) => {
      if (tipo === 'habilidad') Object.assign(aviso, { texto: d.nombre.toUpperCase(), sub: EQUIPO[d.de].nombre, lado: d.de, t: d.sinCorte ? 0.7 : 1.2 });
      if (tipo === 'golpe' && (d.racha >= 2 || d.remate)) racha[d.de] = { n: d.racha, remate: d.remate ? NOMBRE_ATAQUE[d.ataque] : '', t: 1.3 };
      if (tipo === 'fin_ronda' && d.motivo === 'ko') Object.assign(aviso, { texto: '¡K.O.!', sub: `${EQUIPO[d.ganador].nombre} gana la ronda`, lado: d.ganador, t: 3 });
      emitir(tipo, d);
    };

    while (sim.fase !== 'pelea') { sim.paso(); procesarEventos(); }
    sim.gallos.forEach((g) => { g.furia = furiaInicial; });
    estado.fase = 'grabando';
    const dt = 1 / fps, inicio = performance.now();

    for (let i = 0; i < estado.total && !estado.error; i++) {
      sim.paso(); procesarEventos();
      agentes.forEach((a) => a.tic(performance.now()));
      escena.cuadro(sim, 1, dt);
      ctx.drawImage(lienzo, 0, 0, ancho, alto);
      marcador(ctx, sim, ancho, alto, aviso, racha, dt);
      const cuadro = new VideoFrame(c2, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
      codificador.encode(cuadro, { keyFrame: i % (fps * 2) === 0 });
      cuadro.close();
      estado.cuadro = i + 1;
      if (captura && i === captura.cuadro) c2.toBlob((b) => fetch(captura.url, { method: 'POST', body: b, mode: 'no-cors' }), 'image/jpeg', 0.85);
      // Avanza al ritmo real para que los agentes decidan con la misma frecuencia que en una pelea normal.
      do { await ceder(); } while (performance.now() - inicio < (i + 1) * 1000 / fps);
      while (codificador.encodeQueueSize > 6) await ceder();
    }
    sim.emitir = emitir;
    await codificador.flush();
    muxer.finalize();
    pintarMarcador();
    const datos = new Blob([muxer.target.buffer]);
    estado.bytes = datos.size;
    if (estado.error) throw new Error(estado.error);
    if (destino) { estado.fase = 'enviando'; await fetch(destino, { method: 'POST', body: datos, mode: 'no-cors' }); }
    else {
      const enlace = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([muxer.target.buffer], { type: 'video/mp4' })), download: 'gameplay.mp4' });
      enlace.click();
    }
    estado.fase = 'listo';
  } catch (e) {
    estado.error = String(e?.message || e); estado.fase = 'error';
  }
  return estado;
}

function marcador(ctx, sim, W, H, aviso, racha, dt) {
  const u = W / 1280;
  ctx.save();
  ctx.textBaseline = 'middle';
  sim.gallos.forEach((g, i) => {
    const e = EQUIPO[i], w = 480 * u, x = i === 0 ? 40 * u : W - 40 * u - w, y = 26 * u;
    ctx.fillStyle = 'rgba(29,21,16,.8)'; ctx.fillRect(x, y, w, 74 * u);
    ctx.fillStyle = '#f6ead2'; ctx.font = `${30 * u}px Impact, sans-serif`; ctx.textAlign = i === 0 ? 'left' : 'right';
    ctx.fillText(e.nombre, i === 0 ? x + 12 * u : x + w - 12 * u, y + 18 * u);
    ctx.font = `${15 * u}px sans-serif`; ctx.fillStyle = '#f0b23c';
    ctx.fillText('●'.repeat(sim.marcador[i]) + '○'.repeat(CFG.RONDAS_PARA_GANAR - sim.marcador[i]), i === 0 ? x + 110 * u : x + w - 120 * u, y + 18 * u);
    const barra = (fila, alto, frac, color) => {
      const bx = x + 10 * u, bw = w - 20 * u, by = y + fila * u;
      ctx.fillStyle = 'rgba(255,255,255,.14)'; ctx.fillRect(bx, by, bw, alto * u);
      ctx.fillStyle = color; const lw = bw * Math.max(0, Math.min(1, frac));
      ctx.fillRect(i === 0 ? bx : bx + bw - lw, by, lw, alto * u);
    };
    ['#d42a2a', '#f0b21c', '#2fb844', '#2f86f0'].forEach((color, k) => { const f = g.vida / g.vidaMax * 4 - k; if (k === 0 || f > 0) barra(36, 15, f, color); });
    barra(54, 5, g.estamina / CFG.ESTAMINA, '#f0b23c');
    barra(62, 7, g.furia / FURIA_MAX, e.brillo);

    const r = racha[i];
    if (r.t > 0) {
      r.t -= dt;
      const a = Math.min(1, r.t * 3), rx = i === 0 ? 70 * u : W - 70 * u;
      ctx.globalAlpha = a; ctx.textAlign = i === 0 ? 'left' : 'right';
      ctx.font = `${96 * u}px Impact, sans-serif`; ctx.lineWidth = 5 * u; ctx.strokeStyle = '#f6ead2'; ctx.fillStyle = e.color;
      ctx.strokeText(String(r.n), rx, H * 0.36); ctx.fillText(String(r.n), rx, H * 0.36);
      ctx.font = `${26 * u}px Impact, sans-serif`; ctx.fillStyle = '#f6ead2';
      ctx.fillText('GOLPES', rx, H * 0.36 + 62 * u);
      if (r.remate) { ctx.fillStyle = '#f0b23c'; ctx.font = `${34 * u}px Impact, sans-serif`; ctx.fillText(r.remate.toUpperCase(), rx, H * 0.36 + 100 * u); }
      ctx.globalAlpha = 1;
    }
    if (g.trance > 0) {
      const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.85);
      v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, i === 0 ? 'rgba(255,40,20,.5)' : 'rgba(30,110,255,.5)');
      ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
    }
  });
  // Reloj
  ctx.fillStyle = '#1d1510'; ctx.fillRect(W / 2 - 52 * u, 22 * u, 104 * u, 70 * u);
  ctx.fillStyle = '#f6ead2'; ctx.textAlign = 'center'; ctx.font = `${46 * u}px Impact, sans-serif`;
  ctx.fillText(String(Math.ceil(sim.tiempo)), W / 2, 52 * u);
  ctx.fillStyle = '#f0b23c'; ctx.font = `${12 * u}px sans-serif`; ctx.fillText(`RONDA ${sim.ronda}`, W / 2, 80 * u);

  // Banda con el nombre de la habilidad (versión sencilla del corte de ojos).
  if (aviso.t > 0) {
    aviso.t -= dt;
    const e = EQUIPO[aviso.lado], a = Math.min(1, aviso.t * 4);
    ctx.globalAlpha = a;
    ctx.translate(W / 2, H * 0.47); ctx.rotate(aviso.lado === 0 ? -0.07 : 0.07);
    const g = ctx.createLinearGradient(-W / 2, 0, W / 2, 0);
    g.addColorStop(0, e.color); g.addColorStop(1, e.brillo);
    ctx.fillStyle = '#fffaf0'; ctx.fillRect(-W, -66 * u, W * 2, 132 * u);
    ctx.fillStyle = g; ctx.fillRect(-W, -58 * u, W * 2, 116 * u);
    ctx.font = `italic ${78 * u}px Impact, sans-serif`; ctx.textAlign = 'center';
    ctx.lineWidth = 8 * u; ctx.strokeStyle = '#1d1510'; ctx.strokeText(aviso.texto, 0, 8 * u);
    ctx.fillStyle = '#fff'; ctx.fillText(aviso.texto, 0, 8 * u);
    ctx.font = `700 ${18 * u}px sans-serif`; ctx.fillStyle = '#1d1510'; ctx.fillText(aviso.sub, 0, -42 * u);
  }
  ctx.restore();
}
