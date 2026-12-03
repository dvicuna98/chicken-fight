// The cockpit: dirt ring with a lime circle, brick wall with a wooden
// fence, plank stands with a crowd, thatched shelters, palm trees, bunting,
// sign and daytime sky. All in faceted low poly. Returns `update` to
// animate whatever moves (crowd, palm trees, banners).
import * as THREE from 'three';
import { CFG } from './sim.js';

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[(Math.random() * list.length) | 0];

function canvasTexture(width, height, paint, repeat = true) {
  const c = Object.assign(document.createElement('canvas'), { width: width, height: height });
  paint(c.getContext('2d'), width, height);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

// A different shade per face: that is what gives the faceted look.
function tint(geo, strength = 0.14) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 3) col.fill(1 + (Math.random() * 2 - 1) * strength, i * 3, i * 3 + 9);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  return g;
}

const texDirt = () => canvasTexture(512, 512, (g, T) => {
  g.fillStyle = '#b0714a'; g.fillRect(0, 0, T, T);
  for (let i = 0; i < 70; i++) {                       // polygonal patches, like facets of dirt
    const x = Math.random() * T, y = Math.random() * T, r = rand(30, 90);
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '120,70,40' : '215,150,100'},${rand(0.06, 0.16)})`;
    g.beginPath();
    for (let k = 0; k < 6; k++) { const a = k / 6 * 6.28 + rand(-0.3, 0.3), d = r * rand(0.6, 1); g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d); }
    g.fill();
  }
  for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(${Math.random() < 0.55 ? '80,44,24' : '240,190,140'},${Math.random() * 0.2})`; g.fillRect(Math.random() * T, Math.random() * T, rand(1, 3), rand(1, 3)); }
});
const texBrick = () => canvasTexture(256, 256, (g, T) => {
  g.fillStyle = '#d9c3a0'; g.fillRect(0, 0, T, T);
  const height = T / 4, width = T / 2;
  for (let f = 0; f < 4; f++) for (let c = -1; c < 3; c++) {
    g.fillStyle = `hsl(${rand(14, 24)}, ${rand(40, 55)}%, ${rand(42, 54)}%)`;
    g.fillRect(c * width + (f % 2 ? width / 2 : 0) + 3, f * height + 3, width - 6, height - 6);
  }
});

// Rooster emblem for the sign and the banners.
function emblem(g, cx, cy, s, color, mirror = 1) {
  g.save(); g.translate(cx, cy); g.scale(s * mirror, s); g.fillStyle = g.strokeStyle = color; g.lineCap = 'round';
  const poly = (pts) => { g.beginPath(); pts.forEach(([x, y]) => g.lineTo(x, y)); g.closePath(); g.fill(); };
  poly([[-0.3, 0.08], [0.02, -0.1], [0.27, -0.04], [0.32, 0.2], [0.1, 0.4], [-0.2, 0.36]]);
  poly([[0.12, -0.02], [0.27, -0.46], [0.44, -0.4], [0.38, -0.02]]);
  poly([[0.43, -0.39], [0.6, -0.32], [0.43, -0.27]]);
  poly([[0.25, -0.45], [0.27, -0.62], [0.34, -0.52], [0.4, -0.64], [0.45, -0.43]]);
  g.lineWidth = 0.1;
  [[-0.62, -0.5], [-0.78, -0.25], [-0.8, 0.05]].forEach(([x, y]) => { g.beginPath(); g.moveTo(-0.2, 0.18); g.quadraticCurveTo(-0.45, y - 0.3, x, y); g.stroke(); });
  g.lineWidth = 0.05;
  [-0.05, 0.12].forEach((x) => { g.beginPath(); g.moveTo(x, 0.36); g.lineTo(x + 0.03, 0.62); g.lineTo(x + 0.16, 0.66); g.stroke(); });
  g.restore();
}
const texSign = () => canvasTexture(1024, 512, (g, W, H) => {
  for (let i = 0; i < 6; i++) { g.fillStyle = `hsl(22, ${rand(38, 48)}%, ${rand(22, 28)}%)`; g.fillRect(0, i * H / 6, W, H / 6 - 3); }
  g.strokeStyle = '#c98f4a'; g.lineWidth = 16; g.strokeRect(14, 14, W - 28, H - 28);
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#f2c14e'; g.strokeStyle = '#2a160b'; g.lineJoin = 'round';
  const text = (t, y, px) => { g.font = `${px}px Impact, sans-serif`; g.lineWidth = px * 0.12; g.strokeText(t, W / 2, y); g.fillText(t, W / 2, y); };
  text('COLISEO', 118, 150); text('DE GALLOS', 252, 118); g.fillStyle = '#f6ead2'; text('TORNEO DE AGENTES', 350, 50);
  emblem(g, W / 2 - 78, 432, 62, '#f2c14e', 1); emblem(g, W / 2 + 78, 432, 62, '#f2c14e', -1);
  g.fillStyle = '#e0a93c';                              // laurels
  for (const side of [-1, 1]) for (let i = 0; i < 9; i++) {
    const a = 0.5 + i * 0.26, x = W / 2 + side * (330 + Math.cos(a) * 110), y = 300 - Math.sin(a) * 190 + 100;
    g.save(); g.translate(x, y); g.rotate(side * (a - 0.4)); g.beginPath(); g.ellipse(0, 0, 30, 11, 0, 0, 6.28); g.fill(); g.restore();
  }
}, false);
const texBanner = (background) => canvasTexture(256, 512, (g, W, H) => {
  g.fillStyle = background; g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(0, 0, W, 26); g.fillRect(0, 0, 14, H); g.fillRect(W - 14, 0, 14, H);
  emblem(g, W / 2 - 6, 230, 150, '#f6c64a');
}, false);

