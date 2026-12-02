// El palenque: ruedo de tierra con círculo de cal, muro de ladrillo con cerca de
// madera, graderío de tablas con público, ramadas de paja, palmeras, banderines,
// cartel y cielo de día. Todo en low poly facetado. Devuelve `actualizar` para
// animar lo que se mueve (público, palmeras, estandartes).
import * as THREE from 'three';
import { CFG } from './sim.js';

const azar = (a, b) => a + Math.random() * (b - a);
const elegir = (lista) => lista[(Math.random() * lista.length) | 0];

function lienzo(ancho, alto, pintar, repetir = true) {
  const c = Object.assign(document.createElement('canvas'), { width: ancho, height: alto });
  pintar(c.getContext('2d'), ancho, alto);
  const t = new THREE.CanvasTexture(c);
  if (repetir) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

// Un tono distinto por cara: es lo que da el aspecto facetado.
function tintar(geo, fuerza = 0.14) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 3) col.fill(1 + (Math.random() * 2 - 1) * fuerza, i * 3, i * 3 + 9);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  return g;
}

const texTierra = () => lienzo(512, 512, (g, T) => {
  g.fillStyle = '#b0714a'; g.fillRect(0, 0, T, T);
  for (let i = 0; i < 70; i++) {                       // parches poligonales, como facetas de tierra
    const x = Math.random() * T, y = Math.random() * T, r = azar(30, 90);
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '120,70,40' : '215,150,100'},${azar(0.06, 0.16)})`;
    g.beginPath();
    for (let k = 0; k < 6; k++) { const a = k / 6 * 6.28 + azar(-0.3, 0.3), d = r * azar(0.6, 1); g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d); }
    g.fill();
  }
  for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(${Math.random() < 0.55 ? '80,44,24' : '240,190,140'},${Math.random() * 0.2})`; g.fillRect(Math.random() * T, Math.random() * T, azar(1, 3), azar(1, 3)); }
});
const texLadrillo = () => lienzo(256, 256, (g, T) => {
  g.fillStyle = '#d9c3a0'; g.fillRect(0, 0, T, T);
  const alto = T / 4, ancho = T / 2;
  for (let f = 0; f < 4; f++) for (let c = -1; c < 3; c++) {
    g.fillStyle = `hsl(${azar(14, 24)}, ${azar(40, 55)}%, ${azar(42, 54)}%)`;
    g.fillRect(c * ancho + (f % 2 ? ancho / 2 : 0) + 3, f * alto + 3, ancho - 6, alto - 6);
  }
});

// Emblema de gallo para el cartel y los estandartes.
function emblema(g, cx, cy, s, color, espejo = 1) {
  g.save(); g.translate(cx, cy); g.scale(s * espejo, s); g.fillStyle = g.strokeStyle = color; g.lineCap = 'round';
  const poli = (pts) => { g.beginPath(); pts.forEach(([x, y]) => g.lineTo(x, y)); g.closePath(); g.fill(); };
  poli([[-0.3, 0.08], [0.02, -0.1], [0.27, -0.04], [0.32, 0.2], [0.1, 0.4], [-0.2, 0.36]]);
  poli([[0.12, -0.02], [0.27, -0.46], [0.44, -0.4], [0.38, -0.02]]);
  poli([[0.43, -0.39], [0.6, -0.32], [0.43, -0.27]]);
  poli([[0.25, -0.45], [0.27, -0.62], [0.34, -0.52], [0.4, -0.64], [0.45, -0.43]]);
  g.lineWidth = 0.1;
  [[-0.62, -0.5], [-0.78, -0.25], [-0.8, 0.05]].forEach(([x, y]) => { g.beginPath(); g.moveTo(-0.2, 0.18); g.quadraticCurveTo(-0.45, y - 0.3, x, y); g.stroke(); });
  g.lineWidth = 0.05;
  [-0.05, 0.12].forEach((x) => { g.beginPath(); g.moveTo(x, 0.36); g.lineTo(x + 0.03, 0.62); g.lineTo(x + 0.16, 0.66); g.stroke(); });
  g.restore();
}
const texCartel = () => lienzo(1024, 512, (g, W, H) => {
  for (let i = 0; i < 6; i++) { g.fillStyle = `hsl(22, ${azar(38, 48)}%, ${azar(22, 28)}%)`; g.fillRect(0, i * H / 6, W, H / 6 - 3); }
  g.strokeStyle = '#c98f4a'; g.lineWidth = 16; g.strokeRect(14, 14, W - 28, H - 28);
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#f2c14e'; g.strokeStyle = '#2a160b'; g.lineJoin = 'round';
  const texto = (t, y, px) => { g.font = `${px}px Impact, sans-serif`; g.lineWidth = px * 0.12; g.strokeText(t, W / 2, y); g.fillText(t, W / 2, y); };
  texto('COLISEO', 118, 150); texto('DE GALLOS', 252, 118); g.fillStyle = '#f6ead2'; texto('TORNEO DE AGENTES', 350, 50);
  emblema(g, W / 2 - 78, 432, 62, '#f2c14e', 1); emblema(g, W / 2 + 78, 432, 62, '#f2c14e', -1);
  g.fillStyle = '#e0a93c';                              // laureles
  for (const lado of [-1, 1]) for (let i = 0; i < 9; i++) {
    const a = 0.5 + i * 0.26, x = W / 2 + lado * (330 + Math.cos(a) * 110), y = 300 - Math.sin(a) * 190 + 100;
    g.save(); g.translate(x, y); g.rotate(lado * (a - 0.4)); g.beginPath(); g.ellipse(0, 0, 30, 11, 0, 0, 6.28); g.fill(); g.restore();
  }
}, false);
const texEstandarte = (fondo) => lienzo(256, 512, (g, W, H) => {
  g.fillStyle = fondo; g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(0, 0, W, 26); g.fillRect(0, 0, 14, H); g.fillRect(W - 14, 0, 14, H);
  emblema(g, W / 2 - 6, 230, 150, '#f6c64a');
}, false);

