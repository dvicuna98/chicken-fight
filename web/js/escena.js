// Visor 3D. Solo lee el estado de la simulación y lo dibuja; nunca lo modifica.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CFG, HABILIDADES, difAngulo } from './sim.js';
import { crearGallo } from './gallo.js';
import { construirColiseo } from './coliseo.js';

// Material que "quema" la imagen: color por encima de 1 para que el bloom lo haga brillar.
const brillo = (color, k = 3) => new THREE.MeshBasicMaterial({
  color: new THREE.Color(color).multiplyScalar(k), transparent: true, side: THREE.DoubleSide, depthWrite: false,
});
const lerp = (a, b, k) => a + (b - a) * k;

const CIELO = 0xf1c794;

export class Escena {
  constructor(canvas, paletas, flotantes) {
    this.canvas = canvas; this.flotantesEl = flotantes;
    // Píxel gordo: se dibuja a 1/N de resolución y el CSS lo amplía sin suavizar (0 = nítido).
    const gordo = +(localStorage.getItem('coliseo.pixel') ?? 3);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !gordo });
    this.renderer.setPixelRatio(gordo ? 1 / gordo : Math.min(devicePixelRatio, 2));
    canvas.style.imageRendering = gordo ? 'pixelated' : '';
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(CIELO);
    this.scene.fog = new THREE.Fog(0xf3c898, 55, 170);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 300);
    this.camera.position.set(0, 6.6, 17.5);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.minDistance = 3; this.controls.maxDistance = 48;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.04;
    this.controls.target.set(0, 1, 0);
    this.controls.addEventListener('start', () => { if (this.modo !== 'libre') this.fijarModo('libre', false); });

    this.modo = 'libre'; this.seguir = true; this.anguloCine = 0;
    this.teclas = new Set(); this.temblor = 0; this.euforia = 0; this.t = 0;
    this.particulas = []; this.textos = [];

    this.coliseo();
    this.gallos = paletas.map((p) => { const g = crearGallo(p, brillo); this.scene.add(g.raiz); return g; });

    this.geoPluma = new THREE.PlaneGeometry(0.14, 0.3);
    this.geoPolvo = new THREE.IcosahedronGeometry(0.16, 0);
    this.geoChispa = new THREE.TetrahedronGeometry(0.09, 0);
    this.geoEscombro = new THREE.BoxGeometry(0.26, 0.2, 0.3);
    this.geoOnda = new THREE.RingGeometry(0.93, 1, 48);
    this.geoRayo = new THREE.BoxGeometry(1, 1, 1);
    this.paletas = paletas; this.ondas = []; this.rayos = []; this.relojFx = 0; this.enfoque = null;

    // Mira del Meteoro y anillo de plumas de la Tormenta: se reutilizan.
    this.mira = new THREE.Mesh(new THREE.RingGeometry(3.25, 3.6, 40), brillo(0xff3a1e, 3));
    this.mira.rotation.x = -Math.PI / 2; this.mira.position.y = 0.05; this.mira.visible = false; this.scene.add(this.mira);
    this.plumasOnda = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.24, 0.8), brillo(0x8fd0ff, 2.6), 56);
    this.plumasOnda.visible = false; this.plumasOnda.frustumCulled = false; this.scene.add(this.plumasOnda);

    // Tajos, haces y pilares de luz, y la estela de los ojos en trance.
    this.tajos = []; this.haces = [];
    // Peligros de la arena (bombas, rayos, meteoritos, fuego): se dibujan a partir del estado.
    this.peligrosVis = new Map();
    this.geoDisco = new THREE.CircleGeometry(1, 40);
    this.geoBomba = new THREE.IcosahedronGeometry(0.45, 1);
    this.geoRoca = new THREE.DodecahedronGeometry(0.9, 0);
    this.geoLlama = new THREE.ConeGeometry(0.35, 1.2, 5).translate(0, 0.6, 0);
    this.geoArco = new THREE.RingGeometry(0.78, 1.2, 22, 1, -Math.PI / 2 - 1.05, 2.1);
    this.geoAro = new THREE.RingGeometry(1.0, 1.6, 36);
    this.geoPua = new THREE.ConeGeometry(0.11, 1.9, 4);
    this.geoRaya = new THREE.PlaneGeometry(2.8, 0.08);
    this.geoPilar = new THREE.CylinderGeometry(1, 1, 1, 14, 1, true);
    this.geoFantasma = new THREE.IcosahedronGeometry(0.5, 0);
    this.estelas = this.gallos.map((_, i) => [0, 1].map(() => ({
      puntos: [], segs: Array.from({ length: 14 }, () => { const m = new THREE.Mesh(this.geoRayo, brillo(paletas[i].brillo, 6)); m.visible = false; this.scene.add(m); return m; }),
    })));

    // Posprocesado: bloom sobre todo lo que brilla.
    const destino = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, destino);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.85, 0.55, 1.0));
    this.composer.addPass(new OutputPass());

    addEventListener('resize', () => this.ajustar());
    addEventListener('keydown', (e) => { if (e.target.tagName !== 'INPUT') this.teclas.add(e.code); });
    addEventListener('keyup', (e) => this.teclas.delete(e.code));
    this.ajustar();
  }

  ajustar() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  coliseo() {
    this.entorno = construirColiseo(this.scene);   // luces, arena, gradas, público y cielo
  }

  // ───────────── Cámara ─────────────
  // Cámara del jugador, en tercera persona. Fijada: detrás del gallo mirando al rival.
  // Libre: gira alrededor del gallo con el mouse.
  camaraJugador(i) {
    this.modo = 'jugador';
    this.controls.enabled = false;
    this.jug ??= { i, fijada: true, giro: 0, alto: 0.35, dist: 4.6 };
    this.jug.i = i;
  }
  girarJugador(dx, dy) {
    const j = this.jug;
    if (this.modo !== 'jugador' || !j || j.fijada) return;
    j.giro -= dx; j.alto = Math.max(-0.1, Math.min(1.25, j.alto + dy));
  }
  acercarJugador(k) { if (this.jug) this.jug.dist = Math.max(2.6, Math.min(11, this.jug.dist * k)); }

  fijarModo(modo, recolocar = true) {
    this.modo = modo;
    this.controls.enabled = true;
    if (this.marca) this.marca.visible = false;
    if (!recolocar) return;
    const t = this.controls.target;
    if (modo === 'libre') { this.camera.position.set(0, 6.6, 17.5); this.seguir = true; }
    if (modo === 'cenital') { this.camera.position.set(0, 27, 0.5); this.seguir = true; this.modo = 'libre'; }
  }

  moverCamara(sim, dt) {
    const [a, b] = sim.gallos, cam = this.camera, tgt = this.controls.target;
    const medio = new THREE.Vector3((a.x + b.x) / 2, 1 + Math.max(a.y, b.y) * 0.4, (a.z + b.z) / 2);

    // WASD / flechas: pasear la cámara por el coliseo.
    const k = this.sinPaseo ? new Set() : this.teclas, v = new THREE.Vector3();   // en modo jugador, WASD mueve al gallo
    const ad = new THREE.Vector3(); cam.getWorldDirection(ad); ad.y = 0; ad.normalize();
    const der = new THREE.Vector3(-ad.z, 0, ad.x);
    if (k.has('KeyW') || k.has('ArrowUp')) v.add(ad);
    if (k.has('KeyS') || k.has('ArrowDown')) v.sub(ad);
    if (k.has('KeyD') || k.has('ArrowRight')) v.add(der);
    if (k.has('KeyA') || k.has('ArrowLeft')) v.sub(der);
    if (k.has('KeyE')) v.y += 0.7;
    if (k.has('KeyQ')) v.y -= 0.7;
    if (v.lengthSq() > 0) {
      v.normalize().multiplyScalar(12 * dt);
      if (this.modo !== 'libre') this.modo = 'libre';
      this.seguir = false; cam.position.add(v); tgt.add(v);
      cam.position.y = Math.max(0.6, cam.position.y); tgt.y = Math.max(0.3, tgt.y);
    }

    if (this.modo === 'jugador') {
      const j = this.jug, yo = sim.gallos[j.i], otro = sim.gallos[1 - j.i];
      const centro = new THREE.Vector3(yo.x, 1.15 + yo.y * 0.6, yo.z);
      if (j.fijada) {
        const dx = otro.x - yo.x, dz = otro.z - yo.z, d = Math.hypot(dx, dz) || 1, k = j.dist / 4.6;
        const obj = new THREE.Vector3(yo.x - (dx / d) * 5.4 * k - (dz / d) * 2.3 * k, 3.5 * k + yo.y * 0.5, yo.z - (dz / d) * 5.4 * k + (dx / d) * 2.3 * k);
        cam.position.lerp(obj, Math.min(1, 5 * dt));
        tgt.lerp(new THREE.Vector3(otro.x, 0.9 + otro.y * 0.6, otro.z), Math.min(1, 7 * dt));
        // Al soltar la mira, la cámara libre arranca desde donde ya estaba.
        j.giro = Math.atan2(cam.position.x - yo.x, cam.position.z - yo.z);
        j.alto = Math.max(-0.1, Math.min(1.25, Math.asin(Math.max(-1, Math.min(1, (cam.position.y - centro.y) / (cam.position.distanceTo(centro) || 1))))));
      } else {
        const c = Math.cos(j.alto);
        const obj = new THREE.Vector3(centro.x + Math.sin(j.giro) * c * j.dist, centro.y + Math.sin(j.alto) * j.dist, centro.z + Math.cos(j.giro) * c * j.dist);
        obj.y = Math.max(0.35, obj.y);
        const fuera = Math.hypot(obj.x, obj.z), tope = CFG.R + 5;   // que no se meta en las gradas
        if (fuera > tope) { obj.x *= tope / fuera; obj.z *= tope / fuera; }
        cam.position.lerp(obj, Math.min(1, 14 * dt));
        tgt.lerp(centro, Math.min(1, 14 * dt));
      }
      cam.lookAt(tgt);
      if (!this.marca) {   // punto de mira sobre el rival, como al fijar objetivo
        this.marca = new THREE.Mesh(new THREE.RingGeometry(0.07, 0.1, 20), brillo(0xffffff, 1.15));
        this.marca.material.depthTest = false; this.marca.renderOrder = 5; this.scene.add(this.marca);
      }
      this.marca.visible = j.fijada && sim.fase === 'pelea';
      this.marca.position.set(otro.x, 1.0 + otro.y, otro.z);
      this.marca.quaternion.copy(cam.quaternion);
      this.marca.scale.setScalar(0.5 + cam.position.distanceTo(this.marca.position) * 0.06);
    } else if (this.modo === 'libre') {
      if (this.seguir) {
        // El espectador no se mueve del asiento: solo sigue la pelea con la mirada.
        tgt.lerp(medio, Math.min(1, 3 * dt));
      }
      this.controls.update();
    } else if (this.modo === 'cine') {
      this.anguloCine += dt * 0.22;
      const sep = Math.hypot(a.x - b.x, a.z - b.z);
      const rad = 9 + sep * 0.8 + Math.sin(this.anguloCine * 0.7) * 2.5, alt = 4 + Math.sin(this.anguloCine * 0.45) * 2;
      const obj = new THREE.Vector3(medio.x + Math.cos(this.anguloCine) * rad, alt, medio.z + Math.sin(this.anguloCine) * rad);
      cam.position.lerp(obj, Math.min(1, 2.5 * dt)); tgt.lerp(medio, Math.min(1, 4 * dt)); cam.lookAt(tgt);
    } else {
      const yo = this.modo === 'gallo0' ? a : b, otro = yo === a ? b : a;
      const dx = otro.x - yo.x, dz = otro.z - yo.z, d = Math.hypot(dx, dz) || 1;
      const obj = new THREE.Vector3(yo.x - (dx / d) * 4.2 - (dz / d) * 1.2, 2.7 + yo.y * 0.5, yo.z - (dz / d) * 4.2 + (dx / d) * 1.2);
      cam.position.lerp(obj, Math.min(1, 4 * dt));
      tgt.lerp(new THREE.Vector3(otro.x, 0.9, otro.z), Math.min(1, 6 * dt)); cam.lookAt(tgt);
    }
  }

  // ───────────── Efectos ─────────────
  soltar(geo, color, pos, n, fuerza, opciones = {}) {
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(geo, opciones.brillo ? brillo(color, opciones.brillo)
        : new THREE.MeshBasicMaterial({ color, transparent: true, side: THREE.DoubleSide }));
      m.position.copy(pos);
      if (opciones.radio) { m.position.x += (Math.random() - 0.5) * 2 * opciones.radio; m.position.z += (Math.random() - 0.5) * 2 * opciones.radio; }
      if (opciones.escala) m.scale.setScalar(opciones.escala * (0.6 + Math.random() * 0.8));
      m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      this.scene.add(m);
      this.particulas.push({
        m, vida: opciones.vida ?? 0.9, total: opciones.vida ?? 0.9, g: opciones.g ?? 9, crece: opciones.crece ?? 0,
        v: new THREE.Vector3((Math.random() - 0.5) * fuerza, Math.random() * fuerza * (opciones.arriba ?? 0.9), (Math.random() - 0.5) * fuerza),
        giro: (Math.random() - 0.5) * 12,
      });
    }
  }

  // Onda expansiva a ras de suelo.
  onda(x, z, color, radio, vida = 0.5, k = 3) {
    const m = new THREE.Mesh(this.geoOnda, brillo(color, k));
    m.rotation.x = -Math.PI / 2; m.position.set(x, 0.07, z); m.scale.setScalar(0.01);
    this.scene.add(m); this.ondas.push({ m, vida, total: vida, radio });
  }

  // Rayo quebrado entre dos puntos.
  rayo(a, b, color) {
    const g = new THREE.Group(), material = brillo(color, 5), n = 10;
    let previo = a.clone();
    for (let i = 1; i <= n; i++) {
      const p = a.clone().lerp(b, i / n);
      if (i < n) p.add(new THREE.Vector3((Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 1.4));
      const seg = new THREE.Mesh(this.geoRayo, material);
      seg.position.copy(previo).lerp(p, 0.5); seg.lookAt(p);
      seg.scale.set(0.09, 0.09, previo.distanceTo(p)); g.add(seg); previo = p;
    }
    this.scene.add(g); this.rayos.push({ g, vida: 0.32, material });
  }

  // Tajo: el arco luminoso que deja un golpe, delante del gallo y barriendo de lado a lado.
  tajo(g, tipo, color) {
    const raiz = new THREE.Group(), giro = new THREE.Group();
    raiz.position.set(g.x + Math.sin(g.yaw) * 0.55, g.y + 0.85, g.z + Math.cos(g.yaw) * 0.55);
    const lado = Math.random() < 0.5 ? 1 : -1;
    raiz.rotation.y = g.yaw; raiz.add(giro);
    const pieza = (geo, c, k) => { const m = new THREE.Mesh(geo, brillo(c, k)); giro.add(m); return m; };
    const arcos = (n, inclinacion, c = color) => {
      for (let i = 0; i < n; i++) {
        const a = pieza(this.geoArco, i === 0 ? 0xffffff : c, i === 0 ? 3 : 4.5);
        a.rotation.x = -Math.PI / 2; a.scale.setScalar(1 - i * 0.16); a.position.y = (i - (n - 1) / 2) * 0.16;
      }
      giro.rotation.z = inclinacion;
    };
    const puas = (n) => {
      for (let i = 0; i < n; i++) {
        const p = pieza(this.geoPua, i ? color : 0xffffff, 4.5);
        p.rotation.x = Math.PI / 2; p.position.set((Math.random() - 0.5) * (n > 1 ? 0.9 : 0), (Math.random() - 0.5) * (n > 1 ? 0.7 : 0), 1.0);
      }
    };
    let vida = 0.2, barrido = 1.3, crece = 0.5;
    if (tipo === 'pico') { puas(1); barrido = 0; vida = 0.14; }
    else if (tipo === 'rafaga') { puas(6); barrido = 0; vida = 0.3; crece = 0.2; }
    else if (tipo === 'finta') { arcos(2, 0.8); const b = pieza(this.geoArco, 0xffffff, 4); b.rotation.set(-Math.PI / 2, 0, 0); b.rotation.z = 0; b.position.y = -0.1; barrido = 0.6; }
    else if (tipo === 'ascendente') { arcos(3, Math.PI / 2 * lado); raiz.scale.setScalar(1.5); vida = 0.28; barrido = 0; crece = 0.9; }
    else if (tipo === 'tornado') {
      for (let i = 0; i < 3; i++) { const a = pieza(this.geoAro, i ? color : 0xffffff, 4); a.rotation.x = -Math.PI / 2; a.position.y = -0.5 + i * 0.5; a.scale.setScalar(1 - i * 0.2); }
      vida = 0.4; barrido = 5; crece = 0.8;
    } else if (tipo === 'garras_aire') { arcos(3, 1.2 * lado); raiz.rotation.x = 0.7; raiz.scale.setScalar(1.3); vida = 0.26; }
    else arcos(3, (0.25 + Math.random() * 0.6) * lado);   // garras: tres marcas paralelas
    raiz.rotation.y -= (barrido / 2) * lado;
    this.scene.add(raiz);
    this.tajos.push({ raiz, vida, total: vida, vel: (barrido / vida) * lado, crece, base: raiz.scale.x });
  }

  // Cruz de rayas en el punto de impacto, como en los juegos de pelea.
  chispazo(pos, color, n = 3, escala = 1) {
    const raiz = new THREE.Group(); raiz.position.copy(pos);
    for (let i = 0; i < n; i++) {
      const r = new THREE.Mesh(this.geoRaya, brillo(i ? color : 0xffffff, 5));
      r.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3); raiz.add(r);
    }
    raiz.scale.setScalar(0.4 * escala); this.scene.add(raiz);
    this.tajos.push({ raiz, vida: 0.16, total: 0.16, vel: 0, crece: 2.2, base: 0.4 * escala });
  }

  // Haz recto entre dos puntos (láser) y pilar de luz vertical.
  haz(a, b, color, grosor = 0.25, vida = 0.22) {
    const m = new THREE.Mesh(this.geoRayo, brillo(color, 6));
    m.position.copy(a).lerp(b, 0.5); m.lookAt(b); m.scale.set(grosor, grosor, a.distanceTo(b));
    this.scene.add(m); this.haces.push({ m, vida, total: vida, grosor, eje: 'z' });
  }
  pilar(x, z, color, radio = 0.9, vida = 0.55) {
    const m = new THREE.Mesh(this.geoPilar, brillo(color, 3.5));
    m.position.set(x, 16, z); m.scale.set(radio, 32, radio);
    this.scene.add(m); this.haces.push({ m, vida, total: vida, grosor: radio, eje: 'y' });
  }

  // Efectos que dependen del estado continuo (auras, estelas, mira, anillo de plumas).
  efectosDeEstado(sim, dt) {
    this.relojFx += dt;
    const tic = this.relojFx > 0.035; if (tic) this.relojFx = 0;
    let mira = null, anillo = null;
    sim.gallos.forEach((g, i) => {
      const p = this.paletas[i], pos = new THREE.Vector3(g.x, g.y + 0.6, g.z);
      const h = g.estado === 'habilidad' ? g.hab : null;
      if (tic && g.estado !== 'ko') {
        if (g.furia >= 50) this.soltar(this.geoChispa, p.brillo, pos, g.furia >= 100 ? 3 : 1, 1.0, { g: -6, vida: 0.7, brillo: 3.5, radio: 0.6, arriba: 0.2 });
        if (g.quemadura > 0) this.soltar(this.geoChispa, 0xff6a1e, pos, 2, 1.6, { g: -7, vida: 0.5, brillo: 4, radio: 0.3, escala: 1.6 });
      }
      // Imágenes residuales al ir muy rápido: dash, trance o embestida.
      const vel = Math.hypot(g.vx, g.vz);
      if (tic && (g.estado === 'dash' || (g.trance > 0 && vel > 2) || (h && h.fase === 'embestida'))) {
        this.soltar(this.geoFantasma, p.brillo, new THREE.Vector3(g.x, g.y + 0.75, g.z), 1, 0, { g: 0, vida: 0.26, brillo: 1.4, escala: 1.3 });
      }
      // Cargando el rayo: aura que crece, chispas que suben y descargas cuando ya va alto.
      if (g.estado === 'carga') {
        const n = g.carga.nivel;
        this.soltar(this.geoChispa, p.brillo, new THREE.Vector3(g.x, 0.2, g.z), 2 + Math.round(n * 5), 1.5, { g: -9 - n * 8, vida: 0.6, brillo: 4 + n * 2, radio: 0.9 + n * 0.8, arriba: 0.3, escala: 1 + n });
        if (tic) {
          this.onda(g.x, g.z, p.brillo, 1.2 + n * 2.2, 0.22, 2.5);
          if (n > 0.45 && Math.random() < 0.6) {
            const a = Math.random() * 6.28, d = 1.5 + n * 2;
            this.rayo(pos, new THREE.Vector3(g.x + Math.cos(a) * d, Math.random() * 2.5, g.z + Math.sin(a) * d), p.brillo);
          }
        }
        this.temblor = Math.max(this.temblor, n * 0.12);
      }
      if (tic && g.trance > 0) this.soltar(this.geoChispa, p.brillo, pos, 2, 2.5, { g: -3, vida: 0.4, brillo: 5, radio: 0.5 });
      // Recargando: aura que sube del suelo, columna de luz, ondas y piedritas que levitan.
      if (g.estado === 'recarga') {
        this.soltar(this.geoChispa, p.brillo, new THREE.Vector3(g.x, 0.1, g.z), 4, 1.3, { g: -15, vida: 0.7, brillo: 5, radio: 0.9, arriba: 0.4, escala: 1.7 });
        if (tic) {
          this.onda(g.x, g.z, p.brillo, 2.6, 0.3, 2.2);
          if (Math.random() < 0.4) this.pilar(g.x, g.z, p.brillo, 0.9, 0.28);
          this.soltar(this.geoEscombro, 0x9a6038, new THREE.Vector3(g.x, 0.1, g.z), 1, 1.2, { g: -4, vida: 0.9, radio: 1.6, arriba: 0.6 });
          if (Math.random() < 0.3) { const a = Math.random() * 6.28; this.rayo(pos, new THREE.Vector3(g.x + Math.cos(a) * 2, Math.random() * 2.4, g.z + Math.sin(a) * 2), p.brillo); }
        }
        this.temblor = Math.max(this.temblor, 0.07);
      }
      if (tic && g.agotado && g.estado !== 'ko' && Math.random() < 0.5) this.soltar(this.geoPolvo, 0xbfe4ff, new THREE.Vector3(g.x, g.y + 1.3, g.z), 1, 1.8, { vida: 0.5, g: 6, escala: 0.5 });
      if (!h) return;
      if (h.clave === 'espuelas_fuego') {
        this.soltar(this.geoChispa, h.fase === 'embestida' ? 0xff7a1e : 0xffc23c, pos, h.fase === 'embestida' ? 6 : 2, 3, { g: -3, vida: 0.55, brillo: 4.5, radio: 0.5, escala: 2.2 });
        if (h.fase === 'embestida') this.soltar(this.geoPolvo, 0xd9c08f, new THREE.Vector3(g.x, 0.2, g.z), 1, 2, { vida: 0.5, g: -0.5, crece: 3 });
      } else if (h.clave === 'meteoro') {
        if (h.fase !== 'recup') { mira = h; this.soltar(this.geoChispa, 0xff5a1e, pos, 5, 2.5, { g: -2, vida: 0.6, brillo: 5, radio: 0.4, escala: 2.6 }); }
      } else if (h.clave === 'paso_relampago') {
        if (tic) this.soltar(this.geoChispa, 0x9fe4ff, pos, 4, 6, { g: 0, vida: 0.25, brillo: 5, radio: 0.5 });
      } else if (h.clave === 'tormenta_plumas') {
        if (h.fase === 'onda') anillo = { g, h };
        if (tic) this.soltar(this.geoPluma, 0xbfe6ff, pos, 3, 7, { g: 1, vida: 0.45, brillo: 2.5, radio: 0.5 });
      }
    });

    this.dibujarPeligros(sim);
    this.mira.visible = !!mira;
    if (mira) {
      this.mira.position.set(mira.tx, 0.05, mira.tz);
      this.mira.scale.setScalar((HABILIDADES.meteoro.radio / 3.6) * (mira.fase === 'caida' ? 1 : 1.25 + Math.sin(this.t * 30) * 0.08));
      this.mira.rotation.z += dt * 3;
    }
    this.plumasOnda.visible = !!anillo;
    if (anillo) {
      const { g, h } = anillo, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
      const uno = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3();
      for (let j = 0; j < 56; j++) {
        const a = (j / 56) * Math.PI * 2 + this.t * 5;
        v.set(g.x + Math.cos(a) * h.radio, 0.45 + Math.sin(j * 1.7 + this.t * 20) * 0.2, g.z + Math.sin(a) * h.radio);
        e.set(Math.PI / 2, 0, -a + this.t * 14); q.setFromEuler(e);
        m4.compose(v, q, uno); this.plumasOnda.setMatrixAt(j, m4);
      }
      this.plumasOnda.instanceMatrix.needsUpdate = true;
      if (tic) this.onda(g.x, g.z, 0x8fd0ff, h.radio + 0.3, 0.18, 2);
    }
  }

  // Marca en el suelo de cada peligro, con su relleno que crece hasta que estalla, y su objeto (bomba, roca, llamas).
  dibujarPeligros(sim) {
    const vivos = new Set();
    for (const p of sim.peligros ?? []) {
      vivos.add(p.id);
      let v = this.peligrosVis.get(p.id);
      if (!v) { v = this.crearPeligro(p); this.peligrosVis.set(p.id, v); }
      const k = 1 - Math.max(0, p.t) / p.total, pasado = p.total - p.t;
      if (p.tipo === 'fuego') {
        const tam = p.radio * Math.min(1, pasado / 0.3, p.t / 0.5);
        v.disco.scale.setScalar(Math.max(0.01, tam)); v.disco.material.opacity = 0.4 + Math.sin(this.t * 9 + p.id) * 0.12;
        v.llamas.forEach((l, j) => { const s = (0.7 + Math.sin(this.t * 13 + j * 1.7) * 0.3) * Math.min(1, p.t / 0.5); l.scale.set(s, s * (1.1 + Math.sin(this.t * 17 + j) * 0.5), s); l.rotation.y = this.t * 2 + j; });
        if (Math.random() < 0.6) this.soltar(this.geoChispa, 0xff8a2a, new THREE.Vector3(p.x, 0.2, p.z), 1, 1.5, { g: -8, vida: 0.6, brillo: 4, radio: p.radio * 0.8, escala: 1.5 });
        continue;
      }
      v.aro.material.opacity = 0.7 + Math.sin(this.t * (8 + k * 34)) * 0.3; v.aro.rotation.z = this.t * 1.5;
      v.relleno.scale.setScalar(Math.max(0.01, k) * p.radio); v.relleno.material.opacity = 0.2 + k * 0.4;
      if (p.tipo === 'bomba') {
        const cae = Math.max(0, 1 - pasado / 0.3);
        v.cuerpo.position.y = 0.45 + cae * cae * 9 + Math.abs(Math.sin(pasado * 9)) * 0.12 * (1 - k);
        v.cuerpo.scale.setScalar(1 + k * 0.3 * (0.5 + 0.5 * Math.sin(this.t * (10 + k * 40))));
        v.chispa.visible = Math.sin(this.t * (12 + k * 50)) > -0.2; v.chispa.rotation.y = this.t * 9;
        if (Math.random() < 0.4) this.soltar(this.geoChispa, 0xffd23c, new THREE.Vector3(p.x, v.cuerpo.position.y + 0.7, p.z), 1, 2, { vida: 0.3, g: 6, brillo: 5 });
      } else if (p.tipo === 'meteoro') {
        const q = k * k;
        v.roca.position.set((1 - q) * 7, 0.6 + (1 - q) * 30, (1 - q) * -5); v.roca.rotation.x += 0.2; v.roca.rotation.z += 0.13;
        this.soltar(this.geoChispa, 0xff6a1e, v.roca.getWorldPosition(new THREE.Vector3()), 2, 2, { g: -2, vida: 0.5, brillo: 5, radio: 0.4, escala: 2.4 });
      } else if (p.tipo === 'rayo' && Math.random() < 0.12 + k * 0.25) {
        const a = Math.random() * 6.28, b = Math.random() * 6.28, rr = p.radio * 0.9;
        this.rayo(new THREE.Vector3(p.x + Math.cos(a) * rr, 0.2, p.z + Math.sin(a) * rr), new THREE.Vector3(p.x + Math.cos(b) * rr, 0.6 + Math.random(), p.z + Math.sin(b) * rr), 0xfff07a);
      }
    }
    for (const [id, v] of this.peligrosVis) {
      if (vivos.has(id)) continue;
      this.scene.remove(v.g); v.g.traverse((o) => o.material?.dispose()); this.peligrosVis.delete(id);
    }
  }

  crearPeligro(p) {
    const g = new THREE.Group(); g.position.set(p.x, 0, p.z); this.scene.add(g);
    const color = { bomba: 0xff3a1e, rayo: 0xfff07a, meteoro: 0xff7a1e, fuego: 0xff5a1e }[p.tipo];
    const plano = (geo, k, y) => { const m = new THREE.Mesh(geo, brillo(color, k)); m.rotation.x = -Math.PI / 2; m.position.y = y; g.add(m); return m; };
    const v = { g };
    if (p.tipo === 'fuego') {
      v.disco = plano(this.geoDisco, 1.5, 0.045);
      v.llamas = Array.from({ length: 9 }, (_, j) => {
        const l = new THREE.Mesh(this.geoLlama, brillo(j % 3 ? 0xff7a1e : 0xffd23c, 3));
        const a = (j / 9) * 6.28, d = j ? p.radio * (0.3 + (j % 3) * 0.25) : 0;
        l.position.set(Math.cos(a) * d, 0, Math.sin(a) * d); g.add(l); return l;
      });
      return v;
    }
    v.aro = plano(this.geoOnda, 3.2, 0.06); v.aro.scale.setScalar(p.radio);
    v.relleno = plano(this.geoDisco, 1.3, 0.05);
    if (p.tipo === 'bomba') {
      v.cuerpo = new THREE.Mesh(this.geoBomba, new THREE.MeshStandardMaterial({ color: 0x23232b, roughness: 0.35, metalness: 0.6, flatShading: true }));
      v.cuerpo.castShadow = true; v.cuerpo.position.y = 9; g.add(v.cuerpo);
      const mecha = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.3, 5), new THREE.MeshStandardMaterial({ color: 0xc9a25e })); mecha.position.y = 0.55; v.cuerpo.add(mecha);
      v.chispa = new THREE.Mesh(this.geoChispa, brillo(0xffe08a, 6)); v.chispa.position.y = 0.75; v.chispa.scale.setScalar(2.4); v.cuerpo.add(v.chispa);
    } else if (p.tipo === 'meteoro') {
      v.roca = new THREE.Mesh(this.geoRoca, brillo(0xff6a1e, 2.4)); v.roca.position.y = 30; g.add(v.roca);
    }
    return v;
  }

  flotar(texto, pos, clase) {
    const el = document.createElement('div');
    el.className = `flotante ${clase}`; el.textContent = texto;
    this.flotantesEl.appendChild(el);
    this.textos.push({ el, pos: pos.clone(), vida: 0.9 });
  }

  evento(ev, sim, paletas) {
    const g = ev.a !== undefined ? sim.gallos[ev.a] : sim.gallos[ev.de];
    const pos = g ? new THREE.Vector3(g.x, g.y + 0.9, g.z) : null;
    switch (ev.tipo) {
      case 'golpe':
        this.soltar(this.geoPluma, paletas[ev.a].cuerpo, pos, ev.ataque === 'pico' ? 7 : 14, 6, { g: 6, vida: 1.1 });
        this.soltar(this.geoPluma, paletas[ev.a].cola, pos, 4, 5, { g: 6, vida: 1.1 });
        this.gallos[ev.a].destello = 1;
        this.temblor = Math.max(this.temblor, ev.ataque === 'pico' ? 0.12 : 0.3);
        this.euforia = Math.min(1, this.euforia + (ev.ataque === 'pico' ? 0.35 : 0.7));
        this.flotar(`-${ev.dano}`, pos, ev.ataque === 'pico' ? 'dano' : 'dano fuerte');
        this.chispazo(pos, paletas[ev.de].brillo, ev.remate ? 6 : ev.ataque === 'pico' ? 2 : 4, ev.remate ? 1.7 : 1);
        this.soltar(this.geoChispa, paletas[ev.de].brillo, pos, ev.remate ? 26 : 8, ev.remate ? 11 : 6, { vida: 0.45, g: 4, brillo: 5, escala: 1.4 });
        if (ev.remate) {
          const at = sim.gallos[ev.de], dir = new THREE.Vector3(g.x - at.x, 0, g.z - at.z).normalize();
          this.haz(pos.clone().addScaledVector(dir, -3), pos.clone().addScaledVector(dir, 9), paletas[ev.de].brillo, 0.3);
          this.haz(pos.clone().addScaledVector(dir, -3), pos.clone().addScaledVector(dir, 9), 0xffffff, 0.1);
          this.onda(g.x, g.z, paletas[ev.de].brillo, 3.4, 0.4);
          if (ev.ataque === 'ascendente') this.pilar(g.x, g.z, paletas[ev.de].brillo, 0.7, 0.45);
          this.temblor = Math.max(this.temblor, 0.55); this.euforia = 1;
        }
        if (ev.especial) {
          this.soltar(this.geoChispa, paletas[ev.de].brillo, pos, 18, 9, { vida: 0.5, g: 3, brillo: 5, escala: 1.8 });
          this.onda(g.x, g.z, paletas[ev.de].brillo, 2.4, 0.3);
          this.temblor = Math.max(this.temblor, 0.45); this.euforia = 1;
        }
        break;
      case 'tajo':
        this.tajo(g, ev.ataque, paletas[ev.de].brillo);
        break;
      case 'explosion': {
        const suelo = new THREE.Vector3(ev.x, 0.4, ev.z);
        if (ev.clase === 'rayo') {
          const cielo = new THREE.Vector3(ev.x + (Math.random() - 0.5) * 5, 28, ev.z + (Math.random() - 0.5) * 5), s = new THREE.Vector3(ev.x, 0, ev.z);
          this.rayo(cielo, s, 0xfff7b0); this.rayo(cielo, s, 0xffffff); this.rayo(cielo, s, 0x9fe4ff);
          this.pilar(ev.x, ev.z, 0xfff7b0, 0.35, 0.3); this.pilar(ev.x, ev.z, 0xffffff, 0.12, 0.25);
          this.onda(ev.x, ev.z, 0xfff07a, ev.radio * 1.4, 0.4, 2);
          this.soltar(this.geoChispa, 0xfff07a, suelo, 20, 10, { vida: 0.5, g: 6, brillo: 3.5, escala: 1.6 });
          this.temblor = Math.max(this.temblor, 0.6);
        } else {
          const met = ev.clase === 'meteoro', c = met ? 0xff7a1e : 0xff4a1e;
          this.onda(ev.x, ev.z, c, ev.radio * 1.2, 0.45, 2); this.onda(ev.x, ev.z, 0xffe08a, ev.radio * 2, 0.7, 1.4); this.onda(ev.x, ev.z, 0xffffff, ev.radio * 2.8, 0.9, 0.7);
          this.pilar(ev.x, ev.z, c, met ? 0.8 : 0.45, met ? 0.5 : 0.3); this.pilar(ev.x, ev.z, 0xffffff, 0.16, 0.25);
          this.soltar(this.geoChispa, c, suelo, 32, 14, { vida: 0.8, g: 6, brillo: 3, escala: 2.4 });
          this.soltar(this.geoChispa, 0xffe08a, suelo, 14, 9, { vida: 0.6, g: 2, brillo: 3.5, escala: 1.6 });
          this.soltar(this.geoEscombro, 0x8a5634, suelo, 26, 13, { vida: 1.5, g: 16, arriba: 1.3 });
          this.soltar(this.geoPolvo, 0xc99a70, suelo, 18, 7, { vida: 1.2, g: 0, crece: 4, radio: 1.5, arriba: 0.3 });
          this.flotar(met ? '¡CRASH!' : '¡BOOM!', new THREE.Vector3(ev.x, 1.6, ev.z), 'info fuerte');
          this.temblor = Math.max(this.temblor, met ? 1.1 : 0.95);
        }
        this.euforia = 1;
        break;
      }
      case 'golpe_arena':
        this.soltar(this.geoPluma, paletas[ev.a].cuerpo, pos, 14, 7, { g: 6, vida: 1.1 });
        this.soltar(this.geoPluma, paletas[ev.a].cola, pos, 5, 6, { g: 6, vida: 1.1 });
        this.gallos[ev.a].destello = 1; if (ev.bloqueado) this.gallos[ev.a].escudoGolpe = 1;
        this.flotar(`-${ev.dano}`, pos, 'dano fuerte');
        break;
      case 'recarga':
        this.onda(g.x, g.z, paletas[ev.de].brillo, 3, 0.4); this.onda(g.x, g.z, 0xffffff, 1.6, 0.3, 1.3);
        this.pilar(g.x, g.z, paletas[ev.de].brillo, 1.1, 0.5);
        this.soltar(this.geoPolvo, 0xc99a70, new THREE.Vector3(g.x, 0.15, g.z), 8, 4, { vida: 0.6, g: -0.5, crece: 3, arriba: 0.3 });
        break;
      case 'agotado':
        this.flotar('¡AGOTADO!', pos, 'info fuerte');
        this.soltar(this.geoPolvo, 0xbfe4ff, pos, 6, 3, { vida: 0.6, g: 5, escala: 0.6 });
        break;
      case 'evento_arena': this.euforia = 1; this.temblor = Math.max(this.temblor, 0.3); break;
      case 'escudo_roto':
        this.soltar(this.geoChispa, paletas[ev.a].brillo, pos, 34, 10, { vida: 0.7, g: 8, brillo: 4, escala: 2.6 });
        this.pilar(g.x, g.z, 0xffffff, 0.8, 0.4);
        this.flotar('¡IMBLOQUEABLE!', pos, 'info fuerte');
        break;
      case 'carga':
        this.onda(g.x, g.z, paletas[ev.de].brillo, 2.2, 0.35);
        break;
      case 'rayo': {
        const c = paletas[ev.de].brillo, n = ev.nivel;
        const a = new THREE.Vector3(ev.x0, 0.95, ev.z0), b = new THREE.Vector3(ev.x1, 0.95, ev.z1);
        this.haz(a, b, c, 0.5 + n * 1.3, 0.3 + n * 0.25);          // el rayo
        this.haz(a, b, 0xffffff, 0.2 + n * 0.5, 0.25 + n * 0.2);     // su núcleo blanco
        this.rayo(a, b, c); if (n > 0.5) this.rayo(a, b, 0xffffff);
        this.onda(ev.x0, ev.z0, c, 2 + n * 3, 0.4); this.onda(ev.x1, ev.z1, c, 2 + n * 4, 0.5);
        this.soltar(this.geoChispa, c, a, 16 + Math.round(n * 30), 8 + n * 8, { vida: 0.6, g: 2, brillo: 5, escala: 1.6 + n });
        for (let i = 1; i < 8; i++) this.soltar(this.geoChispa, c, a.clone().lerp(b, i / 8), 4, 4, { vida: 0.5, g: -2, brillo: 5, radio: 0.4 });
        this.temblor = Math.max(this.temblor, 0.3 + n * 0.7); this.euforia = 1;
        break;
      }
      case 'habilidad':
        if (ev.sinCorte) break;
        if (ev.trance) {
          this.pilar(g.x, g.z, paletas[ev.de].brillo, 1.2, 0.7);
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2, o = new THREE.Vector3(g.x, 0.9, g.z);
            this.haz(o, new THREE.Vector3(g.x + Math.cos(a) * 14, 0.9 + Math.sin(i * 2.3) * 2, g.z + Math.sin(a) * 14), paletas[ev.de].brillo, 0.12, 0.45);
          }
        }
        this.enfoque = { i: ev.de, t: 1.0 };
        this.onda(g.x, g.z, paletas[ev.de].brillo, 3.2, 0.6);
        this.onda(g.x, g.z, 0xffffff, 1.8, 0.4, 1.3);
        this.soltar(this.geoChispa, paletas[ev.de].brillo, pos, 28, 8, { vida: 0.7, g: -2, brillo: 5, escala: 1.6 });
        this.euforia = 1;
        break;
      case 'hab_impacto': {
        const suelo = new THREE.Vector3(ev.x, 0.4, ev.z), fuerte = ev.clave === 'meteoro';
        this.onda(ev.x, ev.z, 0xff7a1e, fuerte ? 5 : 3.2, 0.45, 4);
        this.onda(ev.x, ev.z, 0xffe08a, fuerte ? 8.5 : 4.5, 0.7, 2.5);
        this.soltar(this.geoChispa, 0xff6a1e, suelo, fuerte ? 46 : 26, fuerte ? 14 : 9, { vida: 0.8, g: 6, brillo: 5, escala: 2.4 });
        if (fuerte) {
          this.pilar(ev.x, ev.z, 0xff7a1e, 2.2, 0.8); this.pilar(ev.x, ev.z, 0xffffff, 0.8, 0.6);
          this.onda(ev.x, ev.z, 0xffffff, 11, 0.9, 1.1);
          this.soltar(this.geoEscombro, 0xc9a25e, suelo, 28, 13, { vida: 1.5, g: 16, arriba: 1.3 });
          this.soltar(this.geoPolvo, 0xd9c08f, suelo, 18, 7, { vida: 1.1, g: 0, crece: 4, radio: 1.5, arriba: 0.3 });
        }
        this.temblor = fuerte ? 1.1 : 0.6; this.euforia = 1;
        break;
      }
      case 'hab_teleport': {
        const a = new THREE.Vector3(ev.x0, 0.8, ev.z0), b = new THREE.Vector3(ev.x1, 0.8, ev.z1);
        this.rayo(a, b, 0x9fe4ff); this.rayo(a, b, 0xffffff);
        this.rayo(new THREE.Vector3(ev.x1, 9, ev.z1), b, 0x9fe4ff);
        [a, b].forEach((p) => { this.soltar(this.geoChispa, 0x9fe4ff, p, 20, 9, { vida: 0.4, g: 0, brillo: 5 }); this.onda(p.x, p.z, 0x9fe4ff, 2.2, 0.35); });
        this.temblor = Math.max(this.temblor, 0.3);
        break;
      }
      case 'bloqueo':
        this.soltar(this.geoChispa, 0xffe08a, pos, 8, 5, { vida: 0.4, g: 4 });
        this.flotar('BLOQUEO', pos, 'info'); this.euforia = Math.min(1, this.euforia + 0.2);
        this.gallos[ev.a].escudoGolpe = 1; this.chispazo(pos, 0xffe08a, 3, 0.9);
        break;
      case 'guardia_rota':
        this.soltar(this.geoChispa, 0xff7a3a, pos, 16, 7, { vida: 0.6, g: 4 });
        this.flotar('¡GUARDIA ROTA!', pos, 'info fuerte'); this.temblor = 0.3; this.euforia = 1;
        this.soltar(this.geoChispa, paletas[ev.a].brillo, pos, 30, 10, { vida: 0.7, g: 8, brillo: 4, escala: 2.6 });
        this.pilar(g.x, g.z, 0xff7a3a, 0.6, 0.4);
        break;
      case 'esquiva': this.flotar('ESQUIVA', pos, 'info'); break;
      case 'pared':
        this.soltar(this.geoPolvo, 0xcdb48a, pos, 8, 4, { vida: 0.7, g: 1, crece: 2.5 });
        this.flotar(`-${ev.dano}`, pos, 'dano'); this.temblor = 0.35; this.euforia = 1;
        break;
      case 'dash': case 'aterriza': case 'salto':
        this.soltar(this.geoPolvo, 0xd9c08f, new THREE.Vector3(g.x, 0.15, g.z), ev.tipo === 'dash' ? 6 : 4, 2.5, { vida: 0.5, g: -0.5, crece: 3, arriba: 0.3 });
        break;
      case 'fin_ronda':
        this.euforia = 1; this.temblor = 0.4;
        if (ev.motivo === 'ko' && ev.ganador !== null) {
          const k = sim.gallos[1 - ev.ganador], c = paletas[ev.ganador].brillo;
          this.pilar(k.x, k.z, c, 1.6, 1.1); this.pilar(k.x, k.z, 0xffffff, 0.6, 0.9);
          [3, 6, 10].forEach((r, i) => this.onda(k.x, k.z, i ? c : 0xffffff, r, 0.5 + i * 0.25));
          this.soltar(this.geoChispa, c, new THREE.Vector3(k.x, 1, k.z), 60, 16, { vida: 1.1, g: 5, brillo: 5, escala: 2.4 });
          this.temblor = 1.0;
        }
        break;
    }
  }

  // ───────────── Animación de un gallo según su estado ─────────────
  posar(vis, g, alfa, dt) {
    const x = lerp(g.px, g.x, alfa), y = lerp(g.py, g.y, alfa), z = lerp(g.pz, g.z, alfa);
    vis.raiz.position.set(x, y, z);
    vis.yaw += difAngulo(g.yaw, vis.yaw) * Math.min(1, 20 * dt);
    vis.raiz.rotation.y = vis.yaw;
    vis.fase += dt;
    const vel = Math.hypot(g.vx, g.vz);
    const o = { inc: 0, lado: 0, cuello: 0.15, patas: 0, alas: 0.08, escudo: 0, agachar: 0 };
    let rapido = 14, paso = 0;

    if (g.estado === 'ko') { o.lado = 1.45; o.patas = -0.7; o.alas = 0.9; o.cuello = 0.9; rapido = 6; }
    else if (g.estado === 'aturdido') { o.inc = -0.35; o.lado = Math.sin(vis.fase * 22) * 0.18; o.alas = 0.7; o.cuello = -0.3; rapido = 25; }
    else if (g.estado === 'dash') { o.inc = 0.65; o.alas = 0.55; o.cuello = 0.7; rapido = 30; }
    else if (g.estado === 'habilidad') {
      const { clave, fase } = g.hab; rapido = 30;
      if (clave === 'espuelas_fuego') { o.inc = fase === 'carga' ? -0.45 : 0.75; o.alas = fase === 'carga' ? 1.2 : 0.7; o.patas = fase === 'embestida' ? -1.1 : 0; o.agachar = fase === 'carga' ? 0.2 : 0; }
      else if (clave === 'meteoro') { o.inc = fase === 'carga' ? -0.6 : 0.5; o.alas = 1.3; o.patas = fase === 'caida' ? -1.4 : -0.3; }
      else if (clave === 'paso_relampago') { o.inc = 0.35; o.cuello = fase === 'rafaga' ? 0.4 + Math.sin(vis.fase * 48) * 0.9 : -0.4; o.alas = 0.5; }
      else if (clave === 'rayo_cargado') { o.cuello = 0.9; o.inc = 0.3; o.alas = 1.3; o.agachar = 0.15; }
      else { o.alas = 1.4; o.inc = -0.1; o.cuello = -0.2; }
    }
    else if (g.estado === 'recarga') { o.agachar = 0.24; o.alas = 1.25 + Math.sin(vis.fase * 45) * 0.1; o.cuello = -0.5; o.inc = -0.22; rapido = 20; }
    else if (g.estado === 'carga') { o.agachar = 0.28; o.alas = 1.0 + Math.sin(vis.fase * 50) * 0.12; o.cuello = -0.35; o.inc = -0.1; rapido = 20; }
    else if (g.estado === 'bloqueo') { o.agachar = 0.22; o.escudo = 1.15; o.alas = 0.35; o.cuello = 0.55; rapido = 30; }
    else if (g.estado === 'ataque') {
      const { tipo, fase } = g.ataque; rapido = 34;
      if (tipo === 'pico') {
        if (fase === 'prep') { o.cuello = -0.55; o.inc = -0.12; }
        else if (fase === 'activo') { o.cuello = 1.35; o.inc = 0.4; }
        else { o.cuello = 0.7; o.inc = 0.15; rapido = 10; }
      } else if (tipo === 'garras') {
        if (fase === 'prep') { o.inc = -0.4; o.agachar = 0.18; o.alas = 0.6; }
        else if (fase === 'activo') { o.inc = -0.95; o.patas = -1.45; o.alas = 1.25; }
        else { o.inc = -0.3; o.patas = -0.4; o.alas = 0.5; rapido = 10; }
      } else if (tipo === 'rafaga') { o.inc = 0.35; o.cuello = fase === 'prep' ? -0.5 : 0.4 + Math.sin(vis.fase * 60) * 0.95; o.alas = 0.5; }
      else if (tipo === 'ascendente') {
        if (fase === 'prep') { o.agachar = 0.3; o.inc = 0.3; } else { o.inc = -1.15; o.patas = -1.7; o.alas = 1.4; }
      } else if (tipo === 'tornado') { o.alas = 1.5; o.patas = fase === 'prep' ? 0 : -1.2; o.inc = -0.2; if (fase === 'activo') vis.giro += dt * 30; }
      else if (tipo === 'finta') { o.cuello = fase === 'prep' ? -0.6 : 1.3; o.inc = fase === 'prep' ? -0.3 : 0.55; o.alas = 0.9; }
      else { o.inc = -0.85; o.patas = -1.35; o.alas = 1.2 + Math.sin(vis.fase * 40) * 0.2; }
      if (tipo !== 'tornado' || fase !== 'activo') vis.giro = 0;
    } else if (!g.enSuelo) { o.alas = 0.7 + Math.sin(vis.fase * 32) * 0.55; o.patas = -0.3; o.inc = g.vy > 0 ? -0.15 : 0.15; rapido = 30; }
    else if (g.agotado) {   // sin aire: cabeza gacha, alas caídas, jadeo
      if (vel > 0.4) paso = Math.sin(vis.fase * 6) * 0.6;
      o.inc = 0.38; o.cuello = 0.75 + Math.sin(vis.fase * 9) * 0.12; o.alas = 0.3; o.agachar = 0.1 + Math.sin(vis.fase * 9) * 0.03;
    }
    else if (vel > 0.4) { paso = Math.sin(vis.fase * (7 + vel * 1.6)); o.inc = 0.12; o.cuello = 0.15 + Math.abs(paso) * 0.18; }
    else { o.cuello = 0.12 + Math.sin(vis.fase * 2.2) * 0.06; }

    const k = Math.min(1, rapido * dt), p = vis.pose;
    for (const c in o) p[c] = lerp(p[c], o[c], k);
    vis.inclinar.rotation.set(p.inc, 0, p.lado);
    vis.inclinar.position.y = 0.5 - p.agachar + (paso ? Math.abs(paso) * 0.05 : 0);
    vis.inclinar.scale.set(1, 1, g.estado === 'dash' ? 1.25 : 1);
    vis.cuello.rotation.x = p.cuello;
    vis.patas[0].rotation.x = p.patas + paso * 0.7 - p.inc * 0.8;
    vis.patas[1].rotation.x = p.patas - paso * 0.7 - p.inc * 0.8;
    vis.alas[0].rotation.set(-p.escudo, 0, -p.alas);
    vis.alas[1].rotation.set(-p.escudo, 0, p.alas);
    vis.cola.rotation.x = Math.sin(vis.fase * 3) * 0.05 - p.inc * 0.3;
    vis.animar(p, paso, vis.fase, vel);
    vis.marca.position.y = 2.3 + Math.sin(vis.fase * 3) * 0.08; vis.marca.rotation.y += dt * 2;
    vis.marca.visible = g.estado !== 'ko';

    // Brillo del cuerpo: destello blanco al recibir un golpe + aura del color de su furia.
    vis.destello = Math.max(0, vis.destello - dt * 6);
    const aura = g.estado === 'recarga' ? 1.0 + Math.sin(vis.fase * 30) * 0.3 : g.estado === 'carga' ? 0.3 + g.carga.nivel * 1.2 : g.estado === 'habilidad' ? 0.9 : g.furia >= 100 ? 0.3 + Math.sin(vis.fase * 9) * 0.15 : g.furia >= 50 ? 0.12 : 0;
    vis.aura = lerp(vis.aura ?? 0, aura, Math.min(1, 10 * dt));
    const c = vis.colorAura ??= new THREE.Color();
    c.set(this.paletas[g.id].brillo).multiplyScalar(vis.aura).addScalar(vis.destello * 0.9);
    for (const m of vis.mats) m.emissive.copy(c);
    if (g.estado === 'habilidad' && g.hab.clave === 'tormenta_plumas') vis.alas.forEach((a, k) => { a.rotation.z = k ? 1.5 : -1.5; });
    if (g.estado !== 'ataque') vis.giro = 0;
    vis.raiz.rotation.y = vis.yaw + vis.giro;

    // Escudo: visible al bloquear; se encoge con la estamina y destella al parar un golpe.
    vis.escudoGolpe = Math.max(0, vis.escudoGolpe - dt * 5);
    vis.escudo.visible = g.estado === 'bloqueo' || g.estado === 'carga' || g.estado === 'recarga';
    if (g.estado === 'carga' || g.estado === 'recarga') {   // la misma burbuja hace de aura: crece y vibra con la carga
      const n = g.estado === 'carga' ? g.carga.nivel : 0.4 + Math.sin(vis.fase * 7) * 0.12;
      vis.escudo.scale.setScalar(0.85 + n * 1.0 + Math.sin(vis.fase * 40) * 0.05);
      vis.escudo.material.opacity = 0.18 + n * 0.45; vis.escudo.rotation.y += dt * (3 + n * 12);
    } else if (vis.escudo.visible) {
      vis.escudo.scale.setScalar(0.72 + 0.4 * (g.estamina / CFG.ESTAMINA) + vis.escudoGolpe * 0.18);
      vis.escudo.material.opacity = 0.26 + vis.escudoGolpe * 0.5 + Math.sin(vis.fase * 9) * 0.05;
      vis.escudo.rotation.y += dt * 0.8;
    }

    // Ojos encendidos y su estela mientras dura el trance.
    const enTrance = g.trance > 0;
    vis.ojosBrillo.forEach((ojo, k) => {
      ojo.visible = enTrance;
      if (enTrance) ojo.scale.setScalar(1 + Math.sin(vis.fase * 22 + k) * 0.25);
      const estela = this.estelas[g.id][k], pts = estela.puntos;
      if (enTrance) { pts.push(ojo.getWorldPosition(new THREE.Vector3())); if (pts.length > 15) pts.shift(); }
      else if (pts.length) pts.shift();
      estela.segs.forEach((s, j) => {
        s.visible = j < pts.length - 1 && pts[j].distanceToSquared(pts[j + 1]) > 1e-5;
        if (!s.visible) return;
        const ancho = 0.02 + 0.075 * (j / pts.length);
        s.position.copy(pts[j]).lerp(pts[j + 1], 0.5); s.lookAt(pts[j + 1]);
        s.scale.set(ancho, ancho, pts[j].distanceTo(pts[j + 1]) * 1.05);
      });
    });
  }

  cuadro(sim, alfa, dt) {
    this.t += dt;
    this.gallos.forEach((vis, i) => this.posar(vis, sim.gallos[i], alfa, dt));
    this.efectosDeEstado(sim, dt);

    for (let i = this.ondas.length - 1; i >= 0; i--) {
      const o = this.ondas[i];
      o.vida -= dt;
      if (o.vida <= 0) { this.scene.remove(o.m); o.m.material.dispose(); this.ondas.splice(i, 1); continue; }
      const k = 1 - o.vida / o.total;
      o.m.scale.setScalar(Math.max(0.01, o.radio * (1 - (1 - k) * (1 - k))));
      o.m.material.opacity = 1 - k;
    }
    const desechar = (obj) => { this.scene.remove(obj); obj.traverse((o) => o.material?.dispose()); };
    for (let i = this.tajos.length - 1; i >= 0; i--) {
      const t = this.tajos[i];
      t.vida -= dt;
      if (t.vida <= 0) { desechar(t.raiz); this.tajos.splice(i, 1); continue; }
      const k = 1 - t.vida / t.total;
      t.raiz.rotation.y += t.vel * dt;
      t.raiz.scale.setScalar(t.base * (1 + t.crece * k));
      t.raiz.traverse((o) => { if (o.material) o.material.opacity = 1 - k * k; });
    }
    for (let i = this.haces.length - 1; i >= 0; i--) {
      const h = this.haces[i];
      h.vida -= dt;
      if (h.vida <= 0) { desechar(h.m); this.haces.splice(i, 1); continue; }
      const k = h.vida / h.total, ancho = h.grosor * k;
      if (h.eje === 'y') { h.m.scale.x = ancho; h.m.scale.z = ancho; } else { h.m.scale.x = ancho; h.m.scale.y = ancho; }
      h.m.material.opacity = Math.min(1, k * 1.6);
    }
    for (let i = this.rayos.length - 1; i >= 0; i--) {
      const r = this.rayos[i];
      r.vida -= dt;
      if (r.vida <= 0) { this.scene.remove(r.g); r.material.dispose(); this.rayos.splice(i, 1); continue; }
      r.g.visible = Math.random() > 0.3;
    }

    // Partículas
    for (let i = this.particulas.length - 1; i >= 0; i--) {
      const p = this.particulas[i];
      p.vida -= dt;
      if (p.vida <= 0) { this.scene.remove(p.m); p.m.material.dispose(); this.particulas.splice(i, 1); continue; }
      p.v.y -= p.g * dt; p.v.multiplyScalar(1 - 1.5 * dt);
      p.m.position.addScaledVector(p.v, dt);
      if (p.m.position.y < 0.03) { p.m.position.y = 0.03; p.v.set(0, 0, 0); p.giro = 0; }
      p.m.rotation.x += p.giro * dt; p.m.rotation.z += p.giro * 0.7 * dt;
      if (p.crece) p.m.scale.addScalar(p.crece * dt);
      p.m.material.opacity = Math.min(1, (p.vida / p.total) * 2);
    }

    // Público, fuego y banderas
    this.euforia = Math.max(0, this.euforia - dt * 0.5);
    this.entorno.actualizar(this.t, this.euforia);

    this.moverCamara(sim, dt);

    // Zoom dramático hacia el gallo que activa una habilidad.
    let fov = 50;
    if (this.enfoque) {
      this.enfoque.t -= dt;
      const g = sim.gallos[this.enfoque.i];
      if (this.modo === 'libre') this.controls.target.lerp(new THREE.Vector3(g.x, 1 + g.y * 0.5, g.z), Math.min(1, 8 * dt));
      fov = 33;
      if (this.enfoque.t <= 0) this.enfoque = null;
    }
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = lerp(this.camera.fov, fov, Math.min(1, 9 * dt)); this.camera.updateProjectionMatrix();
    }

    // Temblor de cámara: se aplica solo al dibujar.
    this.temblor = Math.max(0, this.temblor - dt * 1.6);
    const sx = (Math.random() - 0.5) * this.temblor, sy = (Math.random() - 0.5) * this.temblor;
    this.camera.position.x += sx; this.camera.position.y += sy;
    this.composer.render();
    this.camera.position.x -= sx; this.camera.position.y -= sy;

    // Textos flotantes proyectados a pantalla
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight, v = new THREE.Vector3();
    for (let i = this.textos.length - 1; i >= 0; i--) {
      const t = this.textos[i];
      t.vida -= dt; t.pos.y += dt * 1.6;
      if (t.vida <= 0) { t.el.remove(); this.textos.splice(i, 1); continue; }
      v.copy(t.pos).project(this.camera);
      t.el.style.transform = `translate(-50%,-50%) translate(${(v.x * 0.5 + 0.5) * w}px, ${(-v.y * 0.5 + 0.5) * h}px)`;
      t.el.style.opacity = v.z > 1 ? 0 : Math.min(1, t.vida * 3);
    }
  }
}
