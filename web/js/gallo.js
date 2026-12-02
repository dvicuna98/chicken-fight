// Modelo del gallo de pelea en low poly facetado: pocas caras grandes, sombreado plano y
// un tono distinto por cara. Pecho inflado, cuello grueso con golilla erizada, cresta
// grande y dentada, ceño pesado, pico en gancho, alas en guardia, cola de cuchillas y
// patas gruesas con espolón. Devuelve los pivotes que usa la animación de escena.js y
// una función `animar` para las piezas secundarias.
import * as THREE from 'three';

const liso = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.78, flatShading: true, vertexColors: true, ...extra });
const pluma = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.7, flatShading: true, vertexColors: true, side: THREE.DoubleSide, ...extra });
const tono = (hex, luz, sat = 0) => {
  const c = new THREE.Color(hex), h = {};
  c.getHSL(h);
  return c.setHSL(h.h, Math.max(0, Math.min(1, h.s + sat)), Math.max(0, Math.min(1, h.l + luz)));
};

// Postura de pelea: el cuello se adelanta y la cabeza se nivela para mirar al rival.
const CUELLO_ADELANTE = 0.32, CABEZA_NIVEL = -0.26;

// Separa las caras y le da a cada una un tono propio (multiplica el color del material).
const facetadas = new WeakMap();
function facetar(geo, fuerza = 0.16) {
  if (geo.attributes.color) return geo;
  if (facetadas.has(geo)) return facetadas.get(geo);
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  const n = g.attributes.position.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 3) { const k = 1 + (Math.random() * 2 - 1) * fuerza; col.fill(k, i * 3, i * 3 + 9); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  facetadas.set(geo, g);
  return g;
}