export function buildColiseum(scene) {
  const R = CFG.R;
  const mFlat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.92, flatShading: true, ...extra });
  const mFacet = (color, extra = {}) => mFlat(color, { vertexColors: true, ...extra });
  const mInst = () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, flatShading: true });
  const add = (o, shadow = false) => { o.receiveShadow = true; o.castShadow = shadow; scene.add(o); return o; };
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e3 = new THREE.Euler(), v = new THREE.Vector3(), scl = new THREE.Vector3(1, 1, 1), c = new THREE.Color();
  const instances = (geo, n, shadow = true) => { const o = new THREE.InstancedMesh(geo, mInst(), n); o.frustumCulled = false; add(o, shadow); return o; };
  const place = (mesh, i, x, y, z, ry = 0, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0) => {
    m4.compose(v.set(x, y, z), q.setFromEuler(e3.set(rx, ry, rz, 'YXZ')), scl.set(sx, sy, sz)); mesh.setMatrixAt(i, m4);
  };
  const wood = () => c.setHSL(rand(0.06, 0.09), rand(0.35, 0.5), rand(0.3, 0.44));

  // ── Daylight: blue sky, high warm sun, cool fill
  scene.background = new THREE.Color(0xbfe3f5);
  if (scene.fog) { scene.fog.color.set(0xcfe8f4); scene.fog.near = 60; scene.fog.far = 210; }
  scene.add(new THREE.HemisphereLight(0xe4f3ff, 0x9a7650, 1.25));
  const sun = new THREE.DirectionalLight(0xfff0d2, 2.7);
  sun.position.set(15, 26, 11); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, { left: -19, right: 19, top: 19, bottom: -19, near: 1, far: 70 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03; scene.add(sun);
  const fill = new THREE.DirectionalLight(0xa9d2ff, 0.5); fill.position.set(-14, 9, -12); scene.add(fill);

  // ── Ring: dirt, lime circle, clods and stones
  const dirt = texDirt(); dirt.repeat.set(5, 5);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(R + 0.4, 48), new THREE.MeshStandardMaterial({ map: dirt, bumpMap: dirt, bumpScale: 0.6, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; add(ground);
  const lime = new THREE.MeshStandardMaterial({ color: 0xf3e6d2, roughness: 1, transparent: true, opacity: 0.62 });
  const ring = (r0, r1) => { const o = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 40), lime); o.rotation.x = -Math.PI / 2; o.position.y = 0.012; add(o); };
  ring(R * 0.6, R * 0.63); ring(0.25, 0.4);
  const stones = instances(new THREE.DodecahedronGeometry(0.11, 0), 110);
  for (let i = 0; i < 110; i++) {
    const a = Math.random() * 6.28, r = i < 70 ? rand(R - 1.8, R - 0.1) : rand(1.5, R - 2), s = rand(0.4, 1.5);
    place(stones, i, Math.cos(a) * r, 0.03 * s, Math.sin(a) * r, Math.random() * 6, s, s * 0.55, s, Math.random());
    stones.setColorAt(i, c.setHSL(0.07, rand(0.25, 0.45), rand(0.3, 0.5)));
  }

  // ── Low brick wall and, on top, a fence of posts and planks
  const brick = texBrick(); brick.repeat.set(46, 2);
  const rWall = R + 0.3;
  add(new THREE.Mesh(new THREE.LatheGeometry([[rWall, 0], [rWall, 0.62], [rWall - 0.06, 0.62], [rWall - 0.06, 0.74], [rWall + 0.44, 0.74], [rWall + 0.44, 0]].map(([x, y]) => new THREE.Vector2(x, y)), 48),
    new THREE.MeshStandardMaterial({ map: brick, roughness: 0.95, flatShading: true, side: THREE.DoubleSide })), true);
  const nPosts = 52, rFence = rWall + 0.2, chord = 2 * rFence * Math.sin(Math.PI / nPosts);
  const posts = instances(new THREE.BoxGeometry(0.2, 1.0, 0.2), nPosts), planks = instances(new THREE.BoxGeometry(1, 0.16, 0.07), nPosts * 2);
  for (let i = 0; i < nPosts; i++) {
    const a = (i / nPosts) * Math.PI * 2, am = a + Math.PI / nPosts, rm = rFence * Math.cos(Math.PI / nPosts);
    place(posts, i, Math.cos(a) * rFence, 1.2 + rand(-0.04, 0.06), Math.sin(a) * rFence, -a + rand(-0.1, 0.1)); posts.setColorAt(i, wood());
    for (let k = 0; k < 2; k++) {
      place(planks, i * 2 + k, Math.cos(am) * rm, 1.02 + k * 0.42 + rand(-0.02, 0.02), Math.sin(am) * rm, -am + Math.PI / 2, chord * 1.04, 1, 1, 0, rand(-0.02, 0.02));
      planks.setColorAt(i * 2 + k, wood());
    }
  }

  // ── Plank stands in three tiers
  const rows = [{ r: R + 1.75, y: 0.5 }, { r: R + 2.95, y: 1.15 }, { r: R + 4.15, y: 1.8 }];
  const rOuter = R + 4.9;
  add(new THREE.Mesh(new THREE.LatheGeometry([[R + 0.74, 0], [R + 1.15, 0], [R + 1.15, 0.5], [R + 2.35, 0.5], [R + 2.35, 1.15], [R + 3.55, 1.15], [R + 3.55, 1.8], [rOuter, 1.8], [rOuter, 0]]
    .map(([x, y]) => new THREE.Vector2(x, y)), 48), mFlat(0x8d5d38, { side: THREE.DoubleSide })), true);
  const nBar = 40, railing = instances(new THREE.BoxGeometry(0.16, 1.1, 0.16), nBar), crossbar = instances(new THREE.BoxGeometry(1, 0.12, 0.08), nBar);
  for (let i = 0; i < nBar; i++) {
    const a = (i / nBar) * Math.PI * 2, am = a + Math.PI / nBar, rm = rOuter * Math.cos(Math.PI / nBar);
    place(railing, i, Math.cos(a) * rOuter, 2.35, Math.sin(a) * rOuter, -a); railing.setColorAt(i, wood());
    place(crossbar, i, Math.cos(am) * rm, 2.75, Math.sin(am) * rm, -am + Math.PI / 2, 2 * rOuter * Math.sin(Math.PI / nBar)); crossbar.setColorAt(i, wood());
  }

  // ── Surrounding terrain: trodden dirt, grass and bushes
  const trodden = new THREE.Mesh(new THREE.RingGeometry(R, R + 13, 40), mFlat(0xb98558)); trodden.rotation.x = -Math.PI / 2; trodden.position.y = -0.02; add(trodden);
  const grass = new THREE.Mesh(tint(new THREE.CircleGeometry(220, 40, 0, Math.PI * 2).rotateX(-Math.PI / 2), 0.08), mFacet(0x86b858)); grass.position.y = -0.06; add(grass);

  // ── Shelters: posts, hipped thatched roof and counter
  const gRoof = tint(new THREE.ConeGeometry(3.5, 1.9, 4, 2).rotateY(Math.PI / 4), 0.18), gSkirt = tint(new THREE.ConeGeometry(4.1, 1.0, 4, 1, true).rotateY(Math.PI / 4), 0.18);
  const mThatch = mFacet(0xdcb866, { side: THREE.DoubleSide }), mThatchDark = mFacet(0xb98f48, { side: THREE.DoubleSide });
  const nShelters = 9, pillars = instances(new THREE.BoxGeometry(0.22, 3.7, 0.22), nShelters * 4), counters = instances(new THREE.BoxGeometry(3.4, 0.9, 0.7), nShelters);
  for (let i = 0; i < nShelters; i++) {
    const a = (i / nShelters) * Math.PI * 2 + 0.52, r = R + 8.6, x = Math.cos(a) * r, z = Math.sin(a) * r, height = rand(3.5, 4.1);
    const group = new THREE.Group(); group.position.set(x, 0, z); group.rotation.y = -a + Math.PI / 2; scene.add(group);
    const roof = new THREE.Mesh(gRoof, mThatch); roof.position.y = height + 1.25; roof.scale.set(1, 1, 0.82); roof.castShadow = true; group.add(roof);
    const skirt = new THREE.Mesh(gSkirt, mThatchDark); skirt.position.y = height + 0.2; skirt.scale.set(1, 1, 0.82); skirt.castShadow = true; group.add(skirt);
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([dx, dz], k) => {
      v.set(dx * 2.3, 0, dz * 1.8).applyEuler(group.rotation);
      place(pillars, i * 4 + k, x + v.x, height / 2, z + v.z, group.rotation.y, 1, height / 3.7, 1); pillars.setColorAt(i * 4 + k, wood());
    });
    v.set(0, 0, 1.2).applyEuler(group.rotation);
    place(counters, i, x + v.x, 0.45, z + v.z, group.rotation.y); counters.setColorAt(i, wood());
  }

  // ── Palm trees: curved trunk in segments and a crown of drooping leaves
  const gLeaf = (() => {
    const pos = [], idx = [], n = 5;
    for (let j = 0; j <= n; j++) {
      const t = j / n, w = 0.5 * Math.sin(Math.PI * Math.pow(t, 0.6)) + 0.04, z = t * 3.4, y = Math.sin(t * 1.5) * 0.9 - t * t * 2.1;
      pos.push(-w, y - 0.18, z, 0, y, z, w, y - 0.18, z);
    }
    for (let j = 0; j < n; j++) { const a = j * 3, b = a + 3; idx.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    return tint(g, 0.2);
  })();
  const mLeaf = mFacet(0x4fa046, { side: THREE.DoubleSide }), mLeaf2 = mFacet(0x6fbd4c, { side: THREE.DoubleSide });
  const gSegment = tint(new THREE.CylinderGeometry(0.2, 0.27, 1.25, 6), 0.15), mTrunk = mFacet(0x8a6844);
  const crowns = [];
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2 + rand(-0.12, 0.12), r = rand(R + 12.5, R + 22), segments = 5 + ((Math.random() * 3) | 0), curve = rand(-0.09, 0.09);
    const palm = new THREE.Group(); palm.position.set(Math.cos(a) * r, 0, Math.sin(a) * r); palm.rotation.y = Math.random() * 6.28; scene.add(palm);
    let node = palm;
    for (let k = 0; k < segments; k++) {
      const t = new THREE.Group(); t.position.y = k ? 1.2 : 0; t.rotation.z = curve; node.add(t);
      const trunk = new THREE.Mesh(gSegment, mTrunk); trunk.position.y = 0.6; trunk.scale.setScalar(1 - k * 0.07); trunk.castShadow = true; t.add(trunk); node = t;
    }
    const crown = new THREE.Group(); crown.position.y = 1.25; node.add(crown);
    for (let k = 0; k < 9; k++) {
      const leaf = new THREE.Mesh(gLeaf, k % 2 ? mLeaf : mLeaf2); leaf.rotation.set(rand(-0.5, 0.15), (k / 9) * 6.28 + rand(-0.2, 0.2), 0, 'YXZ'); leaf.scale.setScalar(rand(0.85, 1.15)); leaf.castShadow = true; crown.add(leaf);
    }
    crowns.push({ crown, phase: Math.random() * 6 });
  }

  // ── Bunting: ropes hung between tall poles around the stands
  const nPoles = 10, rPole = rOuter + 0.5, hPole = 5.6, pos = [], col = [], ropes = [];
  const colors = [0xe2453a, 0xf2c230, 0x3a78e0, 0x42b85a, 0xf6ead2, 0xf08a2a].map((h) => new THREE.Color(h));
  const poles = instances(new THREE.CylinderGeometry(0.07, 0.1, hPole, 6), nPoles);
  const strip = (ax, ay, az, bx, by, bz, count, sag) => {
    const point = (t) => [ax + (bx - ax) * t, ay + (by - ay) * t - Math.sin(Math.PI * t) * sag, az + (bz - az) * t];
    for (let k = 0; k < count; k++) {
      const p0 = point((k + 0.12) / count), p1 = point((k + 0.88) / count), pm = point((k + 0.5) / count), dye = pick(colors);
      pos.push(...p0, ...p1, pm[0], pm[1] - 0.62, pm[2]);
      for (let j = 0; j < 3; j++) col.push(dye.r, dye.g, dye.b);
      ropes.push(...point(k / count), ...point((k + 1) / count));
    }
  };
  for (let i = 0; i < nPoles; i++) {
    const a = (i / nPoles) * Math.PI * 2 + 0.16, b = ((i + 1) / nPoles) * Math.PI * 2 + 0.16;
    place(poles, i, Math.cos(a) * rPole, hPole / 2, Math.sin(a) * rPole); poles.setColorAt(i, wood());
    strip(Math.cos(a) * rPole, hPole - 0.1, Math.sin(a) * rPole, Math.cos(b) * rPole, hPole - 0.1, Math.sin(b) * rPole, 13, 0.9);
    if (i % 2 === 0) strip(Math.cos(a) * rPole, hPole - 0.5, Math.sin(a) * rPole, Math.cos(a) * (R + 8), 4.6, Math.sin(a) * (R + 8), 5, 0.3);
  }
  const gBunting = new THREE.BufferGeometry();
  gBunting.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); gBunting.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); gBunting.computeVertexNormals();
  scene.add(new THREE.Mesh(gBunting, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 1, flatShading: true })));
  const gRope = new THREE.BufferGeometry(); gRope.setAttribute('position', new THREE.Float32BufferAttribute(ropes, 3));
  scene.add(new THREE.LineSegments(gRope, new THREE.LineBasicMaterial({ color: 0x5a4030 })));

  // ── Tournament sign with two banners, at the back of the main view
  const cloths = [];
  const zSign = -(rOuter + 1.6);
  const sign = new THREE.Mesh(new THREE.BoxGeometry(8.4, 4.2, 0.3), [mFlat(0x5a3620), mFlat(0x5a3620), mFlat(0x5a3620), mFlat(0x5a3620), new THREE.MeshStandardMaterial({ map: texSign(), roughness: 0.9 }), mFlat(0x5a3620)]);
  sign.position.set(0, 5.1, zSign); add(sign, true);
  [-3.7, 3.7].forEach((x) => { const post = new THREE.Mesh(new THREE.BoxGeometry(0.35, 7.4, 0.35), mFlat(0x6b452a)); post.position.set(x, 3.7, zSign - 0.1); add(post, true); });
  const clothShape = new THREE.Shape([[0, 1], [1, 1], [1, 0.14], [0.5, 0], [0, 0.14]].map(([x, y]) => new THREE.Vector2(x, y)));
  const banner = (x, y, z, ry, background, width = 1.9, height = 3.6) => {
    const geo = new THREE.ShapeGeometry(clothShape); geo.translate(-0.5, -1, 0);
    const cloth = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: texBanner(background), roughness: 1, side: THREE.DoubleSide }));
    cloth.scale.set(width, height, 1); cloth.position.set(x, y, z); cloth.rotation.y = ry; cloth.castShadow = true; scene.add(cloth);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, width + 0.3, 6).rotateZ(Math.PI / 2), mFlat(0x5a4030)); rod.position.set(x, y, z); rod.rotation.y = ry; scene.add(rod);
    cloths.push({ cloth, phase: x + z });
  };
  banner(-5.6, 6.6, zSign + 0.2, 0, '#b8281f'); banner(5.6, 6.6, zSign + 0.2, 0, '#b8281f');
  // Each team's corner over the fence: red to the west, blue to the east.
  banner(-(rFence + 0.15), 2.9, 0, Math.PI / 2, '#c8402f', 1.5, 2.1); banner(rFence + 0.15, 2.9, 0, -Math.PI / 2, '#2f62c8', 1.5, 2.1);

  // ── Standing crowd: body, head, straw hat and raised arms
  const crowd = [], skins = [0xe2b98f, 0xc98f62, 0x9a6a46, 0xf0cfa8, 0x7a5236];
  const clothes = [0xf2efe6, 0xe85d4a, 0x4a8fe0, 0xf2c230, 0x58b868, 0xd97ab0, 0xf08a2a, 0x8e6ad0, 0x3aa8a0];
  for (const f of rows) {
    const n = Math.floor((2 * Math.PI * f.r) / 0.64);
    for (let i = 0; i < n; i++) {
      if (Math.random() < 0.1) continue;
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.03;
      crowd.push({ x: Math.cos(a) * f.r, y: f.y, z: Math.sin(a) * f.r, a, phase: Math.random() * 6.28, energy: 0.35 + Math.random() * 0.65, height: rand(0.92, 1.15),
        color: pick(clothes), skin: pick(skins), arms: Math.random() < 0.55, hat: Math.random() < 0.45 });
    }
  }
  const withArms = crowd.filter((p) => p.arms), withHat = crowd.filter((p) => p.hat);
  const bodies = instances(new THREE.CylinderGeometry(0.21, 0.27, 0.78, 6), crowd.length), heads = instances(new THREE.IcosahedronGeometry(0.17, 0), crowd.length);
  const arms = instances(new THREE.BoxGeometry(0.09, 0.48, 0.09), withArms.length * 2, false);
  const hats = instances(new THREE.LatheGeometry([[0, 0.2], [0.13, 0.17], [0.16, 0.04], [0.34, 0], [0.34, -0.02], [0, -0.02]].map(([x, y]) => new THREE.Vector2(x, y)), 7), withHat.length, false);
  crowd.forEach((p, i) => { bodies.setColorAt(i, c.set(p.color).multiplyScalar(rand(0.85, 1.05))); heads.setColorAt(i, c.set(p.skin)); });
  withArms.forEach((p, i) => { arms.setColorAt(i * 2, c.set(p.skin)); arms.setColorAt(i * 2 + 1, c.set(p.skin)); });
  withHat.forEach((p, i) => hats.setColorAt(i, c.setHSL(rand(0.1, 0.13), rand(0.5, 0.65), rand(0.6, 0.72))));

  // ── Sky: blue dome, sun, faceted clouds, trees and mountains in two layers
  const gSky = new THREE.SphereGeometry(230, 24, 12), pc = gSky.attributes.position, shades = [];
  const horizon = new THREE.Color(0xe6f5fb), zenith = new THREE.Color(0x4a9be6);
  for (let i = 0; i < pc.count; i++) { c.copy(horizon).lerp(zenith, Math.min(1, Math.max(0, pc.getY(i) / 230) * 1.7)); shades.push(c.r, c.g, c.b); }
  gSky.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
  scene.add(new THREE.Mesh(gSky, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })));
  const disc = new THREE.Mesh(new THREE.CircleGeometry(9, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff6d8).multiplyScalar(3), fog: false }));
  disc.position.copy(sun.position).normalize().multiplyScalar(200); disc.lookAt(0, 0, 0); scene.add(disc);
  const mCloud = mFacet(0xffffff, { fog: false, roughness: 1, emissive: 0x9fb4c8, emissiveIntensity: 0.6 }), gCloud = tint(new THREE.IcosahedronGeometry(1, 0), 0.05);
  for (let i = 0; i < 14; i++) {
    const a = Math.random() * 6.28, d = rand(110, 170), y = rand(34, 75);
    for (let k = 0; k < 5; k++) {
      const n = new THREE.Mesh(gCloud, mCloud), s = rand(5, 10);
      n.position.set(Math.cos(a) * d + rand(-11, 11), y + rand(-1.5, 1.5), Math.sin(a) * d + rand(-11, 11)); n.scale.set(s, s * 0.45, s); n.rotation.y = Math.random() * 6; scene.add(n);
    }
  }
  const nTrees = 70, treeCrowns = instances(new THREE.IcosahedronGeometry(1, 0), nTrees), trunks = instances(new THREE.CylinderGeometry(0.2, 0.3, 2, 5), nTrees);
  for (let i = 0; i < nTrees; i++) {
    const a = Math.random() * 6.28, r = rand(R + 24, R + 75), s = rand(1.6, 3.2), x = Math.cos(a) * r, z = Math.sin(a) * r;
    place(trunks, i, x, 1, z); trunks.setColorAt(i, wood());
    place(treeCrowns, i, x, 2 + s * 0.8, z, Math.random() * 6, s, s * 1.15, s); treeCrowns.setColorAt(i, c.setHSL(rand(0.25, 0.33), rand(0.4, 0.55), rand(0.3, 0.42)));
  }
  for (let i = 0; i < 36; i++) {
    const far = i % 2, a = (i / 36) * Math.PI * 2 + Math.random() * 0.15, d = far ? rand(150, 180) : rand(100, 125), height = far ? rand(30, 55) : rand(12, 24);
    const hill = new THREE.Mesh(tint(new THREE.ConeGeometry(rand(22, 38), height, 6, 2), 0.1), mFacet(far ? 0x8fb4c8 : 0x6f9f5c));
    hill.position.set(Math.cos(a) * d, height / 2 - 0.5, Math.sin(a) * d); hill.rotation.y = Math.random() * 3; scene.add(hill);
  }

  function update(t, hype) {
    const hop = (p) => Math.abs(Math.sin(t * (3 + p.energy * 5 * hype + p.energy) + p.phase)) * (0.05 + hype * 0.5 * p.energy);
    crowd.forEach((p, i) => {
      const s = hop(p), ry = -p.a - Math.PI / 2;
      place(bodies, i, p.x, p.y + 0.39 * p.height + s, p.z, ry, 1, p.height, 1);
      place(heads, i, p.x, p.y + 0.9 * p.height + s, p.z, ry);
    });
    withHat.forEach((p, i) => place(hats, i, p.x, p.y + 1.03 * p.height + hop(p), p.z, p.phase));
    withArms.forEach((p, i) => {
      const s = hop(p), up = Math.min(1, 0.15 + hype * 1.4 * p.energy), ix = -Math.sin(p.a), iz = Math.cos(p.a);
      for (const side of [-1, 1]) {
        place(arms, i * 2 + (side > 0 ? 1 : 0), p.x + ix * side * 0.26, p.y + (0.56 + up * 0.38) * p.height + s, p.z + iz * side * 0.26,
          -p.a - Math.PI / 2, 1, 1, 1, 0, side * (2.6 - up * 2.3) + Math.sin(t * 9 + p.phase) * 0.2 * hype);
      }
    });
    for (const o of [bodies, heads, arms, hats]) o.instanceMatrix.needsUpdate = true;
    crowns.forEach(({ crown, phase }) => { crown.rotation.z = Math.sin(t * 0.9 + phase) * 0.05; crown.rotation.x = Math.cos(t * 0.7 + phase) * 0.04; });
    cloths.forEach(({ cloth, phase }) => { cloth.rotation.x = Math.sin(t * 1.6 + phase) * 0.06; });
  }
  update(0, 0);
  return { update };
}
