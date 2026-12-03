// Clip recorder: advances the fight frame by frame (independent of the screen's
// real speed), draws a simple scoreboard on top and encodes it to MP4.
// Usage from the console:  (await import('/js/record.js')).record(__fight, { seconds: 20 })
// Without `target`, it downloads the file; with `target` (a URL), it sends it by POST.
import { CFG, ABILITIES, ATTACK_NAME, RAGE_MAX } from './sim.js';

const TEAM = [{ name: 'BRASA', color: '#e2553a', glow: '#ff7a2a' }, { name: 'ZAFIRO', color: '#4a8df0', glow: '#5fc4ff' }];
const breathe = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });

export const status = { phase: 'idle', frame: 0, total: 0, error: null, bytes: 0 };

export async function record(fight, { seconds = 20, width = 1280, height = 720, fps = 30, target = null, initialRage = 60, capture = null } = {}) {
  const { sim, gameScene, agents, processEvents, renderScore } = fight;
  Object.assign(status, { phase: 'preparing', frame: 0, total: Math.round(seconds * fps), error: null, bytes: 0 });
  try {
    const { Muxer, ArrayBufferTarget } = await import('https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.1/+esm');
    const canvas = document.querySelector('#canvas');
    const c2 = Object.assign(document.createElement('canvas'), { width: width, height: height });
    const ctx = c2.getContext('2d');

    const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: 'avc', width: width, height: height }, fastStart: 'in-memory' });
    const encoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (e) => { status.error = String(e); },
    });
    encoder.configure({ codec: 'avc1.640028', width: width, height: height, bitrate: 3_500_000, framerate: fps });

    // What the scoreboard needs to remember from the events.
    const banner = { text: '', sub: '', side: 0, t: 0 }, streak = [{ t: 0 }, { t: 0 }];
    const emit = sim.emit.bind(sim);
    sim.emit = (type, d = {}) => {
      if (type === 'ability') Object.assign(banner, { text: d.name.toUpperCase(), sub: TEAM[d.from].name, side: d.from, t: d.noCutIn ? 0.7 : 1.2 });
      if (type === 'hit' && (d.streak >= 2 || d.finisher)) streak[d.from] = { n: d.streak, finisher: d.finisher ? ATTACK_NAME[d.attack] : '', t: 1.3 };
      if (type === 'round_end' && d.reason === 'ko') Object.assign(banner, { text: '¡K.O.!', sub: `${TEAM[d.winner].name} gana la ronda`, side: d.winner, t: 3 });
      emit(type, d);
    };

    while (sim.phase !== 'fight') { sim.step(); processEvents(); }
    sim.roosters.forEach((g) => { g.rage = initialRage; });
    status.phase = 'recording';
    const dt = 1 / fps, start = performance.now();

    for (let i = 0; i < status.total && !status.error; i++) {
      sim.step(); processEvents();
      agents.forEach((a) => a.tick(performance.now()));
      gameScene.frame(sim, 1, dt);
      ctx.drawImage(canvas, 0, 0, width, height);
      drawScore(ctx, sim, width, height, banner, streak, dt);
      const frame = new VideoFrame(c2, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();
      status.frame = i + 1;
      if (capture && i === capture.frame) c2.toBlob((b) => fetch(capture.url, { method: 'POST', body: b, mode: 'no-cors' }), 'image/jpeg', 0.85);
      // Advances in real time so the agents decide as often as in a normal fight.
      do { await breathe(); } while (performance.now() - start < (i + 1) * 1000 / fps);
      while (encoder.encodeQueueSize > 6) await breathe();
    }
    sim.emit = emit;
    await encoder.flush();
    muxer.finalize();
    renderScore();
    const data = new Blob([muxer.target.buffer]);
    status.bytes = data.size;
    if (status.error) throw new Error(status.error);
    if (target) { status.phase = 'uploading'; await fetch(target, { method: 'POST', body: data, mode: 'no-cors' }); }
    else {
      const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([muxer.target.buffer], { type: 'video/mp4' })), download: 'gameplay.mp4' });
      link.click();
    }
    status.phase = 'done';
  } catch (e) {
    status.error = String(e?.message || e); status.phase = 'error';
  }
  return status;
}

