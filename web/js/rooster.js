// Fighting rooster model in faceted low poly: a few large faces, flat shading and
// a different shade per face. Puffed chest, thick neck with a bristling hackle, large
// serrated comb, heavy brow, hooked beak, wings on guard, tail of blades and
// thick legs with a spur. Returns the pivots used by the animation in scene.js and
// an `animate` function for the secondary parts.
import * as THREE from 'three';

const flat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.78, flatShading: true, vertexColors: true, ...extra });
const featherMat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.7, flatShading: true, vertexColors: true, side: THREE.DoubleSide, ...extra });
const shade = (hex, light, sat = 0) => {
  const c = new THREE.Color(hex), h = {};
  c.getHSL(h);
  return c.setHSL(h.h, Math.max(0, Math.min(1, h.s + sat)), Math.max(0, Math.min(1, h.l + light)));
};

// Fighting stance: the neck moves forward and the head levels out to look at the rival.
const NECK_FORWARD = 0.32, HEAD_LEVEL = -0.26;

// Splits the faces and gives each its own shade (multiplies the material colour).
const faceted = new WeakMap();
function facet(geo, strength = 0.16) {
  if (geo.attributes.color) return geo;
  if (faceted.has(geo)) return faceted.get(geo);
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  const n = g.attributes.position.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 3) { const k = 1 + (Math.random() * 2 - 1) * strength; col.fill(k, i * 3, i * 3 + 9); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  faceted.set(geo, g);
  return g;
}