export function construirColiseo(scene) {
  const R = CFG.R;
  const mLiso = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.92, flatShading: true, ...extra });
  const mFaceta = (color, extra = {}) => mLiso(color, { vertexColors: true, ...extra });
  const mInst = () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, flatShading: true });
  const añadir = (o, sombra = false) => { o.receiveShadow = true; o.castShadow = sombra; scene.add(o); return o; };
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e3 = new THREE.Euler(), v = new THREE.Vector3(), esc = new THREE.Vector3(1, 1, 1), c = new THREE.Color();
  const instancias = (geo, n, sombra = true) => { const o = new THREE.InstancedMesh(geo, mInst(), n); o.frustumCulled = false; añadir(o, sombra); return o; };
  const poner = (malla, i, x, y, z, ry = 0, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0) => {
    m4.compose(v.set(x, y, z), q.setFromEuler(e3.set(rx, ry, rz, 'YXZ')), esc.set(sx, sy, sz)); malla.setMatrixAt(i, m4);
  };
  const madera = () => c.setHSL(azar(0.06, 0.09), azar(0.35, 0.5), azar(0.3, 0.44));

  // ── Luz de día: cielo azul, sol alto y cálido, relleno frío
  scene.background = new THREE.Color(0xbfe3f5);
  if (scene.fog) { scene.fog.color.set(0xcfe8f4); scene.fog.near = 60; scene.fog.far = 210; }
  scene.add(new THREE.HemisphereLight(0xe4f3ff, 0x9a7650, 1.25));
  const sol = new THREE.DirectionalLight(0xfff0d2, 2.7);
  sol.position.set(15, 26, 11); sol.castShadow = true; sol.shadow.mapSize.set(4096, 4096);
  Object.assign(sol.shadow.camera, { left: -19, right: 19, top: 19, bottom: -19, near: 1, far: 70 });
  sol.shadow.bias = -0.0004; sol.shadow.normalBias = 0.03; scene.add(sol);
  const relleno = new THREE.DirectionalLight(0xa9d2ff, 0.5); relleno.position.set(-14, 9, -12); scene.add(relleno);

  // ── Ruedo: tierra, círculo de cal, terrones y piedras
  const tierra = texTierra(); tierra.repeat.set(5, 5);
  const suelo = new THREE.Mesh(new THREE.CircleGeometry(R + 0.4, 48), new THREE.MeshStandardMaterial({ map: tierra, bumpMap: tierra, bumpScale: 0.6, roughness: 1 }));
  suelo.rotation.x = -Math.PI / 2; añadir(suelo);
  const cal = new THREE.MeshStandardMaterial({ color: 0xf3e6d2, roughness: 1, transparent: true, opacity: 0.62 });
  const aro = (r0, r1) => { const o = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 40), cal); o.rotation.x = -Math.PI / 2; o.position.y = 0.012; añadir(o); };
  aro(R * 0.6, R * 0.63); aro(0.25, 0.4);
  const piedras = instancias(new THREE.DodecahedronGeometry(0.11, 0), 110);
  for (let i = 0; i < 110; i++) {
    const a = Math.random() * 6.28, r = i < 70 ? azar(R - 1.8, R - 0.1) : azar(1.5, R - 2), s = azar(0.4, 1.5);
    poner(piedras, i, Math.cos(a) * r, 0.03 * s, Math.sin(a) * r, Math.random() * 6, s, s * 0.55, s, Math.random());
    piedras.setColorAt(i, c.setHSL(0.07, azar(0.25, 0.45), azar(0.3, 0.5)));
  }

  // ── Muro bajo de ladrillo y, encima, cerca de postes y tablas
  const ladrillo = texLadrillo(); ladrillo.repeat.set(46, 2);
  const rMuro = R + 0.3;
  añadir(new THREE.Mesh(new THREE.LatheGeometry([[rMuro, 0], [rMuro, 0.62], [rMuro - 0.06, 0.62], [rMuro - 0.06, 0.74], [rMuro + 0.44, 0.74], [rMuro + 0.44, 0]].map(([x, y]) => new THREE.Vector2(x, y)), 48),
    new THREE.MeshStandardMaterial({ map: ladrillo, roughness: 0.95, flatShading: true, side: THREE.DoubleSide })), true);
  const nPostes = 52, rCerca = rMuro + 0.2, cuerda = 2 * rCerca * Math.sin(Math.PI / nPostes);
  const postes = instancias(new THREE.BoxGeometry(0.2, 1.0, 0.2), nPostes), tablas = instancias(new THREE.BoxGeometry(1, 0.16, 0.07), nPostes * 2);
  for (let i = 0; i < nPostes; i++) {
    const a = (i / nPostes) * Math.PI * 2, am = a + Math.PI / nPostes, rm = rCerca * Math.cos(Math.PI / nPostes);
    poner(postes, i, Math.cos(a) * rCerca, 1.2 + azar(-0.04, 0.06), Math.sin(a) * rCerca, -a + azar(-0.1, 0.1)); postes.setColorAt(i, madera());
    for (let k = 0; k < 2; k++) {
      poner(tablas, i * 2 + k, Math.cos(am) * rm, 1.02 + k * 0.42 + azar(-0.02, 0.02), Math.sin(am) * rm, -am + Math.PI / 2, cuerda * 1.04, 1, 1, 0, azar(-0.02, 0.02));
      tablas.setColorAt(i * 2 + k, madera());
    }
  }

  // ── Graderío de tablas en tres escalones
  const filas = [{ r: R + 1.75, y: 0.5 }, { r: R + 2.95, y: 1.15 }, { r: R + 4.15, y: 1.8 }];
  const rFuera = R + 4.9;
  añadir(new THREE.Mesh(new THREE.LatheGeometry([[R + 0.74, 0], [R + 1.15, 0], [R + 1.15, 0.5], [R + 2.35, 0.5], [R + 2.35, 1.15], [R + 3.55, 1.15], [R + 3.55, 1.8], [rFuera, 1.8], [rFuera, 0]]
    .map(([x, y]) => new THREE.Vector2(x, y)), 48), mLiso(0x8d5d38, { side: THREE.DoubleSide })), true);
  const nBar = 40, barandal = instancias(new THREE.BoxGeometry(0.16, 1.1, 0.16), nBar), travesaño = instancias(new THREE.BoxGeometry(1, 0.12, 0.08), nBar);
  for (let i = 0; i < nBar; i++) {
    const a = (i / nBar) * Math.PI * 2, am = a + Math.PI / nBar, rm = rFuera * Math.cos(Math.PI / nBar);
    poner(barandal, i, Math.cos(a) * rFuera, 2.35, Math.sin(a) * rFuera, -a); barandal.setColorAt(i, madera());
    poner(travesaño, i, Math.cos(am) * rm, 2.75, Math.sin(am) * rm, -am + Math.PI / 2, 2 * rFuera * Math.sin(Math.PI / nBar)); travesaño.setColorAt(i, madera());
  }

  // ── Terreno alrededor: tierra pisada, pasto y arbustos
  const pisada = new THREE.Mesh(new THREE.RingGeometry(R, R + 13, 40), mLiso(0xb98558)); pisada.rotation.x = -Math.PI / 2; pisada.position.y = -0.02; añadir(pisada);
  const pasto = new THREE.Mesh(tintar(new THREE.CircleGeometry(220, 40, 0, Math.PI * 2).rotateX(-Math.PI / 2), 0.08), mFaceta(0x86b858)); pasto.position.y = -0.06; añadir(pasto);

  // ── Ramadas: postes, techo de paja a cuatro aguas y mostrador
  const gTecho = tintar(new THREE.ConeGeometry(3.5, 1.9, 4, 2).rotateY(Math.PI / 4), 0.18), gFalda = tintar(new THREE.ConeGeometry(4.1, 1.0, 4, 1, true).rotateY(Math.PI / 4), 0.18);
  const mPaja = mFaceta(0xdcb866, { side: THREE.DoubleSide }), mPajaOscura = mFaceta(0xb98f48, { side: THREE.DoubleSide });
  const nRamadas = 9, pilares = instancias(new THREE.BoxGeometry(0.22, 3.7, 0.22), nRamadas * 4), mostradores = instancias(new THREE.BoxGeometry(3.4, 0.9, 0.7), nRamadas);
  for (let i = 0; i < nRamadas; i++) {
    const a = (i / nRamadas) * Math.PI * 2 + 0.52, r = R + 8.6, x = Math.cos(a) * r, z = Math.sin(a) * r, alto = azar(3.5, 4.1);
    const grupo = new THREE.Group(); grupo.position.set(x, 0, z); grupo.rotation.y = -a + Math.PI / 2; scene.add(grupo);
    const techo = new THREE.Mesh(gTecho, mPaja); techo.position.y = alto + 1.25; techo.scale.set(1, 1, 0.82); techo.castShadow = true; grupo.add(techo);
    const falda = new THREE.Mesh(gFalda, mPajaOscura); falda.position.y = alto + 0.2; falda.scale.set(1, 1, 0.82); falda.castShadow = true; grupo.add(falda);
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([dx, dz], k) => {
      v.set(dx * 2.3, 0, dz * 1.8).applyEuler(grupo.rotation);
      poner(pilares, i * 4 + k, x + v.x, alto / 2, z + v.z, grupo.rotation.y, 1, alto / 3.7, 1); pilares.setColorAt(i * 4 + k, madera());
    });
    v.set(0, 0, 1.2).applyEuler(grupo.rotation);
    poner(mostradores, i, x + v.x, 0.45, z + v.z, grupo.rotation.y); mostradores.setColorAt(i, madera());
  }

  // ── Palmeras: tronco curvo por tramos y copa de hojas caídas
  const gHoja = (() => {
    const pos = [], idx = [], n = 5;
    for (let j = 0; j <= n; j++) {
      const t = j / n, w = 0.5 * Math.sin(Math.PI * Math.pow(t, 0.6)) + 0.04, z = t * 3.4, y = Math.sin(t * 1.5) * 0.9 - t * t * 2.1;
      pos.push(-w, y - 0.18, z, 0, y, z, w, y - 0.18, z);
    }
    for (let j = 0; j < n; j++) { const a = j * 3, b = a + 3; idx.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    return tintar(g, 0.2);
  })();
  const mHoja = mFaceta(0x4fa046, { side: THREE.DoubleSide }), mHoja2 = mFaceta(0x6fbd4c, { side: THREE.DoubleSide });
  const gTramo = tintar(new THREE.CylinderGeometry(0.2, 0.27, 1.25, 6), 0.15), mTronco = mFaceta(0x8a6844);
  const copas = [];
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2 + azar(-0.12, 0.12), r = azar(R + 12.5, R + 22), tramos = 5 + ((Math.random() * 3) | 0), curva = azar(-0.09, 0.09);
    const palma = new THREE.Group(); palma.position.set(Math.cos(a) * r, 0, Math.sin(a) * r); palma.rotation.y = Math.random() * 6.28; scene.add(palma);
    let nodo = palma;
    for (let k = 0; k < tramos; k++) {
      const t = new THREE.Group(); t.position.y = k ? 1.2 : 0; t.rotation.z = curva; nodo.add(t);
      const tronco = new THREE.Mesh(gTramo, mTronco); tronco.position.y = 0.6; tronco.scale.setScalar(1 - k * 0.07); tronco.castShadow = true; t.add(tronco); nodo = t;
    }
    const copa = new THREE.Group(); copa.position.y = 1.25; nodo.add(copa);
    for (let k = 0; k < 9; k++) {
      const hoja = new THREE.Mesh(gHoja, k % 2 ? mHoja : mHoja2); hoja.rotation.set(azar(-0.5, 0.15), (k / 9) * 6.28 + azar(-0.2, 0.2), 0, 'YXZ'); hoja.scale.setScalar(azar(0.85, 1.15)); hoja.castShadow = true; copa.add(hoja);
    }
    copas.push({ copa, fase: Math.random() * 6 });
  }

  // ── Banderines: cuerdas colgadas entre postes altos alrededor del graderío
  const nAstas = 10, rAsta = rFuera + 0.5, hAsta = 5.6, pos = [], col = [], cuerdas = [];
  const colores = [0xe2453a, 0xf2c230, 0x3a78e0, 0x42b85a, 0xf6ead2, 0xf08a2a].map((h) => new THREE.Color(h));
  const astas = instancias(new THREE.CylinderGeometry(0.07, 0.1, hAsta, 6), nAstas);
  const tira = (ax, ay, az, bx, by, bz, cuantos, caida) => {
    const punto = (t) => [ax + (bx - ax) * t, ay + (by - ay) * t - Math.sin(Math.PI * t) * caida, az + (bz - az) * t];
    for (let k = 0; k < cuantos; k++) {
      const p0 = punto((k + 0.12) / cuantos), p1 = punto((k + 0.88) / cuantos), pm = punto((k + 0.5) / cuantos), tinte = elegir(colores);
      pos.push(...p0, ...p1, pm[0], pm[1] - 0.62, pm[2]);
      for (let j = 0; j < 3; j++) col.push(tinte.r, tinte.g, tinte.b);
      cuerdas.push(...punto(k / cuantos), ...punto((k + 1) / cuantos));
    }
  };
  for (let i = 0; i < nAstas; i++) {
    const a = (i / nAstas) * Math.PI * 2 + 0.16, b = ((i + 1) / nAstas) * Math.PI * 2 + 0.16;
    poner(astas, i, Math.cos(a) * rAsta, hAsta / 2, Math.sin(a) * rAsta); astas.setColorAt(i, madera());
    tira(Math.cos(a) * rAsta, hAsta - 0.1, Math.sin(a) * rAsta, Math.cos(b) * rAsta, hAsta - 0.1, Math.sin(b) * rAsta, 13, 0.9);
    if (i % 2 === 0) tira(Math.cos(a) * rAsta, hAsta - 0.5, Math.sin(a) * rAsta, Math.cos(a) * (R + 8), 4.6, Math.sin(a) * (R + 8), 5, 0.3);
  }
  const gBand = new THREE.BufferGeometry();
  gBand.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); gBand.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); gBand.computeVertexNormals();
  scene.add(new THREE.Mesh(gBand, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 1, flatShading: true })));
  const gCuerda = new THREE.BufferGeometry(); gCuerda.setAttribute('position', new THREE.Float32BufferAttribute(cuerdas, 3));
  scene.add(new THREE.LineSegments(gCuerda, new THREE.LineBasicMaterial({ color: 0x5a4030 })));

  // ── Cartel del torneo con dos estandartes, al fondo de la vista principal
  const telas = [];
  const zCartel = -(rFuera + 1.6);
  const cartel = new THREE.Mesh(new THREE.BoxGeometry(8.4, 4.2, 0.3), [mLiso(0x5a3620), mLiso(0x5a3620), mLiso(0x5a3620), mLiso(0x5a3620), new THREE.MeshStandardMaterial({ map: texCartel(), roughness: 0.9 }), mLiso(0x5a3620)]);
  cartel.position.set(0, 5.1, zCartel); añadir(cartel, true);
  [-3.7, 3.7].forEach((x) => { const pie = new THREE.Mesh(new THREE.BoxGeometry(0.35, 7.4, 0.35), mLiso(0x6b452a)); pie.position.set(x, 3.7, zCartel - 0.1); añadir(pie, true); });
  const formaTela = new THREE.Shape([[0, 1], [1, 1], [1, 0.14], [0.5, 0], [0, 0.14]].map(([x, y]) => new THREE.Vector2(x, y)));
  const estandarte = (x, y, z, ry, fondo, ancho = 1.9, alto = 3.6) => {
    const geo = new THREE.ShapeGeometry(formaTela); geo.translate(-0.5, -1, 0);
    const tela = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: texEstandarte(fondo), roughness: 1, side: THREE.DoubleSide }));
    tela.scale.set(ancho, alto, 1); tela.position.set(x, y, z); tela.rotation.y = ry; tela.castShadow = true; scene.add(tela);
    const vara = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, ancho + 0.3, 6).rotateZ(Math.PI / 2), mLiso(0x5a4030)); vara.position.set(x, y, z); vara.rotation.y = ry; scene.add(vara);
    telas.push({ tela, fase: x + z });
  };
  estandarte(-5.6, 6.6, zCartel + 0.2, 0, '#b8281f'); estandarte(5.6, 6.6, zCartel + 0.2, 0, '#b8281f');
  // Esquinas de cada equipo sobre la cerca: rojo al oeste, azul al este.
  estandarte(-(rCerca + 0.15), 2.9, 0, Math.PI / 2, '#c8402f', 1.5, 2.1); estandarte(rCerca + 0.15, 2.9, 0, -Math.PI / 2, '#2f62c8', 1.5, 2.1);

  // ── Público de pie: cuerpo, cabeza, sombrero de paja y brazos en alto
  const gente = [], pieles = [0xe2b98f, 0xc98f62, 0x9a6a46, 0xf0cfa8, 0x7a5236];
  const ropas = [0xf2efe6, 0xe85d4a, 0x4a8fe0, 0xf2c230, 0x58b868, 0xd97ab0, 0xf08a2a, 0x8e6ad0, 0x3aa8a0];
  for (const f of filas) {
    const n = Math.floor((2 * Math.PI * f.r) / 0.64);
    for (let i = 0; i < n; i++) {
      if (Math.random() < 0.1) continue;
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.03;
      gente.push({ x: Math.cos(a) * f.r, y: f.y, z: Math.sin(a) * f.r, a, fase: Math.random() * 6.28, brio: 0.35 + Math.random() * 0.65, alto: azar(0.92, 1.15),
        color: elegir(ropas), piel: elegir(pieles), brazos: Math.random() < 0.55, sombrero: Math.random() < 0.45 });
    }
  }
  const conBrazos = gente.filter((p) => p.brazos), conSombrero = gente.filter((p) => p.sombrero);
  const cuerpos = instancias(new THREE.CylinderGeometry(0.21, 0.27, 0.78, 6), gente.length), cabezas = instancias(new THREE.IcosahedronGeometry(0.17, 0), gente.length);
  const brazos = instancias(new THREE.BoxGeometry(0.09, 0.48, 0.09), conBrazos.length * 2, false);
  const sombreros = instancias(new THREE.LatheGeometry([[0, 0.2], [0.13, 0.17], [0.16, 0.04], [0.34, 0], [0.34, -0.02], [0, -0.02]].map(([x, y]) => new THREE.Vector2(x, y)), 7), conSombrero.length, false);
  gente.forEach((p, i) => { cuerpos.setColorAt(i, c.set(p.color).multiplyScalar(azar(0.85, 1.05))); cabezas.setColorAt(i, c.set(p.piel)); });
  conBrazos.forEach((p, i) => { brazos.setColorAt(i * 2, c.set(p.piel)); brazos.setColorAt(i * 2 + 1, c.set(p.piel)); });
  conSombrero.forEach((p, i) => sombreros.setColorAt(i, c.setHSL(azar(0.1, 0.13), azar(0.5, 0.65), azar(0.6, 0.72))));

  // ── Cielo: cúpula azul, sol, nubes facetadas, árboles y montañas en dos planos
  const gCielo = new THREE.SphereGeometry(230, 24, 12), pc = gCielo.attributes.position, tonos = [];
  const horizonte = new THREE.Color(0xe6f5fb), cenit = new THREE.Color(0x4a9be6);
  for (let i = 0; i < pc.count; i++) { c.copy(horizonte).lerp(cenit, Math.min(1, Math.max(0, pc.getY(i) / 230) * 1.7)); tonos.push(c.r, c.g, c.b); }
  gCielo.setAttribute('color', new THREE.Float32BufferAttribute(tonos, 3));
  scene.add(new THREE.Mesh(gCielo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })));
  const disco = new THREE.Mesh(new THREE.CircleGeometry(9, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff6d8).multiplyScalar(3), fog: false }));
  disco.position.copy(sol.position).normalize().multiplyScalar(200); disco.lookAt(0, 0, 0); scene.add(disco);
  const mNube = mFaceta(0xffffff, { fog: false, roughness: 1, emissive: 0x9fb4c8, emissiveIntensity: 0.6 }), gNube = tintar(new THREE.IcosahedronGeometry(1, 0), 0.05);
  for (let i = 0; i < 14; i++) {
    const a = Math.random() * 6.28, d = azar(110, 170), y = azar(34, 75);
    for (let k = 0; k < 5; k++) {
      const n = new THREE.Mesh(gNube, mNube), s = azar(5, 10);
      n.position.set(Math.cos(a) * d + azar(-11, 11), y + azar(-1.5, 1.5), Math.sin(a) * d + azar(-11, 11)); n.scale.set(s, s * 0.45, s); n.rotation.y = Math.random() * 6; scene.add(n);
    }
  }
  const nArboles = 70, copasArbol = instancias(new THREE.IcosahedronGeometry(1, 0), nArboles), troncos = instancias(new THREE.CylinderGeometry(0.2, 0.3, 2, 5), nArboles);
  for (let i = 0; i < nArboles; i++) {
    const a = Math.random() * 6.28, r = azar(R + 24, R + 75), s = azar(1.6, 3.2), x = Math.cos(a) * r, z = Math.sin(a) * r;
    poner(troncos, i, x, 1, z); troncos.setColorAt(i, madera());
    poner(copasArbol, i, x, 2 + s * 0.8, z, Math.random() * 6, s, s * 1.15, s); copasArbol.setColorAt(i, c.setHSL(azar(0.25, 0.33), azar(0.4, 0.55), azar(0.3, 0.42)));
  }
  for (let i = 0; i < 36; i++) {
    const lejos = i % 2, a = (i / 36) * Math.PI * 2 + Math.random() * 0.15, d = lejos ? azar(150, 180) : azar(100, 125), alto = lejos ? azar(30, 55) : azar(12, 24);
    const monte = new THREE.Mesh(tintar(new THREE.ConeGeometry(azar(22, 38), alto, 6, 2), 0.1), mFaceta(lejos ? 0x8fb4c8 : 0x6f9f5c));
    monte.position.set(Math.cos(a) * d, alto / 2 - 0.5, Math.sin(a) * d); monte.rotation.y = Math.random() * 3; scene.add(monte);
  }

  function actualizar(t, euforia) {
    const salto = (p) => Math.abs(Math.sin(t * (3 + p.brio * 5 * euforia + p.brio) + p.fase)) * (0.05 + euforia * 0.5 * p.brio);
    gente.forEach((p, i) => {
      const s = salto(p), ry = -p.a - Math.PI / 2;
      poner(cuerpos, i, p.x, p.y + 0.39 * p.alto + s, p.z, ry, 1, p.alto, 1);
      poner(cabezas, i, p.x, p.y + 0.9 * p.alto + s, p.z, ry);
    });
    conSombrero.forEach((p, i) => poner(sombreros, i, p.x, p.y + 1.03 * p.alto + salto(p), p.z, p.fase));
    conBrazos.forEach((p, i) => {
      const s = salto(p), arriba = Math.min(1, 0.15 + euforia * 1.4 * p.brio), ix = -Math.sin(p.a), iz = Math.cos(p.a);
      for (const lado of [-1, 1]) {
        poner(brazos, i * 2 + (lado > 0 ? 1 : 0), p.x + ix * lado * 0.26, p.y + (0.56 + arriba * 0.38) * p.alto + s, p.z + iz * lado * 0.26,
          -p.a - Math.PI / 2, 1, 1, 1, 0, lado * (2.6 - arriba * 2.3) + Math.sin(t * 9 + p.fase) * 0.2 * euforia);
      }
    });
    for (const o of [cuerpos, cabezas, brazos, sombreros]) o.instanceMatrix.needsUpdate = true;
    copas.forEach(({ copa, fase }) => { copa.rotation.z = Math.sin(t * 0.9 + fase) * 0.05; copa.rotation.x = Math.cos(t * 0.7 + fase) * 0.04; });
    telas.forEach(({ tela, fase }) => { tela.rotation.x = Math.sin(t * 1.6 + fase) * 0.06; });
  }
  actualizar(0, 0);
  return { actualizar };
}