function drawScore(ctx, sim, W, H, banner, streak, dt) {
  const u = W / 1280;
  ctx.save();
  ctx.textBaseline = 'middle';
  sim.roosters.forEach((g, i) => {
    const e = TEAM[i], w = 480 * u, x = i === 0 ? 40 * u : W - 40 * u - w, y = 26 * u;
    ctx.fillStyle = 'rgba(29,21,16,.8)'; ctx.fillRect(x, y, w, 74 * u);
    ctx.fillStyle = '#f6ead2'; ctx.font = `${30 * u}px Impact, sans-serif`; ctx.textAlign = i === 0 ? 'left' : 'right';
    ctx.fillText(e.name, i === 0 ? x + 12 * u : x + w - 12 * u, y + 18 * u);
    ctx.font = `${15 * u}px sans-serif`; ctx.fillStyle = '#f0b23c';
    ctx.fillText('●'.repeat(sim.score[i]) + '○'.repeat(CFG.ROUNDS_TO_WIN - sim.score[i]), i === 0 ? x + 110 * u : x + w - 120 * u, y + 18 * u);
    const bar = (row, height, frac, color) => {
      const bx = x + 10 * u, bw = w - 20 * u, by = y + row * u;
      ctx.fillStyle = 'rgba(255,255,255,.14)'; ctx.fillRect(bx, by, bw, height * u);
      ctx.fillStyle = color; const lw = bw * Math.max(0, Math.min(1, frac));
      ctx.fillRect(i === 0 ? bx : bx + bw - lw, by, lw, height * u);
    };
    ['#d42a2a', '#f0b21c', '#2fb844', '#2f86f0'].forEach((color, k) => { const f = g.health / g.healthMax * 4 - k; if (k === 0 || f > 0) bar(36, 15, f, color); });
    bar(54, 5, g.stamina / CFG.STAMINA, '#f0b23c');
    bar(62, 7, g.rage / RAGE_MAX, e.glow);

    const r = streak[i];
    if (r.t > 0) {
      r.t -= dt;
      const a = Math.min(1, r.t * 3), rx = i === 0 ? 70 * u : W - 70 * u;
      ctx.globalAlpha = a; ctx.textAlign = i === 0 ? 'left' : 'right';
      ctx.font = `${96 * u}px Impact, sans-serif`; ctx.lineWidth = 5 * u; ctx.strokeStyle = '#f6ead2'; ctx.fillStyle = e.color;
      ctx.strokeText(String(r.n), rx, H * 0.36); ctx.fillText(String(r.n), rx, H * 0.36);
      ctx.font = `${26 * u}px Impact, sans-serif`; ctx.fillStyle = '#f6ead2';
      ctx.fillText('GOLPES', rx, H * 0.36 + 62 * u);
      if (r.finisher) { ctx.fillStyle = '#f0b23c'; ctx.font = `${34 * u}px Impact, sans-serif`; ctx.fillText(r.finisher.toUpperCase(), rx, H * 0.36 + 100 * u); }
      ctx.globalAlpha = 1;
    }
    if (g.trance > 0) {
      const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.85);
      v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, i === 0 ? 'rgba(255,40,20,.5)' : 'rgba(30,110,255,.5)');
      ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
    }
  });
  // Clock
  ctx.fillStyle = '#1d1510'; ctx.fillRect(W / 2 - 52 * u, 22 * u, 104 * u, 70 * u);
  ctx.fillStyle = '#f6ead2'; ctx.textAlign = 'center'; ctx.font = `${46 * u}px Impact, sans-serif`;
  ctx.fillText(String(Math.ceil(sim.time)), W / 2, 52 * u);
  ctx.fillStyle = '#f0b23c'; ctx.font = `${12 * u}px sans-serif`; ctx.fillText(`RONDA ${sim.round}`, W / 2, 80 * u);

  // Band with the ability name (simple version of the eye cut-in).
  if (banner.t > 0) {
    banner.t -= dt;
    const e = TEAM[banner.side], a = Math.min(1, banner.t * 4);
    ctx.globalAlpha = a;
    ctx.translate(W / 2, H * 0.47); ctx.rotate(banner.side === 0 ? -0.07 : 0.07);
    const g = ctx.createLinearGradient(-W / 2, 0, W / 2, 0);
    g.addColorStop(0, e.color); g.addColorStop(1, e.glow);
    ctx.fillStyle = '#fffaf0'; ctx.fillRect(-W, -66 * u, W * 2, 132 * u);
    ctx.fillStyle = g; ctx.fillRect(-W, -58 * u, W * 2, 116 * u);
    ctx.font = `italic ${78 * u}px Impact, sans-serif`; ctx.textAlign = 'center';
    ctx.lineWidth = 8 * u; ctx.strokeStyle = '#1d1510'; ctx.strokeText(banner.text, 0, 8 * u);
    ctx.fillStyle = '#fff'; ctx.fillText(banner.text, 0, 8 * u);
    ctx.font = `700 ${18 * u}px sans-serif`; ctx.fillStyle = '#1d1510'; ctx.fillText(banner.sub, 0, -42 * u);
  }
  ctx.restore();
}