// A feather: blade with a raised central rib, growing along +Y and curving towards +Z.
// `sharp` turns it into a blade: wide near the base with a straight point.
function featherGeo(len, width, curve = 0, rows = 3, sharp = false) {
  const pos = [], idx = [];
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    const w = sharp
      ? width * (t < 0.3 ? 0.55 + 1.5 * t : (1 - t) / 0.7)
      : width * (0.45 + 0.55 * Math.sin(Math.PI * Math.pow(t, 0.6))) * (1 - Math.pow(t, 4));
    const y = t * len, z = curve * t * t;
    pos.push(-w, y, z, 0, y, z + width * 0.4 * (1 - t), w, y, z);
  }
  for (let j = 0; j < rows; j++) {
    const a = j * 3, b = a + 3;
    idx.push(a, a + 1, b, a + 1, b + 1, b, a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

// Feather tinted per face: from the base colour to the tip colour, like the flames in the portraits.
function tintedFeather(len, width, curve, rows, sharp, cBase, cTip, start = 0.25) {
  const g = featherGeo(len, width, curve, rows, sharp).toNonIndexed(), q = g.attributes.position, col = [];
  const a = new THREE.Color(cBase), b = new THREE.Color(cTip), c = new THREE.Color();
  for (let i = 0; i < q.count; i += 3) {
    const t = (q.getY(i) + q.getY(i + 1) + q.getY(i + 2)) / 3 / len;
    c.copy(a).lerp(b, Math.max(0, Math.min(1, (t - start) / (1 - start)))).multiplyScalar(0.88 + Math.random() * 0.24);
    for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
  return g;
}

// Body: low-face sphere deformed into a wedge (wide, tall chest jutting out like a keel;
// narrow, raised rump), with one colour per face.
function bodyGeo(cBody, cChest) {
  const base = new THREE.SphereGeometry(1, 10, 6), p = base.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const front = Math.max(0, z), back = Math.max(0, -z);
    x *= 0.45 * (1 + 0.3 * front - 0.45 * back * back);
    y = y * 0.45 * (1 + 0.22 * front - 0.28 * back) + 0.07 * front + 0.2 * back * back;
    z = z * 0.64 + 0.07 * front * (1 - Math.abs(y) * 1.2);
    p.setXYZ(i, x, y, z);
  }
  const g = base.toNonIndexed(), q = g.attributes.position, col = [];
  const a = new THREE.Color(cBody), b = new THREE.Color(cChest), dark = shade(cBody, -0.16), c = new THREE.Color();
  for (let i = 0; i < q.count; i += 3) {
    const y = (q.getY(i) + q.getY(i + 1) + q.getY(i + 2)) / 3, z = (q.getZ(i) + q.getZ(i + 1) + q.getZ(i + 2)) / 3 / 0.64;
    c.copy(a).lerp(b, Math.min(1, Math.max(0, z) * 0.9 + Math.max(0, -y) * 1.4)).lerp(dark, Math.max(0, -z) * 0.6).multiplyScalar(0.84 + Math.random() * 0.32);
    for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
  return g;
}

// Feather comb: long sharp tufts swept back, tinted from base to tip.
function combGeo(cBase, cTip) {
  const s = new THREE.Shape();
  s.moveTo(0.22, 0);
  [[0.21, 0.1], [0.12, 0.15], [0.03, 0.37], [0.0, 0.2], [-0.17, 0.44], [-0.14, 0.21], [-0.38, 0.38], [-0.27, 0.15],
    [-0.52, 0.22], [-0.31, 0.05], [-0.47, -0.03], [-0.24, -0.08], [-0.1, -0.03]]
    .forEach(([x, y]) => s.lineTo(x, y));
  s.lineTo(0.22, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.07, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 1 });
  g.translate(0, 0, -0.035); g.rotateY(-Math.PI / 2);
  const q = g.attributes.position, col = [], a = new THREE.Color(cBase), b = new THREE.Color(cTip), c = new THREE.Color();
  for (let i = 0; i < q.count; i++) {
    const t = Math.max(0, Math.min(1, (q.getY(i) - 0.1) / 0.3 + Math.max(0, -q.getZ(i) - 0.25) * 2.2));
    c.copy(a).lerp(b, t); col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

function beakGeo(radius, len, hook) {
  const g = new THREE.ConeGeometry(radius, len, 5, 3);
  g.rotateX(Math.PI / 2); g.translate(0, 0, len / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const z = p.getZ(i) / len; p.setY(i, p.getY(i) * (1 - 0.25 * z) - hook * z * z * z); }
  g.computeVertexNormals();
  return g;
}

export function createRooster(p, glow) {
  const root = new THREE.Group();
  const tilt = new THREE.Group(); tilt.position.y = 0.5; root.add(tilt);
  const mats = {
    body: flat(0xffffff),
    head: flat(p.body),
    collar: featherMat(p.neck), collar2: featherMat(shade(p.neck, 0.1)), collar3: featherMat(shade(p.neck, -0.1)),
    bib: featherMat(shade(p.chest, -0.06)), bib2: featherMat(shade(p.chest, 0.06)),
    wing: featherMat(shade(p.body, 0.05)), wing2: featherMat(shade(p.body, -0.1)), wing3: featherMat(shade(p.body, -0.2)), wingTip: featherMat(p.tail2),
    tail: featherMat(p.tail, { metalness: 0.12, roughness: 0.55 }), tail2: featherMat(p.tail2, { metalness: 0.12, roughness: 0.55 }),
    tailLight: featherMat(shade(p.tail, 0.16, 0.1), { metalness: 0.12, roughness: 0.55 }),
    red: flat(p.wattle ?? 0xd0302a, { roughness: 0.55 }), darkRed: flat(p.face ?? 0xa32220, { roughness: 0.6 }),
    tint: featherMat(0xffffff), flatTint: flat(0xffffff, { roughness: 0.6 }), ear: flat(p.face ?? 0xf7f1e4, { roughness: 0.5 }),
    beak: flat(0xf2b430, { roughness: 0.45 }), lowerBeak: flat(0xd9982a, { roughness: 0.5 }),
    leg: flat(0xe9a92c, { roughness: 0.6 }), claw: flat(0x3a2a1c, { roughness: 0.4 }),
    iris: flat(0xffc21e, { roughness: 0.25 }), black: flat(0x120c08, { roughness: 0.2 }), white: flat(0xf7f1e4, { roughness: 0.5 }),
    brow: flat(new THREE.Color(p.body).multiplyScalar(0.58)),
  };
  const tip = p.tip ?? p.neck, tailTip = p.tailTip ?? p.tail2;
  const bib = p.bib ?? p.chest, bibTip = p.bibTip ?? bib;
  const m = (geo, material, parent) => { const o = new THREE.Mesh(facet(geo), material); o.castShadow = true; parent.add(o); return o; };

  // ── Body and back
  m(bodyGeo(p.body, p.chest), mats.body, tilt).position.set(0, 0.26, 0);
  // Back feathers falling over the flanks (saddle), pointed.
  const gSaddle = [tintedFeather(0.4, 0.1, 0.06, 3, true, p.neck, tip, 0.35), tintedFeather(0.4, 0.1, 0.06, 3, true, shade(p.neck, -0.1), tip, 0.5)];
  for (let i = 0; i < 12; i++) {
    const side = i % 2 ? 1 : -1, k = Math.floor(i / 2);
    const piv = new THREE.Group(); piv.position.set(side * 0.1, 0.58 - k * 0.012, -0.12 - k * 0.07);
    piv.rotation.set(0.5 + k * 0.05, 0, -side * (2.2 + k * 0.03), 'YZX'); tilt.add(piv);
    m(gSaddle[k % 2], mats.tint, piv);
  }

  // ── Thick neck thrust forward, with a bristling hackle in four crowns of spikes
  const neck = new THREE.Group(); neck.position.set(0, 0.46, 0.4); tilt.add(neck);
  const nape = new THREE.Group(); nape.rotation.x = NECK_FORWARD; neck.add(nape);
  m(new THREE.CylinderGeometry(0.135, 0.25, 0.5, 7, 1), mats.collar, nape).position.y = 0.19;
  const crown = (n, y, radius, len, width, droop, tints, offset, front) => {
    const geos = tints.map(([a, b, d]) => tintedFeather(len, width, -0.07, 3, true, a, b, d));
    const gFront = front && tintedFeather(len, width, -0.07, 3, true, front[0], front[1], front[2]);   // negative curve: the tips lift outwards
    for (let i = 0; i < n; i++) {
      const spin = new THREE.Group(); const ang = (i / n) * Math.PI * 2 + offset; spin.rotation.y = ang; nape.add(spin);
      const pl = m(gFront && Math.cos(ang) > 0.25 ? gFront : geos[i % geos.length], mats.tint, spin);
      pl.position.set(0, y, radius); pl.rotation.x = Math.PI - droop - (i % 2) * 0.1;
    }
  };
  const darker = shade(p.neck, -0.1), lighter = shade(p.neck, 0.06);
  crown(7, 0.43, 0.115, 0.27, 0.105, 0.3, [[lighter, tip, 0.6], [p.neck, tip, 0.75]], 0);
  crown(8, 0.3, 0.16, 0.32, 0.12, 0.44, [[p.neck, tip, 0.45], [darker, tip, 0.6]], 0.22, [bib, bibTip, 0.5]);
  crown(9, 0.16, 0.21, 0.36, 0.135, 0.56, [[darker, tip, 0.35], [p.neck, tip, 0.25]], 0.1, [bib, bibTip, 0.4]);
  crown(10, 0.03, 0.25, 0.38, 0.15, 0.66, [[p.neck, tip, 0.2], [darker, tip, 0.3]], 0.3, [bib, bibTip, 0.3]);

  // ── Head: serrated comb, heavy brow, small eyes, hooked beak, wattles and earlobes
  const head = new THREE.Group(); head.position.set(0, 0.45, 0.02); head.scale.setScalar(1.22); head.rotation.x = HEAD_LEVEL; nape.add(head);
  const skull = m(new THREE.IcosahedronGeometry(0.17, 1), mats.head, head); skull.scale.set(0.95, 0.94, 1.16); skull.position.set(0, 0.1, 0.05);
  const cComb = p.comb ?? 0xd0302a, cCombTip = p.combTip ?? cComb;
  const comb = m(combGeo(cComb, cCombTip), mats.flatTint, head); comb.position.set(0, 0.19, 0.1); comb.rotation.x = -0.42;
  // Tufts at the sides of the comb, spread and swept back.
  [-1, 1].forEach((s) => [0, 1, 2].forEach((k) => {
    const piv = new THREE.Group(); piv.position.set(s * 0.07, 0.2 - k * 0.03, 0.06 - k * 0.07);
    piv.rotation.set(-0.95 - k * 0.3, 0, -s * (0.35 + k * 0.12)); head.add(piv);
    m(tintedFeather(0.36 - k * 0.03, 0.075, -0.05, 3, true, k % 2 ? shade(cComb, -0.08) : cComb, cCombTip, 0.4), mats.tint, piv);
  }));
  m(beakGeo(0.1, 0.36, 0.13), mats.beak, head).position.set(0, 0.105, 0.18);
  m(beakGeo(0.062, 0.22, -0.02), mats.lowerBeak, head).position.set(0, 0.04, 0.18);
  // Brow bone: wedge sloping down to the beak and joining the two brows.
  const forehead = m(new THREE.BoxGeometry(0.17, 0.05, 0.15), mats.head, head); forehead.position.set(0, 0.2, 0.16); forehead.rotation.x = 0.62;
  const eyeGlows = [-1, 1].map((s) => {
    const wattle = m(new THREE.OctahedronGeometry(0.06, 0), mats.red, head); wattle.scale.set(0.6, 2.2, 0.95); wattle.position.set(s * 0.045, -0.1, 0.17);
    const face = m(new THREE.SphereGeometry(0.075, 6, 4), mats.darkRed, head); face.scale.set(0.35, 1, 1.15); face.position.set(s * 0.14, 0.09, 0.13);
    const ear = m(new THREE.SphereGeometry(0.04, 6, 4), mats.ear, head); ear.scale.set(0.4, 1.2, 0.9); ear.position.set(s * 0.155, 0.02, 0.01);
    m(new THREE.SphereGeometry(0.036, 6, 4), mats.iris, head).position.set(s * 0.145, 0.125, 0.15);
    m(new THREE.SphereGeometry(0.019, 6, 4), mats.black, head).position.set(s * 0.17, 0.125, 0.162);
    // Brow: thick wedge covering half the pupil, sloping down to the beak and closing towards the centre.
    const brow = m(new THREE.BoxGeometry(0.05, 0.042, 0.18), mats.brow, head); brow.position.set(s * 0.138, 0.166, 0.155); brow.rotation.set(0.6, -s * 0.22, -s * 0.3);
    // Eye that lights up in trance.
    const light = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 4), glow(p.glow, 7)); light.position.set(s * 0.165, 0.125, 0.16); light.visible = false; head.add(light);
    return light;
  });

  // ── Wings on guard: bulging shoulder + coverts + secondaries + primaries, each feather with its own pivot
  const wings = [-1, 1].map((s) => {
    const wing = new THREE.Group(); wing.position.set(s * 0.4, 0.45, 0.16); tilt.add(wing);
    // The guard holds the wing away from the body without touching the pivot that scene.js moves.
    const guard = new THREE.Group(); guard.rotation.set(0, -s * 0.2, s * 0.24); wing.add(guard);
    const shoulder = m(new THREE.IcosahedronGeometry(1, 0), mats.head, guard); shoulder.scale.set(0.09, 0.15, 0.22); shoulder.position.set(s * 0.035, -0.05, -0.03);
    const fan = new THREE.Group(); fan.position.set(s * 0.085, 0.0, 0.02); fan.rotation.x = -Math.PI / 2 - 0.42; fan.scale.setScalar(1.22); guard.add(fan);
    const feathers = [];
    const row = (n, len, width, start, end, spread, material, y0) => {
      for (let i = 0; i < n; i++) {
        const t = n > 1 ? i / (n - 1) : 0;
        const piv = new THREE.Group(); piv.position.set(s * (0.012 + y0 * 0.03), y0, 0); fan.add(piv);
        const pl = m(tintedFeather(len * (1 - 0.18 * t), width, 0.03, 3, true, material[i % material.length], material.tip ?? material[i % material.length], 0.5), mats.tint, piv);
        pl.rotation.y = s * Math.PI / 2;
        const closed = start + (end - start) * t;
        piv.rotation.x = closed; feathers.push({ piv, closed, opens: spread * (0.25 + t) });
      }
    };
    const withTip = (list, pt) => Object.assign(list, { tip: pt });
    row(5, 0.66, 0.15, -0.34, 0.3, 0.9, withTip([shade(p.body, -0.2), shade(p.body, -0.12)], tip), 0.02);    // primaries, with a lit tip
    row(5, 0.5, 0.16, -0.4, 0.34, 0.8, withTip([shade(p.body, -0.1), shade(p.body, -0.18)], shade(tip, -0.12)), 0.0);   // secondaries
    row(5, 0.3, 0.15, -0.46, 0.4, 0.6, [shade(p.body, 0.05), shade(p.neck, -0.06)], -0.01);                // coverts, lighter
    wing.userData.feathers = feathers;
    return wing;
  });

  // ── Tail: long blades fanned up and back, a low layer of coverts and two sickles
  const tail = new THREE.Group(); tail.position.set(0, 0.46, -0.5); tail.scale.setScalar(1.28); tilt.add(tail);
  const rump = m(new THREE.IcosahedronGeometry(1, 0), mats.tail2, tail); rump.scale.set(0.15, 0.13, 0.17); rump.position.set(0, 0.02, 0.04);
  const sickles = [];
  for (let i = -4; i <= 4; i++) {
    const a = Math.abs(i);
    const piv = new THREE.Group(); piv.rotation.set(-0.58 - a * 0.1, 0, i * 0.2, 'ZXY'); tail.add(piv);
    m(tintedFeather(1.18 - a * 0.07 - (a % 2) * 0.12, 0.15, -0.38, 4, true, [p.tail, p.tail2, shade(p.tail, 0.08)][a % 3], tailTip, 0.3), mats.tint, piv);
    sickles.push({ piv, base: piv.rotation.x, phase: i });
  }
  for (let i = -3; i <= 3; i++) {
    const a = Math.abs(i);
    const piv = new THREE.Group(); piv.position.set(0, -0.02, -0.02); piv.rotation.set(-1.0 - a * 0.07, 0, i * 0.27, 'ZXY'); tail.add(piv);
    m(tintedFeather(0.74 - a * 0.05, 0.13, -0.16, 3, true, [p.tail2, p.tail][a % 2], tailTip, 0.45), mats.tint, piv);
    sickles.push({ piv, base: piv.rotation.x, phase: i + 0.5 });
  }
  [-1, 1].forEach((s) => {
    const piv = new THREE.Group(); piv.rotation.set(-0.45, 0, s * 0.08, 'ZXY'); tail.add(piv);
    m(tintedFeather(1.55, 0.12, -1.25, 5, true, p.tail, tailTip, 0.2), mats.tint, piv);
    sickles.push({ piv, base: piv.rotation.x, phase: s * 3 });
  });

  // ── Thick legs in three segments: feathered thigh, shank with a long spur and four-toed foot with claws
  const gToe = new THREE.CylinderGeometry(0.028, 0.046, 0.23, 4); gToe.rotateX(Math.PI / 2); gToe.translate(0, 0.016, 0.115);
  const gClaw = new THREE.ConeGeometry(0.032, 0.13, 4); gClaw.rotateX(Math.PI / 2 + 0.38); gClaw.translate(0, 0.012, 0.27);
  const gBreech = featherGeo(0.17, 0.085, 0.04, 2, true);
  const legs = [-1, 1].map((s) => {
    const leg = new THREE.Group(); leg.position.set(s * 0.19, 0.04, 0.02); tilt.add(leg);
    const base = new THREE.Group(); base.rotation.x = -0.55; leg.add(base);
    const thigh = m(new THREE.SphereGeometry(1, 6, 4), mats.wing2, base); thigh.scale.set(0.155, 0.24, 0.175); thigh.position.y = -0.09;
    // Breeches: pointed feathers hanging from the thigh.
    [-0.9, 0, 0.9, Math.PI].forEach((a, i) => {
      const spin = new THREE.Group(); spin.rotation.y = a; spin.position.y = -0.06; base.add(spin);
      const pl = m(gBreech, i % 2 ? mats.wing3 : mats.wing, spin); pl.position.z = 0.1; pl.rotation.x = Math.PI - 0.22;
    });
    const knee = new THREE.Group(); knee.position.y = -0.27; knee.rotation.x = 1.0; base.add(knee);
    m(new THREE.CylinderGeometry(0.058, 0.044, 0.34, 5), mats.leg, knee).position.y = -0.165;
    m(new THREE.IcosahedronGeometry(0.064, 0), mats.leg, knee);
    const spur = m(new THREE.ConeGeometry(0.036, 0.21, 4), mats.claw, knee); spur.rotation.x = -Math.PI / 2 - 0.35; spur.position.set(0, -0.2, -0.11);
    const ankle = new THREE.Group(); ankle.position.y = -0.33; ankle.rotation.x = -0.45; knee.add(ankle);
    m(new THREE.IcosahedronGeometry(0.052, 0), mats.leg, ankle).position.y = 0.01;
    [-0.5, 0, 0.5, Math.PI].forEach((a) => {
      const toe = new THREE.Group(); toe.rotation.y = a; if (a === Math.PI) toe.scale.setScalar(0.65); ankle.add(toe);
      m(gToe, mats.leg, toe); m(gClaw, mats.claw, toe);
    });
    leg.userData = { knee, ankle };
    return leg;
  });

  // Floating marker in the team colour, to tell them apart from afar.
  const marker = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), new THREE.MeshBasicMaterial({ color: p.team }));
  marker.position.y = 2.25; root.add(marker);

  // Shield: faceted bubble that appears when blocking and shrinks with stamina.
  const geoShield = new THREE.IcosahedronGeometry(1.2, 1);
  const shield = new THREE.Mesh(geoShield, new THREE.MeshBasicMaterial({
    color: new THREE.Color(p.glow).multiplyScalar(1.5), transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
  shield.add(new THREE.LineSegments(new THREE.EdgesGeometry(geoShield), new THREE.LineBasicMaterial({ color: new THREE.Color(p.glow).multiplyScalar(4), transparent: true, opacity: 0.9 })));
  shield.position.y = 0.85; shield.visible = false; root.add(shield);

  // Secondary parts: they move on their own from the main pose.
  function animate(pose, step, phase, speed) {
    // The forward stance dissolves when pecking, so the peck reaches as far as before and not the ground.
    const guard = 1 - Math.max(0, Math.min(1, (pose.neck - 0.2) / 0.7));
    nape.rotation.x = NECK_FORWARD * guard;
    head.rotation.x = HEAD_LEVEL * guard - pose.neck * 0.4 + Math.sin(phase * 2.4) * 0.03;
    legs.forEach((leg) => {
      const spin = leg.rotation.x, { knee, ankle } = leg.userData;
      knee.rotation.x = 1.0 + Math.max(-0.75, Math.min(0.7, spin * 0.55));   // stretches when kicking, tucks in behind
      ankle.rotation.x = -0.45 - Math.max(-0.5, Math.min(0.5, spin * 0.35));
    });
    wings.forEach((wing) => {
      const openness = Math.min(1.3, Math.abs(wing.rotation.z) + Math.abs(wing.rotation.x) * 0.5);
      wing.userData.feathers.forEach((f) => { f.piv.rotation.x = f.closed + f.opens * openness; });
    });
    sickles.forEach((h) => { h.piv.rotation.x = h.base + Math.sin(phase * 3.2 + h.phase * 0.5) * (0.035 + speed * 0.012) - pose.lean * 0.1; });
  }

  return {
    root, tilt, neck, tail, wings, legs, marker, eyeGlows, shield, animate, shieldHit: 0, spin: 0,
    mats: Object.values(mats),
    pose: { lean: 0, roll: 0, neck: 0.15, legs: 0, wings: 0.1, shield: 0, crouch: 0 }, yaw: 0, phase: Math.random() * 6, flash: 0,
  };
}