// Una pluma: hoja con nervio central levantado, que crece en +Y y se curva hacia +Z.
// `afilada` la vuelve una cuchilla: ancha cerca de la base y en punta recta.
function geoPluma(largo, ancho, curva = 0, filas = 3, afilada = false) {
  const pos = [], idx = [];
  for (let j = 0; j <= filas; j++) {
    const t = j / filas;
    const w = afilada
      ? ancho * (t < 0.3 ? 0.55 + 1.5 * t : (1 - t) / 0.7)
      : ancho * (0.45 + 0.55 * Math.sin(Math.PI * Math.pow(t, 0.6))) * (1 - Math.pow(t, 4));
    const y = t * largo, z = curva * t * t;
    pos.push(-w, y, z, 0, y, z + ancho * 0.4 * (1 - t), w, y, z);
  }
  for (let j = 0; j < filas; j++) {
    const a = j * 3, b = a + 3;
    idx.push(a, a + 1, b, a + 1, b + 1, b, a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

// Pluma teñida por caras: del color de la base al de la punta, como las llamas de los retratos.
function plumaTinte(largo, ancho, curva, filas, afilada, cBase, cPunta, desde = 0.25) {
  const g = geoPluma(largo, ancho, curva, filas, afilada).toNonIndexed(), q = g.attributes.position, col = [];
  const a = new THREE.Color(cBase), b = new THREE.Color(cPunta), c = new THREE.Color();
  for (let i = 0; i < q.count; i += 3) {
    const t = (q.getY(i) + q.getY(i + 1) + q.getY(i + 2)) / 3 / largo;
    c.copy(a).lerp(b, Math.max(0, Math.min(1, (t - desde) / (1 - desde)))).multiplyScalar(0.88 + Math.random() * 0.24);
    for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
  return g;
}

// Cuerpo: esfera de pocas caras deformada en cuña (pecho ancho, alto y salido como quilla;
// rabadilla estrecha y levantada), con un color por cara.
function geoCuerpo(cCuerpo, cPecho) {
  const base = new THREE.SphereGeometry(1, 10, 6), p = base.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const frente = Math.max(0, z), atras = Math.max(0, -z);
    x *= 0.45 * (1 + 0.3 * frente - 0.45 * atras * atras);
    y = y * 0.45 * (1 + 0.22 * frente - 0.28 * atras) + 0.07 * frente + 0.2 * atras * atras;
    z = z * 0.64 + 0.07 * frente * (1 - Math.abs(y) * 1.2);
    p.setXYZ(i, x, y, z);
  }
  const g = base.toNonIndexed(), q = g.attributes.position, col = [];
  const a = new THREE.Color(cCuerpo), b = new THREE.Color(cPecho), oscuro = tono(cCuerpo, -0.16), c = new THREE.Color();
  for (let i = 0; i < q.count; i += 3) {
    const y = (q.getY(i) + q.getY(i + 1) + q.getY(i + 2)) / 3, z = (q.getZ(i) + q.getZ(i + 1) + q.getZ(i + 2)) / 3 / 0.64;
    c.copy(a).lerp(b, Math.min(1, Math.max(0, z) * 0.9 + Math.max(0, -y) * 1.4)).lerp(oscuro, Math.max(0, -z) * 0.6).multiplyScalar(0.84 + Math.random() * 0.32);
    for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
  return g;
}

// Cresta de plumas: mechones largos y afilados echados hacia atrás, teñidos de la base a la punta.
function geoCresta(cBase, cPunta) {
  const s = new THREE.Shape();
  s.moveTo(0.22, 0);
  [[0.21, 0.1], [0.12, 0.15], [0.03, 0.37], [0.0, 0.2], [-0.17, 0.44], [-0.14, 0.21], [-0.38, 0.38], [-0.27, 0.15],
    [-0.52, 0.22], [-0.31, 0.05], [-0.47, -0.03], [-0.24, -0.08], [-0.1, -0.03]]
    .forEach(([x, y]) => s.lineTo(x, y));
  s.lineTo(0.22, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.07, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 1 });
  g.translate(0, 0, -0.035); g.rotateY(-Math.PI / 2);
  const q = g.attributes.position, col = [], a = new THREE.Color(cBase), b = new THREE.Color(cPunta), c = new THREE.Color();
  for (let i = 0; i < q.count; i++) {
    const t = Math.max(0, Math.min(1, (q.getY(i) - 0.1) / 0.3 + Math.max(0, -q.getZ(i) - 0.25) * 2.2));
    c.copy(a).lerp(b, t); col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

function geoPico(radio, largo, gancho) {
  const g = new THREE.ConeGeometry(radio, largo, 5, 3);
  g.rotateX(Math.PI / 2); g.translate(0, 0, largo / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const z = p.getZ(i) / largo; p.setY(i, p.getY(i) * (1 - 0.25 * z) - gancho * z * z * z); }
  g.computeVertexNormals();
  return g;
}

export function crearGallo(p, brillo) {
  const raiz = new THREE.Group();
  const inclinar = new THREE.Group(); inclinar.position.y = 0.5; raiz.add(inclinar);
  const mats = {
    cuerpo: liso(0xffffff),
    cabeza: liso(p.cuerpo),
    collar: pluma(p.cuello), collar2: pluma(tono(p.cuello, 0.1)), collar3: pluma(tono(p.cuello, -0.1)),
    pechera: pluma(tono(p.pecho, -0.06)), pechera2: pluma(tono(p.pecho, 0.06)),
    ala: pluma(tono(p.cuerpo, 0.05)), ala2: pluma(tono(p.cuerpo, -0.1)), ala3: pluma(tono(p.cuerpo, -0.2)), alaPunta: pluma(p.cola2),
    cola: pluma(p.cola, { metalness: 0.12, roughness: 0.55 }), cola2: pluma(p.cola2, { metalness: 0.12, roughness: 0.55 }),
    colaLuz: pluma(tono(p.cola, 0.16, 0.1), { metalness: 0.12, roughness: 0.55 }),
    rojo: liso(p.barba ?? 0xd0302a, { roughness: 0.55 }), rojoOscuro: liso(p.cara ?? 0xa32220, { roughness: 0.6 }),
    tinte: pluma(0xffffff), tinteLiso: liso(0xffffff, { roughness: 0.6 }), oreja: liso(p.cara ?? 0xf7f1e4, { roughness: 0.5 }),
    pico: liso(0xf2b430, { roughness: 0.45 }), picoBajo: liso(0xd9982a, { roughness: 0.5 }),
    pata: liso(0xe9a92c, { roughness: 0.6 }), una: liso(0x3a2a1c, { roughness: 0.4 }),
    iris: liso(0xffc21e, { roughness: 0.25 }), negro: liso(0x120c08, { roughness: 0.2 }), blanco: liso(0xf7f1e4, { roughness: 0.5 }),
    ceja: liso(new THREE.Color(p.cuerpo).multiplyScalar(0.58)),
  };
  const punta = p.punta ?? p.cuello, colaPunta = p.colaPunta ?? p.cola2;
  const pechera = p.pechera ?? p.pecho, pecheraPunta = p.pecheraPunta ?? pechera;
  const m = (geo, material, padre) => { const o = new THREE.Mesh(facetar(geo), material); o.castShadow = true; padre.add(o); return o; };

  // ── Cuerpo y lomo
  m(geoCuerpo(p.cuerpo, p.pecho), mats.cuerpo, inclinar).position.set(0, 0.26, 0);
  // Plumas del lomo que caen sobre los costados (silla), en punta.
  const gSilla = [plumaTinte(0.4, 0.1, 0.06, 3, true, p.cuello, punta, 0.35), plumaTinte(0.4, 0.1, 0.06, 3, true, tono(p.cuello, -0.1), punta, 0.5)];
  for (let i = 0; i < 12; i++) {
    const lado = i % 2 ? 1 : -1, k = Math.floor(i / 2);
    const piv = new THREE.Group(); piv.position.set(lado * 0.1, 0.58 - k * 0.012, -0.12 - k * 0.07);
    piv.rotation.set(0.5 + k * 0.05, 0, -lado * (2.2 + k * 0.03), 'YZX'); inclinar.add(piv);
    m(gSilla[k % 2], mats.tinte, piv);
  }

  // ── Cuello grueso echado hacia delante, con golilla erizada en cuatro coronas de púas
  const cuello = new THREE.Group(); cuello.position.set(0, 0.46, 0.4); inclinar.add(cuello);
  const nuca = new THREE.Group(); nuca.rotation.x = CUELLO_ADELANTE; cuello.add(nuca);
  m(new THREE.CylinderGeometry(0.135, 0.25, 0.5, 7, 1), mats.collar, nuca).position.y = 0.19;
  const corona = (n, y, radio, largo, ancho, caida, tintes, desfase, frente) => {
    const geos = tintes.map(([a, b, d]) => plumaTinte(largo, ancho, -0.07, 3, true, a, b, d));
    const gFrente = frente && plumaTinte(largo, ancho, -0.07, 3, true, frente[0], frente[1], frente[2]);   // curva negativa: las puntas se levantan hacia fuera
    for (let i = 0; i < n; i++) {
      const giro = new THREE.Group(); const ang = (i / n) * Math.PI * 2 + desfase; giro.rotation.y = ang; nuca.add(giro);
      const pl = m(gFrente && Math.cos(ang) > 0.25 ? gFrente : geos[i % geos.length], mats.tinte, giro);
      pl.position.set(0, y, radio); pl.rotation.x = Math.PI - caida - (i % 2) * 0.1;
    }
  };
  const osc = tono(p.cuello, -0.1), cla = tono(p.cuello, 0.06);
  corona(7, 0.43, 0.115, 0.27, 0.105, 0.3, [[cla, punta, 0.6], [p.cuello, punta, 0.75]], 0);
  corona(8, 0.3, 0.16, 0.32, 0.12, 0.44, [[p.cuello, punta, 0.45], [osc, punta, 0.6]], 0.22, [pechera, pecheraPunta, 0.5]);
  corona(9, 0.16, 0.21, 0.36, 0.135, 0.56, [[osc, punta, 0.35], [p.cuello, punta, 0.25]], 0.1, [pechera, pecheraPunta, 0.4]);
  corona(10, 0.03, 0.25, 0.38, 0.15, 0.66, [[p.cuello, punta, 0.2], [osc, punta, 0.3]], 0.3, [pechera, pecheraPunta, 0.3]);

  // ── Cabeza: cresta dentada, ceño pesado, ojos chicos, pico en gancho, barbas y orejillas
  const cabeza = new THREE.Group(); cabeza.position.set(0, 0.45, 0.02); cabeza.scale.setScalar(1.22); cabeza.rotation.x = CABEZA_NIVEL; nuca.add(cabeza);
  const craneo = m(new THREE.IcosahedronGeometry(0.17, 1), mats.cabeza, cabeza); craneo.scale.set(0.95, 0.94, 1.16); craneo.position.set(0, 0.1, 0.05);
  const cCresta = p.cresta ?? 0xd0302a, cCrestaPunta = p.crestaPunta ?? cCresta;
  const cresta = m(geoCresta(cCresta, cCrestaPunta), mats.tinteLiso, cabeza); cresta.position.set(0, 0.19, 0.1); cresta.rotation.x = -0.42;
  // Mechones a los lados de la cresta, abiertos y hacia atrás.
  [-1, 1].forEach((s) => [0, 1, 2].forEach((k) => {
    const piv = new THREE.Group(); piv.position.set(s * 0.07, 0.2 - k * 0.03, 0.06 - k * 0.07);
    piv.rotation.set(-0.95 - k * 0.3, 0, -s * (0.35 + k * 0.12)); cabeza.add(piv);
    m(plumaTinte(0.36 - k * 0.03, 0.075, -0.05, 3, true, k % 2 ? tono(cCresta, -0.08) : cCresta, cCrestaPunta, 0.4), mats.tinte, piv);
  }));
  m(geoPico(0.1, 0.36, 0.13), mats.pico, cabeza).position.set(0, 0.105, 0.18);
  m(geoPico(0.062, 0.22, -0.02), mats.picoBajo, cabeza).position.set(0, 0.04, 0.18);
  // Hueso de la frente: cuña que baja hacia el pico y une las dos cejas.
  const frente = m(new THREE.BoxGeometry(0.17, 0.05, 0.15), mats.cabeza, cabeza); frente.position.set(0, 0.2, 0.16); frente.rotation.x = 0.62;
  const ojosBrillo = [-1, 1].map((s) => {
    const barba = m(new THREE.OctahedronGeometry(0.06, 0), mats.rojo, cabeza); barba.scale.set(0.6, 2.2, 0.95); barba.position.set(s * 0.045, -0.1, 0.17);
    const cara = m(new THREE.SphereGeometry(0.075, 6, 4), mats.rojoOscuro, cabeza); cara.scale.set(0.35, 1, 1.15); cara.position.set(s * 0.14, 0.09, 0.13);
    const oreja = m(new THREE.SphereGeometry(0.04, 6, 4), mats.oreja, cabeza); oreja.scale.set(0.4, 1.2, 0.9); oreja.position.set(s * 0.155, 0.02, 0.01);
    m(new THREE.SphereGeometry(0.036, 6, 4), mats.iris, cabeza).position.set(s * 0.145, 0.125, 0.15);
    m(new THREE.SphereGeometry(0.019, 6, 4), mats.negro, cabeza).position.set(s * 0.17, 0.125, 0.162);
    // Ceja: cuña gruesa que tapa media pupila, baja hacia el pico y se cierra hacia el centro.
    const ceja = m(new THREE.BoxGeometry(0.05, 0.042, 0.18), mats.ceja, cabeza); ceja.position.set(s * 0.138, 0.166, 0.155); ceja.rotation.set(0.6, -s * 0.22, -s * 0.3);
    // Ojo que se enciende en trance.
    const luz = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 4), brillo(p.brillo, 7)); luz.position.set(s * 0.165, 0.125, 0.16); luz.visible = false; cabeza.add(luz);
    return luz;
  });

  // ── Alas en guardia: hombro abultado + cobertoras + secundarias + primarias, cada pluma con su pivote
  const alas = [-1, 1].map((s) => {
    const ala = new THREE.Group(); ala.position.set(s * 0.4, 0.45, 0.16); inclinar.add(ala);
    // La guardia separa el ala del cuerpo sin tocar el pivote que mueve escena.js.
    const guardia = new THREE.Group(); guardia.rotation.set(0, -s * 0.2, s * 0.24); ala.add(guardia);
    const hombro = m(new THREE.IcosahedronGeometry(1, 0), mats.cabeza, guardia); hombro.scale.set(0.09, 0.15, 0.22); hombro.position.set(s * 0.035, -0.05, -0.03);
    const abanico = new THREE.Group(); abanico.position.set(s * 0.085, 0.0, 0.02); abanico.rotation.x = -Math.PI / 2 - 0.42; abanico.scale.setScalar(1.22); guardia.add(abanico);
    const plumas = [];
    const fila = (n, largo, ancho, desde, hasta, apertura, material, y0) => {
      for (let i = 0; i < n; i++) {
        const t = n > 1 ? i / (n - 1) : 0;
        const piv = new THREE.Group(); piv.position.set(s * (0.012 + y0 * 0.03), y0, 0); abanico.add(piv);
        const pl = m(plumaTinte(largo * (1 - 0.18 * t), ancho, 0.03, 3, true, material[i % material.length], material.punta ?? material[i % material.length], 0.5), mats.tinte, piv);
        pl.rotation.y = s * Math.PI / 2;
        const cerrada = desde + (hasta - desde) * t;
        piv.rotation.x = cerrada; plumas.push({ piv, cerrada, abre: apertura * (0.25 + t) });
      }
    };
    const con = (lista, pt) => Object.assign(lista, { punta: pt });
    fila(5, 0.66, 0.15, -0.34, 0.3, 0.9, con([tono(p.cuerpo, -0.2), tono(p.cuerpo, -0.12)], punta), 0.02);    // primarias, con la punta encendida
    fila(5, 0.5, 0.16, -0.4, 0.34, 0.8, con([tono(p.cuerpo, -0.1), tono(p.cuerpo, -0.18)], tono(punta, -0.12)), 0.0);   // secundarias
    fila(5, 0.3, 0.15, -0.46, 0.4, 0.6, [tono(p.cuerpo, 0.05), tono(p.cuello, -0.06)], -0.01);                // cobertoras, más claras
    ala.userData.plumas = plumas;
    return ala;
  });

  // ── Cola: cuchillas largas en abanico hacia arriba y atrás, capa baja de cobertoras y dos hoces
  const cola = new THREE.Group(); cola.position.set(0, 0.46, -0.5); cola.scale.setScalar(1.28); inclinar.add(cola);
  const grupa = m(new THREE.IcosahedronGeometry(1, 0), mats.cola2, cola); grupa.scale.set(0.15, 0.13, 0.17); grupa.position.set(0, 0.02, 0.04);
  const hoces = [];
  for (let i = -4; i <= 4; i++) {
    const a = Math.abs(i);
    const piv = new THREE.Group(); piv.rotation.set(-0.58 - a * 0.1, 0, i * 0.2, 'ZXY'); cola.add(piv);
    m(plumaTinte(1.18 - a * 0.07 - (a % 2) * 0.12, 0.15, -0.38, 4, true, [p.cola, p.cola2, tono(p.cola, 0.08)][a % 3], colaPunta, 0.3), mats.tinte, piv);
    hoces.push({ piv, base: piv.rotation.x, fase: i });
  }
  for (let i = -3; i <= 3; i++) {
    const a = Math.abs(i);
    const piv = new THREE.Group(); piv.position.set(0, -0.02, -0.02); piv.rotation.set(-1.0 - a * 0.07, 0, i * 0.27, 'ZXY'); cola.add(piv);
    m(plumaTinte(0.74 - a * 0.05, 0.13, -0.16, 3, true, [p.cola2, p.cola][a % 2], colaPunta, 0.45), mats.tinte, piv);
    hoces.push({ piv, base: piv.rotation.x, fase: i + 0.5 });
  }
  [-1, 1].forEach((s) => {
    const piv = new THREE.Group(); piv.rotation.set(-0.45, 0, s * 0.08, 'ZXY'); cola.add(piv);
    m(plumaTinte(1.55, 0.12, -1.25, 5, true, p.cola, colaPunta, 0.2), mats.tinte, piv);
    hoces.push({ piv, base: piv.rotation.x, fase: s * 3 });
  });

  // ── Patas gruesas en tres tramos: muslo emplumado, caña con espolón largo y pie de cuatro dedos con garras
  const gDedo = new THREE.CylinderGeometry(0.028, 0.046, 0.23, 4); gDedo.rotateX(Math.PI / 2); gDedo.translate(0, 0.016, 0.115);
  const gUna = new THREE.ConeGeometry(0.032, 0.13, 4); gUna.rotateX(Math.PI / 2 + 0.38); gUna.translate(0, 0.012, 0.27);
  const gCalzon = geoPluma(0.17, 0.085, 0.04, 2, true);
  const patas = [-1, 1].map((s) => {
    const pata = new THREE.Group(); pata.position.set(s * 0.19, 0.04, 0.02); inclinar.add(pata);
    const base = new THREE.Group(); base.rotation.x = -0.55; pata.add(base);
    const muslo = m(new THREE.SphereGeometry(1, 6, 4), mats.ala2, base); muslo.scale.set(0.155, 0.24, 0.175); muslo.position.y = -0.09;
    // Calzones: plumas en punta que cuelgan del muslo.
    [-0.9, 0, 0.9, Math.PI].forEach((a, i) => {
      const giro = new THREE.Group(); giro.rotation.y = a; giro.position.y = -0.06; base.add(giro);
      const pl = m(gCalzon, i % 2 ? mats.ala3 : mats.ala, giro); pl.position.z = 0.1; pl.rotation.x = Math.PI - 0.22;
    });
    const rodilla = new THREE.Group(); rodilla.position.y = -0.27; rodilla.rotation.x = 1.0; base.add(rodilla);
    m(new THREE.CylinderGeometry(0.058, 0.044, 0.34, 5), mats.pata, rodilla).position.y = -0.165;
    m(new THREE.IcosahedronGeometry(0.064, 0), mats.pata, rodilla);
    const espolon = m(new THREE.ConeGeometry(0.036, 0.21, 4), mats.una, rodilla); espolon.rotation.x = -Math.PI / 2 - 0.35; espolon.position.set(0, -0.2, -0.11);
    const tobillo = new THREE.Group(); tobillo.position.y = -0.33; tobillo.rotation.x = -0.45; rodilla.add(tobillo);
    m(new THREE.IcosahedronGeometry(0.052, 0), mats.pata, tobillo).position.y = 0.01;
    [-0.5, 0, 0.5, Math.PI].forEach((a) => {
      const dedo = new THREE.Group(); dedo.rotation.y = a; if (a === Math.PI) dedo.scale.setScalar(0.65); tobillo.add(dedo);
      m(gDedo, mats.pata, dedo); m(gUna, mats.una, dedo);
    });
    pata.userData = { rodilla, tobillo };
    return pata;
  });

  // Marcador flotante con el color del equipo, para distinguirlos desde lejos.
  const marca = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), new THREE.MeshBasicMaterial({ color: p.equipo }));
  marca.position.y = 2.25; raiz.add(marca);

  // Escudo: burbuja facetada que aparece al bloquear y se encoge con la estamina.
  const geoEscudo = new THREE.IcosahedronGeometry(1.2, 1);
  const escudo = new THREE.Mesh(geoEscudo, new THREE.MeshBasicMaterial({
    color: new THREE.Color(p.brillo).multiplyScalar(1.5), transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
  escudo.add(new THREE.LineSegments(new THREE.EdgesGeometry(geoEscudo), new THREE.LineBasicMaterial({ color: new THREE.Color(p.brillo).multiplyScalar(4), transparent: true, opacity: 0.9 })));
  escudo.position.y = 0.85; escudo.visible = false; raiz.add(escudo);

  // Piezas secundarias: se mueven solas a partir de la pose principal.
  function animar(pose, paso, fase, velocidad) {
    // La postura adelantada se disuelve al picar, para que el picotazo llegue igual de lejos que antes y no al suelo.
    const guardia = 1 - Math.max(0, Math.min(1, (pose.cuello - 0.2) / 0.7));
    nuca.rotation.x = CUELLO_ADELANTE * guardia;
    cabeza.rotation.x = CABEZA_NIVEL * guardia - pose.cuello * 0.4 + Math.sin(fase * 2.4) * 0.03;
    patas.forEach((pata) => {
      const giro = pata.rotation.x, { rodilla, tobillo } = pata.userData;
      rodilla.rotation.x = 1.0 + Math.max(-0.75, Math.min(0.7, giro * 0.55));   // se estira al patear, se recoge atrás
      tobillo.rotation.x = -0.45 - Math.max(-0.5, Math.min(0.5, giro * 0.35));
    });
    alas.forEach((ala) => {
      const abierta = Math.min(1.3, Math.abs(ala.rotation.z) + Math.abs(ala.rotation.x) * 0.5);
      ala.userData.plumas.forEach((f) => { f.piv.rotation.x = f.cerrada + f.abre * abierta; });
    });
    hoces.forEach((h) => { h.piv.rotation.x = h.base + Math.sin(fase * 3.2 + h.fase * 0.5) * (0.035 + velocidad * 0.012) - pose.inc * 0.1; });
  }

  return {
    raiz, inclinar, cuello, cola, alas, patas, marca, ojosBrillo, escudo, animar, escudoGolpe: 0, giro: 0,
    mats: Object.values(mats),
    pose: { inc: 0, lado: 0, cuello: 0.15, patas: 0, alas: 0.1, escudo: 0, agachar: 0 }, yaw: 0, fase: Math.random() * 6, destello: 0,
  };
}
