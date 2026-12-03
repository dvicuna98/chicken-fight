// 3D viewer. It only reads the simulation state and draws it; it never modifies it.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CFG, ABILITIES, angleDiff } from './sim.js';
import { createRooster } from './rooster.js';
import { buildColiseum } from './coliseum.js';

// Material that "burns" the image: colour above 1 so the bloom makes it glow.
const glow = (color, k = 3) => new THREE.MeshBasicMaterial({
  color: new THREE.Color(color).multiplyScalar(k), transparent: true, side: THREE.DoubleSide, depthWrite: false,
});
const lerp = (a, b, k) => a + (b - a) * k;

const SKY = 0xf1c794;

export class GameScene {
  constructor(canvas, palettes, floaters) {
    this.canvas = canvas; this.floatersEl = floaters;
    // Chunky pixels: rendered at 1/N resolution and CSS upscales it without smoothing (0 = sharp).
    const chunky = +(localStorage.getItem('coliseum.pixel') ?? 3);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !chunky });
    this.renderer.setPixelRatio(chunky ? 1 / chunky : Math.min(devicePixelRatio, 2));
    canvas.style.imageRendering = chunky ? 'pixelated' : '';
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(SKY);
    this.scene.fog = new THREE.Fog(0xf3c898, 55, 170);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 300);
    this.camera.position.set(0, 6.6, 17.5);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.minDistance = 3; this.controls.maxDistance = 48;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.04;
    this.controls.target.set(0, 1, 0);
    this.controls.addEventListener('start', () => { if (this.mode !== 'free') this.setMode('free', false); });

    this.mode = 'free'; this.follow = true; this.cineAngle = 0;
    this.keys = new Set(); this.shake = 0; this.hype = 0; this.t = 0;
    this.particles = []; this.texts = [];

    this.setupColiseum();
    this.roosters = palettes.map((p) => { const g = createRooster(p, glow); this.scene.add(g.root); return g; });

    this.geoFeather = new THREE.PlaneGeometry(0.14, 0.3);
    this.geoDust = new THREE.IcosahedronGeometry(0.16, 0);
    this.geoSpark = new THREE.TetrahedronGeometry(0.09, 0);
    this.geoDebris = new THREE.BoxGeometry(0.26, 0.2, 0.3);
    this.geoRing = new THREE.RingGeometry(0.93, 1, 48);
    this.geoBolt = new THREE.BoxGeometry(1, 1, 1);
    this.palettes = palettes; this.shockwaves = []; this.lightnings = []; this.fxClock = 0; this.focus = null;

    // Meteoro reticle and Tormenta feather ring: both are reused.
    this.reticle = new THREE.Mesh(new THREE.RingGeometry(3.25, 3.6, 40), glow(0xff3a1e, 3));
    this.reticle.rotation.x = -Math.PI / 2; this.reticle.position.y = 0.05; this.reticle.visible = false; this.scene.add(this.reticle);
    this.featherRing = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.24, 0.8), glow(0x8fd0ff, 2.6), 56);
    this.featherRing.visible = false; this.featherRing.frustumCulled = false; this.scene.add(this.featherRing);

    // Slashes, beams and pillars of light, and the eye trail during trance.
    this.slashes = []; this.beams = [];
    // Arena hazards (bombs, lightning, meteors, fire): drawn from the state.
    this.hazardVis = new Map();
    this.geoDisc = new THREE.CircleGeometry(1, 40);
    this.geoBomb = new THREE.IcosahedronGeometry(0.45, 1);
    this.geoRock = new THREE.DodecahedronGeometry(0.9, 0);
    this.geoFlame = new THREE.ConeGeometry(0.35, 1.2, 5).translate(0, 0.6, 0);
    this.geoArc = new THREE.RingGeometry(0.78, 1.2, 22, 1, -Math.PI / 2 - 1.05, 2.1);
    this.geoHoop = new THREE.RingGeometry(1.0, 1.6, 36);
    this.geoSpike = new THREE.ConeGeometry(0.11, 1.9, 4);
    this.geoStreak = new THREE.PlaneGeometry(2.8, 0.08);
    this.geoPillar = new THREE.CylinderGeometry(1, 1, 1, 14, 1, true);
    this.geoGhost = new THREE.IcosahedronGeometry(0.5, 0);
    this.trails = this.roosters.map((_, i) => [0, 1].map(() => ({
      points: [], segs: Array.from({ length: 14 }, () => { const m = new THREE.Mesh(this.geoBolt, glow(palettes[i].glow, 6)); m.visible = false; this.scene.add(m); return m; }),
    })));

    // Post-processing: bloom over everything that glows.
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.85, 0.55, 1.0));
    this.composer.addPass(new OutputPass());

    addEventListener('resize', () => this.resize());
    addEventListener('keydown', (e) => { if (e.target.tagName !== 'INPUT') this.keys.add(e.code); });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    this.resize();
  }

  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  setupColiseum() {
    this.environment = buildColiseum(this.scene);   // lights, arena, stands, crowd and sky
  }

  // ───────────── Camera ─────────────
  // Player camera, third person. Locked: behind the rooster looking at the rival.
  // Free: orbits the rooster with the mouse.
  playerCamera(i) {
    this.mode = 'player';
    this.controls.enabled = false;
    this.player ??= { i, locked: true, angle: 0, pitch: 0.35, dist: 4.6 };
    this.player.i = i;
  }
  rotatePlayer(dx, dy) {
    const j = this.player;
    if (this.mode !== 'player' || !j || j.locked) return;
    j.angle -= dx; j.pitch = Math.max(-0.1, Math.min(1.25, j.pitch + dy));
  }
  zoomPlayer(k) { if (this.player) this.player.dist = Math.max(2.6, Math.min(11, this.player.dist * k)); }

  setMode(mode, reposition = true) {
    this.mode = mode;
    this.controls.enabled = true;
    if (this.marker) this.marker.visible = false;
    if (!reposition) return;
    const t = this.controls.target;
    if (mode === 'free') { this.camera.position.set(0, 6.6, 17.5); this.follow = true; }
    if (mode === 'top') { this.camera.position.set(0, 27, 0.5); this.follow = true; this.mode = 'free'; }
  }

  moveCamera(sim, dt) {
    const [a, b] = sim.roosters, cam = this.camera, tgt = this.controls.target;
    const mid = new THREE.Vector3((a.x + b.x) / 2, 1 + Math.max(a.y, b.y) * 0.4, (a.z + b.z) / 2);

    // WASD / arrows: roam the camera around the coliseum.
    const k = this.noRoam ? new Set() : this.keys, v = new THREE.Vector3();   // in player mode, WASD moves the rooster
    const fwd = new THREE.Vector3(); cam.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    if (k.has('KeyW') || k.has('ArrowUp')) v.add(fwd);
    if (k.has('KeyS') || k.has('ArrowDown')) v.sub(fwd);
    if (k.has('KeyD') || k.has('ArrowRight')) v.add(right);
    if (k.has('KeyA') || k.has('ArrowLeft')) v.sub(right);
    if (k.has('KeyE')) v.y += 0.7;
    if (k.has('KeyQ')) v.y -= 0.7;
    if (v.lengthSq() > 0) {
      v.normalize().multiplyScalar(12 * dt);
      if (this.mode !== 'free') this.mode = 'free';
      this.follow = false; cam.position.add(v); tgt.add(v);
      cam.position.y = Math.max(0.6, cam.position.y); tgt.y = Math.max(0.3, tgt.y);
    }

    if (this.mode === 'player') {
      const j = this.player, me = sim.roosters[j.i], other = sim.roosters[1 - j.i];
      const center = new THREE.Vector3(me.x, 1.15 + me.y * 0.6, me.z);
      if (j.locked) {
        const dx = other.x - me.x, dz = other.z - me.z, d = Math.hypot(dx, dz) || 1, k = j.dist / 4.6;
        const obj = new THREE.Vector3(me.x - (dx / d) * 5.4 * k - (dz / d) * 2.3 * k, 3.5 * k + me.y * 0.5, me.z - (dz / d) * 5.4 * k + (dx / d) * 2.3 * k);
        cam.position.lerp(obj, Math.min(1, 5 * dt));
        tgt.lerp(new THREE.Vector3(other.x, 0.9 + other.y * 0.6, other.z), Math.min(1, 7 * dt));
        // When the lock is released, the free camera starts from where it already was.
        j.angle = Math.atan2(cam.position.x - me.x, cam.position.z - me.z);
        j.pitch = Math.max(-0.1, Math.min(1.25, Math.asin(Math.max(-1, Math.min(1, (cam.position.y - center.y) / (cam.position.distanceTo(center) || 1))))));
      } else {
        const c = Math.cos(j.pitch);
        const obj = new THREE.Vector3(center.x + Math.sin(j.angle) * c * j.dist, center.y + Math.sin(j.pitch) * j.dist, center.z + Math.cos(j.angle) * c * j.dist);
        obj.y = Math.max(0.35, obj.y);
        const radial = Math.hypot(obj.x, obj.z), limit = CFG.R + 5;   // keep it out of the stands
        if (radial > limit) { obj.x *= limit / radial; obj.z *= limit / radial; }
        cam.position.lerp(obj, Math.min(1, 14 * dt));
        tgt.lerp(center, Math.min(1, 14 * dt));
      }
      cam.lookAt(tgt);
      if (!this.marker) {   // crosshair over the rival, like a target lock
        this.marker = new THREE.Mesh(new THREE.RingGeometry(0.07, 0.1, 20), glow(0xffffff, 1.15));
        this.marker.material.depthTest = false; this.marker.renderOrder = 5; this.scene.add(this.marker);
      }
      this.marker.visible = j.locked && sim.phase === 'fight';
      this.marker.position.set(other.x, 1.0 + other.y, other.z);
      this.marker.quaternion.copy(cam.quaternion);
      this.marker.scale.setScalar(0.5 + cam.position.distanceTo(this.marker.position) * 0.06);
    } else if (this.mode === 'free') {
      if (this.follow) {
        // The spectator stays in their seat: they only follow the fight with their eyes.
        tgt.lerp(mid, Math.min(1, 3 * dt));
      }
      this.controls.update();
    } else if (this.mode === 'cinematic') {
      this.cineAngle += dt * 0.22;
      const sep = Math.hypot(a.x - b.x, a.z - b.z);
      const rad = 9 + sep * 0.8 + Math.sin(this.cineAngle * 0.7) * 2.5, alt = 4 + Math.sin(this.cineAngle * 0.45) * 2;
      const obj = new THREE.Vector3(mid.x + Math.cos(this.cineAngle) * rad, alt, mid.z + Math.sin(this.cineAngle) * rad);
      cam.position.lerp(obj, Math.min(1, 2.5 * dt)); tgt.lerp(mid, Math.min(1, 4 * dt)); cam.lookAt(tgt);
    } else {
      const me = this.mode === 'rooster0' ? a : b, other = me === a ? b : a;
      const dx = other.x - me.x, dz = other.z - me.z, d = Math.hypot(dx, dz) || 1;
      const obj = new THREE.Vector3(me.x - (dx / d) * 4.2 - (dz / d) * 1.2, 2.7 + me.y * 0.5, me.z - (dz / d) * 4.2 + (dx / d) * 1.2);
      cam.position.lerp(obj, Math.min(1, 4 * dt));
      tgt.lerp(new THREE.Vector3(other.x, 0.9, other.z), Math.min(1, 6 * dt)); cam.lookAt(tgt);
    }
  }

  // ───────────── Effects ─────────────
  spawn(geo, color, pos, n, force, options = {}) {
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(geo, options.glow ? glow(color, options.glow)
        : new THREE.MeshBasicMaterial({ color, transparent: true, side: THREE.DoubleSide }));
      m.position.copy(pos);
      if (options.radius) { m.position.x += (Math.random() - 0.5) * 2 * options.radius; m.position.z += (Math.random() - 0.5) * 2 * options.radius; }
      if (options.scale) m.scale.setScalar(options.scale * (0.6 + Math.random() * 0.8));
      m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      this.scene.add(m);
      this.particles.push({
        m, life: options.life ?? 0.9, total: options.life ?? 0.9, g: options.g ?? 9, grow: options.grow ?? 0,
        v: new THREE.Vector3((Math.random() - 0.5) * force, Math.random() * force * (options.up ?? 0.9), (Math.random() - 0.5) * force),
        spin: (Math.random() - 0.5) * 12,
      });
    }
  }

  // Shockwave at ground level.
  shockwave(x, z, color, radius, life = 0.5, k = 3) {
    const m = new THREE.Mesh(this.geoRing, glow(color, k));
    m.rotation.x = -Math.PI / 2; m.position.set(x, 0.07, z); m.scale.setScalar(0.01);
    this.scene.add(m); this.shockwaves.push({ m, life, total: life, radius });
  }

  // Jagged lightning bolt between two points.
  lightning(a, b, color) {
    const g = new THREE.Group(), material = glow(color, 5), n = 10;
    let prev = a.clone();
    for (let i = 1; i <= n; i++) {
      const p = a.clone().lerp(b, i / n);
      if (i < n) p.add(new THREE.Vector3((Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 1.4));
      const seg = new THREE.Mesh(this.geoBolt, material);
      seg.position.copy(prev).lerp(p, 0.5); seg.lookAt(p);
      seg.scale.set(0.09, 0.09, prev.distanceTo(p)); g.add(seg); prev = p;
    }
    this.scene.add(g); this.lightnings.push({ g, life: 0.32, material });
  }

  // Slash: the glowing arc a hit leaves, in front of the rooster and sweeping from edge to edge.
  slash(g, type, color) {
    const root = new THREE.Group(), spin = new THREE.Group();
    root.position.set(g.x + Math.sin(g.yaw) * 0.55, g.y + 0.85, g.z + Math.cos(g.yaw) * 0.55);
    const side = Math.random() < 0.5 ? 1 : -1;
    root.rotation.y = g.yaw; root.add(spin);
    const piece = (geo, c, k) => { const m = new THREE.Mesh(geo, glow(c, k)); spin.add(m); return m; };
    const arcs = (n, tilt, c = color) => {
      for (let i = 0; i < n; i++) {
        const a = piece(this.geoArc, i === 0 ? 0xffffff : c, i === 0 ? 3 : 4.5);
        a.rotation.x = -Math.PI / 2; a.scale.setScalar(1 - i * 0.16); a.position.y = (i - (n - 1) / 2) * 0.16;
      }
      spin.rotation.z = tilt;
    };
    const spikes = (n) => {
      for (let i = 0; i < n; i++) {
        const p = piece(this.geoSpike, i ? color : 0xffffff, 4.5);
        p.rotation.x = Math.PI / 2; p.position.set((Math.random() - 0.5) * (n > 1 ? 0.9 : 0), (Math.random() - 0.5) * (n > 1 ? 0.7 : 0), 1.0);
      }
    };
    let life = 0.2, sweep = 1.3, grow = 0.5;
    if (type === 'peck') { spikes(1); sweep = 0; life = 0.14; }
    else if (type === 'flurry') { spikes(6); sweep = 0; life = 0.3; grow = 0.2; }
    else if (type === 'feint') { arcs(2, 0.8); const b = piece(this.geoArc, 0xffffff, 4); b.rotation.set(-Math.PI / 2, 0, 0); b.rotation.z = 0; b.position.y = -0.1; sweep = 0.6; }
    else if (type === 'rising') { arcs(3, Math.PI / 2 * side); root.scale.setScalar(1.5); life = 0.28; sweep = 0; grow = 0.9; }
    else if (type === 'tornado') {
      for (let i = 0; i < 3; i++) { const a = piece(this.geoHoop, i ? color : 0xffffff, 4); a.rotation.x = -Math.PI / 2; a.position.y = -0.5 + i * 0.5; a.scale.setScalar(1 - i * 0.2); }
      life = 0.4; sweep = 5; grow = 0.8;
    } else if (type === 'air_claws') { arcs(3, 1.2 * side); root.rotation.x = 0.7; root.scale.setScalar(1.3); life = 0.26; }
    else arcs(3, (0.25 + Math.random() * 0.6) * side);   // claws: three parallel marks
    root.rotation.y -= (sweep / 2) * side;
    this.scene.add(root);
    this.slashes.push({ root, life, total: life, speed: (sweep / life) * side, grow, base: root.scale.x });
  }

  // Cross of streaks at the point of impact, as in fighting games.
  spark(pos, color, n = 3, scale = 1) {
    const root = new THREE.Group(); root.position.copy(pos);
    for (let i = 0; i < n; i++) {
      const r = new THREE.Mesh(this.geoStreak, glow(i ? color : 0xffffff, 5));
      r.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3); root.add(r);
    }
    root.scale.setScalar(0.4 * scale); this.scene.add(root);
    this.slashes.push({ root, life: 0.16, total: 0.16, speed: 0, grow: 2.2, base: 0.4 * scale });
  }

  // Straight beam between two points (laser) and vertical pillar of light.
  beam(a, b, color, thickness = 0.25, life = 0.22) {
    const m = new THREE.Mesh(this.geoBolt, glow(color, 6));
    m.position.copy(a).lerp(b, 0.5); m.lookAt(b); m.scale.set(thickness, thickness, a.distanceTo(b));
    this.scene.add(m); this.beams.push({ m, life, total: life, thickness, axis: 'z' });
  }
  pillar(x, z, color, radius = 0.9, life = 0.55) {
    const m = new THREE.Mesh(this.geoPillar, glow(color, 3.5));
    m.position.set(x, 16, z); m.scale.set(radius, 32, radius);
    this.scene.add(m); this.beams.push({ m, life, total: life, thickness: radius, axis: 'y' });
  }

  // Effects that depend on continuous state (auras, trails, reticle, feather ring).
  stateEffects(sim, dt) {
    this.fxClock += dt;
    const tick = this.fxClock > 0.035; if (tick) this.fxClock = 0;
    let aim = null, storm = null;
    sim.roosters.forEach((g, i) => {
      const p = this.palettes[i], pos = new THREE.Vector3(g.x, g.y + 0.6, g.z);
      const h = g.state === 'ability' ? g.ability : null;
      if (tick && g.state !== 'ko') {
        if (g.rage >= 50) this.spawn(this.geoSpark, p.glow, pos, g.rage >= 100 ? 3 : 1, 1.0, { g: -6, life: 0.7, glow: 3.5, radius: 0.6, up: 0.2 });
        if (g.burn > 0) this.spawn(this.geoSpark, 0xff6a1e, pos, 2, 1.6, { g: -7, life: 0.5, glow: 4, radius: 0.3, scale: 1.6 });
      }
      // Afterimages when moving very fast: dash, trance or rush.
      const speed = Math.hypot(g.vx, g.vz);
      if (tick && (g.state === 'dash' || (g.trance > 0 && speed > 2) || (h && h.phase === 'rush'))) {
        this.spawn(this.geoGhost, p.glow, new THREE.Vector3(g.x, g.y + 0.75, g.z), 1, 0, { g: 0, life: 0.26, glow: 1.4, scale: 1.3 });
      }
      // Charging the lightning: growing aura, rising sparks and discharges once it is high.
      if (g.state === 'charge') {
        const n = g.charge.level;
        this.spawn(this.geoSpark, p.glow, new THREE.Vector3(g.x, 0.2, g.z), 2 + Math.round(n * 5), 1.5, { g: -9 - n * 8, life: 0.6, glow: 4 + n * 2, radius: 0.9 + n * 0.8, up: 0.3, scale: 1 + n });
        if (tick) {
          this.shockwave(g.x, g.z, p.glow, 1.2 + n * 2.2, 0.22, 2.5);
          if (n > 0.45 && Math.random() < 0.6) {
            const a = Math.random() * 6.28, d = 1.5 + n * 2;
            this.lightning(pos, new THREE.Vector3(g.x + Math.cos(a) * d, Math.random() * 2.5, g.z + Math.sin(a) * d), p.glow);
          }
        }
        this.shake = Math.max(this.shake, n * 0.12);
      }
      if (tick && g.trance > 0) this.spawn(this.geoSpark, p.glow, pos, 2, 2.5, { g: -3, life: 0.4, glow: 5, radius: 0.5 });
      // Recharging: aura rising from the ground, column of light, shockwaves and levitating pebbles.
      if (g.state === 'recharge') {
        this.spawn(this.geoSpark, p.glow, new THREE.Vector3(g.x, 0.1, g.z), 4, 1.3, { g: -15, life: 0.7, glow: 5, radius: 0.9, up: 0.4, scale: 1.7 });
        if (tick) {
          this.shockwave(g.x, g.z, p.glow, 2.6, 0.3, 2.2);
          if (Math.random() < 0.4) this.pillar(g.x, g.z, p.glow, 0.9, 0.28);
          this.spawn(this.geoDebris, 0x9a6038, new THREE.Vector3(g.x, 0.1, g.z), 1, 1.2, { g: -4, life: 0.9, radius: 1.6, up: 0.6 });
          if (Math.random() < 0.3) { const a = Math.random() * 6.28; this.lightning(pos, new THREE.Vector3(g.x + Math.cos(a) * 2, Math.random() * 2.4, g.z + Math.sin(a) * 2), p.glow); }
        }
        this.shake = Math.max(this.shake, 0.07);
      }
      if (tick && g.exhausted && g.state !== 'ko' && Math.random() < 0.5) this.spawn(this.geoDust, 0xbfe4ff, new THREE.Vector3(g.x, g.y + 1.3, g.z), 1, 1.8, { life: 0.5, g: 6, scale: 0.5 });
      if (!h) return;
      if (h.key === 'fire_spurs') {
        this.spawn(this.geoSpark, h.phase === 'rush' ? 0xff7a1e : 0xffc23c, pos, h.phase === 'rush' ? 6 : 2, 3, { g: -3, life: 0.55, glow: 4.5, radius: 0.5, scale: 2.2 });
        if (h.phase === 'rush') this.spawn(this.geoDust, 0xd9c08f, new THREE.Vector3(g.x, 0.2, g.z), 1, 2, { life: 0.5, g: -0.5, grow: 3 });
      } else if (h.key === 'meteor') {
        if (h.phase !== 'recovery') { aim = h; this.spawn(this.geoSpark, 0xff5a1e, pos, 5, 2.5, { g: -2, life: 0.6, glow: 5, radius: 0.4, scale: 2.6 }); }
      } else if (h.key === 'lightning_step') {
        if (tick) this.spawn(this.geoSpark, 0x9fe4ff, pos, 4, 6, { g: 0, life: 0.25, glow: 5, radius: 0.5 });
      } else if (h.key === 'feather_storm') {
        if (h.phase === 'wave') storm = { g, h };
        if (tick) this.spawn(this.geoFeather, 0xbfe6ff, pos, 3, 7, { g: 1, life: 0.45, glow: 2.5, radius: 0.5 });
      }
    });

    this.drawHazards(sim);
    this.reticle.visible = !!aim;
    if (aim) {
      this.reticle.position.set(aim.tx, 0.05, aim.tz);
      this.reticle.scale.setScalar((ABILITIES.meteor.radius / 3.6) * (aim.phase === 'fall' ? 1 : 1.25 + Math.sin(this.t * 30) * 0.08));
      this.reticle.rotation.z += dt * 3;
    }
    this.featherRing.visible = !!storm;
    if (storm) {
      const { g, h } = storm, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
      const one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3();
      for (let j = 0; j < 56; j++) {
        const a = (j / 56) * Math.PI * 2 + this.t * 5;
        v.set(g.x + Math.cos(a) * h.radius, 0.45 + Math.sin(j * 1.7 + this.t * 20) * 0.2, g.z + Math.sin(a) * h.radius);
        e.set(Math.PI / 2, 0, -a + this.t * 14); q.setFromEuler(e);
        m4.compose(v, q, one); this.featherRing.setMatrixAt(j, m4);
      }
      this.featherRing.instanceMatrix.needsUpdate = true;
      if (tick) this.shockwave(g.x, g.z, 0x8fd0ff, h.radius + 0.3, 0.18, 2);
    }
  }

  // Ground mark of each hazard, with its fill growing until it blows up, and its object (bomb, rock, flames).
  drawHazards(sim) {
    const alive = new Set();
    for (const p of sim.hazards ?? []) {
      alive.add(p.id);
      let v = this.hazardVis.get(p.id);
      if (!v) { v = this.createHazard(p); this.hazardVis.set(p.id, v); }
      const k = 1 - Math.max(0, p.t) / p.total, elapsed = p.total - p.t;
      if (p.type === 'fire') {
        const size = p.radius * Math.min(1, elapsed / 0.3, p.t / 0.5);
        v.disc.scale.setScalar(Math.max(0.01, size)); v.disc.material.opacity = 0.4 + Math.sin(this.t * 9 + p.id) * 0.12;
        v.flames.forEach((l, j) => { const s = (0.7 + Math.sin(this.t * 13 + j * 1.7) * 0.3) * Math.min(1, p.t / 0.5); l.scale.set(s, s * (1.1 + Math.sin(this.t * 17 + j) * 0.5), s); l.rotation.y = this.t * 2 + j; });
        if (Math.random() < 0.6) this.spawn(this.geoSpark, 0xff8a2a, new THREE.Vector3(p.x, 0.2, p.z), 1, 1.5, { g: -8, life: 0.6, glow: 4, radius: p.radius * 0.8, scale: 1.5 });
        continue;
      }
      v.ring.material.opacity = 0.7 + Math.sin(this.t * (8 + k * 34)) * 0.3; v.ring.rotation.z = this.t * 1.5;
      v.fill.scale.setScalar(Math.max(0.01, k) * p.radius); v.fill.material.opacity = 0.2 + k * 0.4;
      if (p.type === 'bomb') {
        const drop = Math.max(0, 1 - elapsed / 0.3);
        v.body.position.y = 0.45 + drop * drop * 9 + Math.abs(Math.sin(elapsed * 9)) * 0.12 * (1 - k);
        v.body.scale.setScalar(1 + k * 0.3 * (0.5 + 0.5 * Math.sin(this.t * (10 + k * 40))));
        v.sparkMesh.visible = Math.sin(this.t * (12 + k * 50)) > -0.2; v.sparkMesh.rotation.y = this.t * 9;
        if (Math.random() < 0.4) this.spawn(this.geoSpark, 0xffd23c, new THREE.Vector3(p.x, v.body.position.y + 0.7, p.z), 1, 2, { life: 0.3, g: 6, glow: 5 });
      } else if (p.type === 'meteor') {
        const q = k * k;
        v.rock.position.set((1 - q) * 7, 0.6 + (1 - q) * 30, (1 - q) * -5); v.rock.rotation.x += 0.2; v.rock.rotation.z += 0.13;
        this.spawn(this.geoSpark, 0xff6a1e, v.rock.getWorldPosition(new THREE.Vector3()), 2, 2, { g: -2, life: 0.5, glow: 5, radius: 0.4, scale: 2.4 });
      } else if (p.type === 'lightning' && Math.random() < 0.12 + k * 0.25) {
        const a = Math.random() * 6.28, b = Math.random() * 6.28, rr = p.radius * 0.9;
        this.lightning(new THREE.Vector3(p.x + Math.cos(a) * rr, 0.2, p.z + Math.sin(a) * rr), new THREE.Vector3(p.x + Math.cos(b) * rr, 0.6 + Math.random(), p.z + Math.sin(b) * rr), 0xfff07a);
      }
    }
    for (const [id, v] of this.hazardVis) {
      if (alive.has(id)) continue;
      this.scene.remove(v.g); v.g.traverse((o) => o.material?.dispose()); this.hazardVis.delete(id);
    }
  }

  createHazard(p) {
    const g = new THREE.Group(); g.position.set(p.x, 0, p.z); this.scene.add(g);
    const color = { bomb: 0xff3a1e, lightning: 0xfff07a, meteor: 0xff7a1e, fire: 0xff5a1e }[p.type];
    const plane = (geo, k, y) => { const m = new THREE.Mesh(geo, glow(color, k)); m.rotation.x = -Math.PI / 2; m.position.y = y; g.add(m); return m; };
    const v = { g };
    if (p.type === 'fire') {
      v.disc = plane(this.geoDisc, 1.5, 0.045);
      v.flames = Array.from({ length: 9 }, (_, j) => {
        const l = new THREE.Mesh(this.geoFlame, glow(j % 3 ? 0xff7a1e : 0xffd23c, 3));
        const a = (j / 9) * 6.28, d = j ? p.radius * (0.3 + (j % 3) * 0.25) : 0;
        l.position.set(Math.cos(a) * d, 0, Math.sin(a) * d); g.add(l); return l;
      });
      return v;
    }
    v.ring = plane(this.geoRing, 3.2, 0.06); v.ring.scale.setScalar(p.radius);
    v.fill = plane(this.geoDisc, 1.3, 0.05);
    if (p.type === 'bomb') {
      v.body = new THREE.Mesh(this.geoBomb, new THREE.MeshStandardMaterial({ color: 0x23232b, roughness: 0.35, metalness: 0.6, flatShading: true }));
      v.body.castShadow = true; v.body.position.y = 9; g.add(v.body);
      const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.3, 5), new THREE.MeshStandardMaterial({ color: 0xc9a25e })); fuse.position.y = 0.55; v.body.add(fuse);
      v.sparkMesh = new THREE.Mesh(this.geoSpark, glow(0xffe08a, 6)); v.sparkMesh.position.y = 0.75; v.sparkMesh.scale.setScalar(2.4); v.body.add(v.sparkMesh);
    } else if (p.type === 'meteor') {
      v.rock = new THREE.Mesh(this.geoRock, glow(0xff6a1e, 2.4)); v.rock.position.y = 30; g.add(v.rock);
    }
    return v;
  }

  floatText(text, pos, cls) {
    const el = document.createElement('div');
    el.className = `floater ${cls}`; el.textContent = text;
    this.floatersEl.appendChild(el);
    this.texts.push({ el, pos: pos.clone(), life: 0.9 });
  }

  handleEvent(ev, sim, palettes) {
    const g = ev.a !== undefined ? sim.roosters[ev.a] : sim.roosters[ev.from];
    const pos = g ? new THREE.Vector3(g.x, g.y + 0.9, g.z) : null;
    switch (ev.type) {
      case 'hit':
        this.spawn(this.geoFeather, palettes[ev.a].body, pos, ev.attack === 'peck' ? 7 : 14, 6, { g: 6, life: 1.1 });
        this.spawn(this.geoFeather, palettes[ev.a].tail, pos, 4, 5, { g: 6, life: 1.1 });
        this.roosters[ev.a].flash = 1;
        this.shake = Math.max(this.shake, ev.attack === 'peck' ? 0.12 : 0.3);
        this.hype = Math.min(1, this.hype + (ev.attack === 'peck' ? 0.35 : 0.7));
        this.floatText(`-${ev.damage}`, pos, ev.attack === 'peck' ? 'damage' : 'damage strong');
        this.spark(pos, palettes[ev.from].glow, ev.finisher ? 6 : ev.attack === 'peck' ? 2 : 4, ev.finisher ? 1.7 : 1);
        this.spawn(this.geoSpark, palettes[ev.from].glow, pos, ev.finisher ? 26 : 8, ev.finisher ? 11 : 6, { life: 0.45, g: 4, glow: 5, scale: 1.4 });
        if (ev.finisher) {
          const at = sim.roosters[ev.from], dir = new THREE.Vector3(g.x - at.x, 0, g.z - at.z).normalize();
          this.beam(pos.clone().addScaledVector(dir, -3), pos.clone().addScaledVector(dir, 9), palettes[ev.from].glow, 0.3);
          this.beam(pos.clone().addScaledVector(dir, -3), pos.clone().addScaledVector(dir, 9), 0xffffff, 0.1);
          this.shockwave(g.x, g.z, palettes[ev.from].glow, 3.4, 0.4);
          if (ev.attack === 'rising') this.pillar(g.x, g.z, palettes[ev.from].glow, 0.7, 0.45);
          this.shake = Math.max(this.shake, 0.55); this.hype = 1;
        }
        if (ev.special) {
          this.spawn(this.geoSpark, palettes[ev.from].glow, pos, 18, 9, { life: 0.5, g: 3, glow: 5, scale: 1.8 });
          this.shockwave(g.x, g.z, palettes[ev.from].glow, 2.4, 0.3);
          this.shake = Math.max(this.shake, 0.45); this.hype = 1;
        }
        break;
      case 'slash':
        this.slash(g, ev.attack, palettes[ev.from].glow);
        break;
      case 'explosion': {
        const ground = new THREE.Vector3(ev.x, 0.4, ev.z);
        if (ev.kind === 'lightning') {
          const sky = new THREE.Vector3(ev.x + (Math.random() - 0.5) * 5, 28, ev.z + (Math.random() - 0.5) * 5), s = new THREE.Vector3(ev.x, 0, ev.z);
          this.lightning(sky, s, 0xfff7b0); this.lightning(sky, s, 0xffffff); this.lightning(sky, s, 0x9fe4ff);
          this.pillar(ev.x, ev.z, 0xfff7b0, 0.35, 0.3); this.pillar(ev.x, ev.z, 0xffffff, 0.12, 0.25);
          this.shockwave(ev.x, ev.z, 0xfff07a, ev.radius * 1.4, 0.4, 2);
          this.spawn(this.geoSpark, 0xfff07a, ground, 20, 10, { life: 0.5, g: 6, glow: 3.5, scale: 1.6 });
          this.shake = Math.max(this.shake, 0.6);
        } else {
          const met = ev.kind === 'meteor', c = met ? 0xff7a1e : 0xff4a1e;
          this.shockwave(ev.x, ev.z, c, ev.radius * 1.2, 0.45, 2); this.shockwave(ev.x, ev.z, 0xffe08a, ev.radius * 2, 0.7, 1.4); this.shockwave(ev.x, ev.z, 0xffffff, ev.radius * 2.8, 0.9, 0.7);
          this.pillar(ev.x, ev.z, c, met ? 0.8 : 0.45, met ? 0.5 : 0.3); this.pillar(ev.x, ev.z, 0xffffff, 0.16, 0.25);
          this.spawn(this.geoSpark, c, ground, 32, 14, { life: 0.8, g: 6, glow: 3, scale: 2.4 });
          this.spawn(this.geoSpark, 0xffe08a, ground, 14, 9, { life: 0.6, g: 2, glow: 3.5, scale: 1.6 });
          this.spawn(this.geoDebris, 0x8a5634, ground, 26, 13, { life: 1.5, g: 16, up: 1.3 });
          this.spawn(this.geoDust, 0xc99a70, ground, 18, 7, { life: 1.2, g: 0, grow: 4, radius: 1.5, up: 0.3 });
          this.floatText(met ? '¡CRASH!' : '¡BOOM!', new THREE.Vector3(ev.x, 1.6, ev.z), 'info strong');
          this.shake = Math.max(this.shake, met ? 1.1 : 0.95);
        }
        this.hype = 1;
        break;
      }
      case 'arena_hit':
        this.spawn(this.geoFeather, palettes[ev.a].body, pos, 14, 7, { g: 6, life: 1.1 });
        this.spawn(this.geoFeather, palettes[ev.a].tail, pos, 5, 6, { g: 6, life: 1.1 });
        this.roosters[ev.a].flash = 1; if (ev.blocked) this.roosters[ev.a].shieldHit = 1;
        this.floatText(`-${ev.damage}`, pos, 'damage strong');
        break;
      case 'recharge':
        this.shockwave(g.x, g.z, palettes[ev.from].glow, 3, 0.4); this.shockwave(g.x, g.z, 0xffffff, 1.6, 0.3, 1.3);
        this.pillar(g.x, g.z, palettes[ev.from].glow, 1.1, 0.5);
        this.spawn(this.geoDust, 0xc99a70, new THREE.Vector3(g.x, 0.15, g.z), 8, 4, { life: 0.6, g: -0.5, grow: 3, up: 0.3 });
        break;
      case 'exhausted':
        this.floatText('¡AGOTADO!', pos, 'info strong');
        this.spawn(this.geoDust, 0xbfe4ff, pos, 6, 3, { life: 0.6, g: 5, scale: 0.6 });
        break;
      case 'arena_event': this.hype = 1; this.shake = Math.max(this.shake, 0.3); break;
      case 'shield_break':
        this.spawn(this.geoSpark, palettes[ev.a].glow, pos, 34, 10, { life: 0.7, g: 8, glow: 4, scale: 2.6 });
        this.pillar(g.x, g.z, 0xffffff, 0.8, 0.4);
        this.floatText('¡IMBLOQUEABLE!', pos, 'info strong');
        break;
      case 'charge':
        this.shockwave(g.x, g.z, palettes[ev.from].glow, 2.2, 0.35);
        break;
      case 'lightning': {
        const c = palettes[ev.from].glow, n = ev.level;
        const a = new THREE.Vector3(ev.x0, 0.95, ev.z0), b = new THREE.Vector3(ev.x1, 0.95, ev.z1);
        this.beam(a, b, c, 0.5 + n * 1.3, 0.3 + n * 0.25);          // the beam
        this.beam(a, b, 0xffffff, 0.2 + n * 0.5, 0.25 + n * 0.2);     // its white core
        this.lightning(a, b, c); if (n > 0.5) this.lightning(a, b, 0xffffff);
        this.shockwave(ev.x0, ev.z0, c, 2 + n * 3, 0.4); this.shockwave(ev.x1, ev.z1, c, 2 + n * 4, 0.5);
        this.spawn(this.geoSpark, c, a, 16 + Math.round(n * 30), 8 + n * 8, { life: 0.6, g: 2, glow: 5, scale: 1.6 + n });
        for (let i = 1; i < 8; i++) this.spawn(this.geoSpark, c, a.clone().lerp(b, i / 8), 4, 4, { life: 0.5, g: -2, glow: 5, radius: 0.4 });
        this.shake = Math.max(this.shake, 0.3 + n * 0.7); this.hype = 1;
        break;
      }
      case 'ability':
        if (ev.noCutIn) break;
        if (ev.trance) {
          this.pillar(g.x, g.z, palettes[ev.from].glow, 1.2, 0.7);
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2, o = new THREE.Vector3(g.x, 0.9, g.z);
            this.beam(o, new THREE.Vector3(g.x + Math.cos(a) * 14, 0.9 + Math.sin(i * 2.3) * 2, g.z + Math.sin(a) * 14), palettes[ev.from].glow, 0.12, 0.45);
          }
        }
        this.focus = { i: ev.from, t: 1.0 };
        this.shockwave(g.x, g.z, palettes[ev.from].glow, 3.2, 0.6);
        this.shockwave(g.x, g.z, 0xffffff, 1.8, 0.4, 1.3);
        this.spawn(this.geoSpark, palettes[ev.from].glow, pos, 28, 8, { life: 0.7, g: -2, glow: 5, scale: 1.6 });
        this.hype = 1;
        break;
      case 'ability_impact': {
        const ground = new THREE.Vector3(ev.x, 0.4, ev.z), strong = ev.key === 'meteor';
        this.shockwave(ev.x, ev.z, 0xff7a1e, strong ? 5 : 3.2, 0.45, 4);
        this.shockwave(ev.x, ev.z, 0xffe08a, strong ? 8.5 : 4.5, 0.7, 2.5);
        this.spawn(this.geoSpark, 0xff6a1e, ground, strong ? 46 : 26, strong ? 14 : 9, { life: 0.8, g: 6, glow: 5, scale: 2.4 });
        if (strong) {
          this.pillar(ev.x, ev.z, 0xff7a1e, 2.2, 0.8); this.pillar(ev.x, ev.z, 0xffffff, 0.8, 0.6);
          this.shockwave(ev.x, ev.z, 0xffffff, 11, 0.9, 1.1);
          this.spawn(this.geoDebris, 0xc9a25e, ground, 28, 13, { life: 1.5, g: 16, up: 1.3 });
          this.spawn(this.geoDust, 0xd9c08f, ground, 18, 7, { life: 1.1, g: 0, grow: 4, radius: 1.5, up: 0.3 });
        }
        this.shake = strong ? 1.1 : 0.6; this.hype = 1;
        break;
      }
      case 'ability_teleport': {
        const a = new THREE.Vector3(ev.x0, 0.8, ev.z0), b = new THREE.Vector3(ev.x1, 0.8, ev.z1);
        this.lightning(a, b, 0x9fe4ff); this.lightning(a, b, 0xffffff);
        this.lightning(new THREE.Vector3(ev.x1, 9, ev.z1), b, 0x9fe4ff);
        [a, b].forEach((p) => { this.spawn(this.geoSpark, 0x9fe4ff, p, 20, 9, { life: 0.4, g: 0, glow: 5 }); this.shockwave(p.x, p.z, 0x9fe4ff, 2.2, 0.35); });
        this.shake = Math.max(this.shake, 0.3);
        break;
      }
      case 'block':
        this.spawn(this.geoSpark, 0xffe08a, pos, 8, 5, { life: 0.4, g: 4 });
        this.floatText('BLOQUEO', pos, 'info'); this.hype = Math.min(1, this.hype + 0.2);
        this.roosters[ev.a].shieldHit = 1; this.spark(pos, 0xffe08a, 3, 0.9);
        break;
      case 'guard_break':
        this.spawn(this.geoSpark, 0xff7a3a, pos, 16, 7, { life: 0.6, g: 4 });
        this.floatText('¡GUARDIA ROTA!', pos, 'info strong'); this.shake = 0.3; this.hype = 1;
        this.spawn(this.geoSpark, palettes[ev.a].glow, pos, 30, 10, { life: 0.7, g: 8, glow: 4, scale: 2.6 });
        this.pillar(g.x, g.z, 0xff7a3a, 0.6, 0.4);
        break;
      case 'dodge': this.floatText('ESQUIVA', pos, 'info'); break;
      case 'wall':
        this.spawn(this.geoDust, 0xcdb48a, pos, 8, 4, { life: 0.7, g: 1, grow: 2.5 });
        this.floatText(`-${ev.damage}`, pos, 'damage'); this.shake = 0.35; this.hype = 1;
        break;
      case 'dash': case 'land': case 'jump':
        this.spawn(this.geoDust, 0xd9c08f, new THREE.Vector3(g.x, 0.15, g.z), ev.type === 'dash' ? 6 : 4, 2.5, { life: 0.5, g: -0.5, grow: 3, up: 0.3 });
        break;
      case 'round_end':
        this.hype = 1; this.shake = 0.4;
        if (ev.reason === 'ko' && ev.winner !== null) {
          const k = sim.roosters[1 - ev.winner], c = palettes[ev.winner].glow;
          this.pillar(k.x, k.z, c, 1.6, 1.1); this.pillar(k.x, k.z, 0xffffff, 0.6, 0.9);
          [3, 6, 10].forEach((r, i) => this.shockwave(k.x, k.z, i ? c : 0xffffff, r, 0.5 + i * 0.25));
          this.spawn(this.geoSpark, c, new THREE.Vector3(k.x, 1, k.z), 60, 16, { life: 1.1, g: 5, glow: 5, scale: 2.4 });
          this.shake = 1.0;
        }
        break;
    }
  }

  // ───────────── Rooster animation from its state ─────────────
  pose(vis, g, alpha, dt) {
    const x = lerp(g.px, g.x, alpha), y = lerp(g.py, g.y, alpha), z = lerp(g.pz, g.z, alpha);
    vis.root.position.set(x, y, z);
    vis.yaw += angleDiff(g.yaw, vis.yaw) * Math.min(1, 20 * dt);
    vis.root.rotation.y = vis.yaw;
    vis.phase += dt;
    const speed = Math.hypot(g.vx, g.vz);
    const o = { lean: 0, roll: 0, neck: 0.15, legs: 0, wings: 0.08, shield: 0, crouch: 0 };
    let rate = 14, step = 0;

    if (g.state === 'ko') { o.roll = 1.45; o.legs = -0.7; o.wings = 0.9; o.neck = 0.9; rate = 6; }
    else if (g.state === 'stunned') { o.lean = -0.35; o.roll = Math.sin(vis.phase * 22) * 0.18; o.wings = 0.7; o.neck = -0.3; rate = 25; }
    else if (g.state === 'dash') { o.lean = 0.65; o.wings = 0.55; o.neck = 0.7; rate = 30; }
    else if (g.state === 'ability') {
      const { key, phase } = g.ability; rate = 30;
      if (key === 'fire_spurs') { o.lean = phase === 'charge' ? -0.45 : 0.75; o.wings = phase === 'charge' ? 1.2 : 0.7; o.legs = phase === 'rush' ? -1.1 : 0; o.crouch = phase === 'charge' ? 0.2 : 0; }
      else if (key === 'meteor') { o.lean = phase === 'charge' ? -0.6 : 0.5; o.wings = 1.3; o.legs = phase === 'fall' ? -1.4 : -0.3; }
      else if (key === 'lightning_step') { o.lean = 0.35; o.neck = phase === 'flurry' ? 0.4 + Math.sin(vis.phase * 48) * 0.9 : -0.4; o.wings = 0.5; }
      else if (key === 'charged_lightning') { o.neck = 0.9; o.lean = 0.3; o.wings = 1.3; o.crouch = 0.15; }
      else { o.wings = 1.4; o.lean = -0.1; o.neck = -0.2; }
    }
    else if (g.state === 'recharge') { o.crouch = 0.24; o.wings = 1.25 + Math.sin(vis.phase * 45) * 0.1; o.neck = -0.5; o.lean = -0.22; rate = 20; }
    else if (g.state === 'charge') { o.crouch = 0.28; o.wings = 1.0 + Math.sin(vis.phase * 50) * 0.12; o.neck = -0.35; o.lean = -0.1; rate = 20; }
    else if (g.state === 'block') { o.crouch = 0.22; o.shield = 1.15; o.wings = 0.35; o.neck = 0.55; rate = 30; }
    else if (g.state === 'attack') {
      const { type, phase } = g.attack; rate = 34;
      if (type === 'peck') {
        if (phase === 'prep') { o.neck = -0.55; o.lean = -0.12; }
        else if (phase === 'active') { o.neck = 1.35; o.lean = 0.4; }
        else { o.neck = 0.7; o.lean = 0.15; rate = 10; }
      } else if (type === 'claws') {
        if (phase === 'prep') { o.lean = -0.4; o.crouch = 0.18; o.wings = 0.6; }
        else if (phase === 'active') { o.lean = -0.95; o.legs = -1.45; o.wings = 1.25; }
        else { o.lean = -0.3; o.legs = -0.4; o.wings = 0.5; rate = 10; }
      } else if (type === 'flurry') { o.lean = 0.35; o.neck = phase === 'prep' ? -0.5 : 0.4 + Math.sin(vis.phase * 60) * 0.95; o.wings = 0.5; }
      else if (type === 'rising') {
        if (phase === 'prep') { o.crouch = 0.3; o.lean = 0.3; } else { o.lean = -1.15; o.legs = -1.7; o.wings = 1.4; }
      } else if (type === 'tornado') { o.wings = 1.5; o.legs = phase === 'prep' ? 0 : -1.2; o.lean = -0.2; if (phase === 'active') vis.spin += dt * 30; }
      else if (type === 'feint') { o.neck = phase === 'prep' ? -0.6 : 1.3; o.lean = phase === 'prep' ? -0.3 : 0.55; o.wings = 0.9; }
      else { o.lean = -0.85; o.legs = -1.35; o.wings = 1.2 + Math.sin(vis.phase * 40) * 0.2; }
      if (type !== 'tornado' || phase !== 'active') vis.spin = 0;
    } else if (!g.onGround) { o.wings = 0.7 + Math.sin(vis.phase * 32) * 0.55; o.legs = -0.3; o.lean = g.vy > 0 ? -0.15 : 0.15; rate = 30; }
    else if (g.exhausted) {   // out of breath: head down, wings drooping, panting
      if (speed > 0.4) step = Math.sin(vis.phase * 6) * 0.6;
      o.lean = 0.38; o.neck = 0.75 + Math.sin(vis.phase * 9) * 0.12; o.wings = 0.3; o.crouch = 0.1 + Math.sin(vis.phase * 9) * 0.03;
    }
    else if (speed > 0.4) { step = Math.sin(vis.phase * (7 + speed * 1.6)); o.lean = 0.12; o.neck = 0.15 + Math.abs(step) * 0.18; }
    else { o.neck = 0.12 + Math.sin(vis.phase * 2.2) * 0.06; }

    const k = Math.min(1, rate * dt), p = vis.pose;
    for (const c in o) p[c] = lerp(p[c], o[c], k);
    vis.tilt.rotation.set(p.lean, 0, p.roll);
    vis.tilt.position.y = 0.5 - p.crouch + (step ? Math.abs(step) * 0.05 : 0);
    vis.tilt.scale.set(1, 1, g.state === 'dash' ? 1.25 : 1);
    vis.neck.rotation.x = p.neck;
    vis.legs[0].rotation.x = p.legs + step * 0.7 - p.lean * 0.8;
    vis.legs[1].rotation.x = p.legs - step * 0.7 - p.lean * 0.8;
    vis.wings[0].rotation.set(-p.shield, 0, -p.wings);
    vis.wings[1].rotation.set(-p.shield, 0, p.wings);
    vis.tail.rotation.x = Math.sin(vis.phase * 3) * 0.05 - p.lean * 0.3;
    vis.animate(p, step, vis.phase, speed);
    vis.marker.position.y = 2.3 + Math.sin(vis.phase * 3) * 0.08; vis.marker.rotation.y += dt * 2;
    vis.marker.visible = g.state !== 'ko';

    // Body glow: white flash when hit + aura in the colour of its rage.
    vis.flash = Math.max(0, vis.flash - dt * 6);
    const aura = g.state === 'recharge' ? 1.0 + Math.sin(vis.phase * 30) * 0.3 : g.state === 'charge' ? 0.3 + g.charge.level * 1.2 : g.state === 'ability' ? 0.9 : g.rage >= 100 ? 0.3 + Math.sin(vis.phase * 9) * 0.15 : g.rage >= 50 ? 0.12 : 0;
    vis.aura = lerp(vis.aura ?? 0, aura, Math.min(1, 10 * dt));
    const c = vis.auraColor ??= new THREE.Color();
    c.set(this.palettes[g.id].glow).multiplyScalar(vis.aura).addScalar(vis.flash * 0.9);
    for (const m of vis.mats) m.emissive.copy(c);
    if (g.state === 'ability' && g.ability.key === 'feather_storm') vis.wings.forEach((a, k) => { a.rotation.z = k ? 1.5 : -1.5; });
    if (g.state !== 'attack') vis.spin = 0;
    vis.root.rotation.y = vis.yaw + vis.spin;

    // Shield: visible while blocking; shrinks with stamina and flashes when it stops a hit.
    vis.shieldHit = Math.max(0, vis.shieldHit - dt * 5);
    vis.shield.visible = g.state === 'block' || g.state === 'charge' || g.state === 'recharge';
    if (g.state === 'charge' || g.state === 'recharge') {   // the same bubble doubles as the aura: it grows and vibrates with the charge
      const n = g.state === 'charge' ? g.charge.level : 0.4 + Math.sin(vis.phase * 7) * 0.12;
      vis.shield.scale.setScalar(0.85 + n * 1.0 + Math.sin(vis.phase * 40) * 0.05);
      vis.shield.material.opacity = 0.18 + n * 0.45; vis.shield.rotation.y += dt * (3 + n * 12);
    } else if (vis.shield.visible) {
      vis.shield.scale.setScalar(0.72 + 0.4 * (g.stamina / CFG.STAMINA) + vis.shieldHit * 0.18);
      vis.shield.material.opacity = 0.26 + vis.shieldHit * 0.5 + Math.sin(vis.phase * 9) * 0.05;
      vis.shield.rotation.y += dt * 0.8;
    }

    // Glowing eyes and their trail while the trance lasts.
    const inTrance = g.trance > 0;
    vis.eyeGlows.forEach((eye, k) => {
      eye.visible = inTrance;
      if (inTrance) eye.scale.setScalar(1 + Math.sin(vis.phase * 22 + k) * 0.25);
      const trail = this.trails[g.id][k], pts = trail.points;
      if (inTrance) { pts.push(eye.getWorldPosition(new THREE.Vector3())); if (pts.length > 15) pts.shift(); }
      else if (pts.length) pts.shift();
      trail.segs.forEach((s, j) => {
        s.visible = j < pts.length - 1 && pts[j].distanceToSquared(pts[j + 1]) > 1e-5;
        if (!s.visible) return;
        const width = 0.02 + 0.075 * (j / pts.length);
        s.position.copy(pts[j]).lerp(pts[j + 1], 0.5); s.lookAt(pts[j + 1]);
        s.scale.set(width, width, pts[j].distanceTo(pts[j + 1]) * 1.05);
      });
    });
  }

  frame(sim, alpha, dt) {
    this.t += dt;
    this.roosters.forEach((vis, i) => this.pose(vis, sim.roosters[i], alpha, dt));
    this.stateEffects(sim, dt);

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const o = this.shockwaves[i];
      o.life -= dt;
      if (o.life <= 0) { this.scene.remove(o.m); o.m.material.dispose(); this.shockwaves.splice(i, 1); continue; }
      const k = 1 - o.life / o.total;
      o.m.scale.setScalar(Math.max(0.01, o.radius * (1 - (1 - k) * (1 - k))));
      o.m.material.opacity = 1 - k;
    }
    const discard = (obj) => { this.scene.remove(obj); obj.traverse((o) => o.material?.dispose()); };
    for (let i = this.slashes.length - 1; i >= 0; i--) {
      const t = this.slashes[i];
      t.life -= dt;
      if (t.life <= 0) { discard(t.root); this.slashes.splice(i, 1); continue; }
      const k = 1 - t.life / t.total;
      t.root.rotation.y += t.speed * dt;
      t.root.scale.setScalar(t.base * (1 + t.grow * k));
      t.root.traverse((o) => { if (o.material) o.material.opacity = 1 - k * k; });
    }
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const h = this.beams[i];
      h.life -= dt;
      if (h.life <= 0) { discard(h.m); this.beams.splice(i, 1); continue; }
      const k = h.life / h.total, width = h.thickness * k;
      if (h.axis === 'y') { h.m.scale.x = width; h.m.scale.z = width; } else { h.m.scale.x = width; h.m.scale.y = width; }
      h.m.material.opacity = Math.min(1, k * 1.6);
    }
    for (let i = this.lightnings.length - 1; i >= 0; i--) {
      const r = this.lightnings[i];
      r.life -= dt;
      if (r.life <= 0) { this.scene.remove(r.g); r.material.dispose(); this.lightnings.splice(i, 1); continue; }
      r.g.visible = Math.random() > 0.3;
    }

    // Particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) { this.scene.remove(p.m); p.m.material.dispose(); this.particles.splice(i, 1); continue; }
      p.v.y -= p.g * dt; p.v.multiplyScalar(1 - 1.5 * dt);
      p.m.position.addScaledVector(p.v, dt);
      if (p.m.position.y < 0.03) { p.m.position.y = 0.03; p.v.set(0, 0, 0); p.spin = 0; }
      p.m.rotation.x += p.spin * dt; p.m.rotation.z += p.spin * 0.7 * dt;
      if (p.grow) p.m.scale.addScalar(p.grow * dt);
      p.m.material.opacity = Math.min(1, (p.life / p.total) * 2);
    }

    // Crowd, fire and flags
    this.hype = Math.max(0, this.hype - dt * 0.5);
    this.environment.update(this.t, this.hype);

    this.moveCamera(sim, dt);

    // Dramatic zoom on the rooster that triggers an ability.
    let fov = 50;
    if (this.focus) {
      this.focus.t -= dt;
      const g = sim.roosters[this.focus.i];
      if (this.mode === 'free') this.controls.target.lerp(new THREE.Vector3(g.x, 1 + g.y * 0.5, g.z), Math.min(1, 8 * dt));
      fov = 33;
      if (this.focus.t <= 0) this.focus = null;
    }
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = lerp(this.camera.fov, fov, Math.min(1, 9 * dt)); this.camera.updateProjectionMatrix();
    }

    // Camera shake: applied only while drawing.
    this.shake = Math.max(0, this.shake - dt * 1.6);
    const sx = (Math.random() - 0.5) * this.shake, sy = (Math.random() - 0.5) * this.shake;
    this.camera.position.x += sx; this.camera.position.y += sy;
    this.composer.render();
    this.camera.position.x -= sx; this.camera.position.y -= sy;

    // Floating texts projected onto the screen
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight, v = new THREE.Vector3();
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.life -= dt; t.pos.y += dt * 1.6;
      if (t.life <= 0) { t.el.remove(); this.texts.splice(i, 1); continue; }
      v.copy(t.pos).project(this.camera);
      t.el.style.transform = `translate(-50%,-50%) translate(${(v.x * 0.5 + 0.5) * w}px, ${(-v.y * 0.5 + 0.5) * h}px)`;
      t.el.style.opacity = v.z > 1 ? 0 : Math.min(1, t.life * 3);
    }
  }
}
