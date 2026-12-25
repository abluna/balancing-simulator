import * as T from 'three';
import cfg from './config.json' with { type: 'json' };
import { WHEELS } from './car.js';

const { chassis: { half }, wheels: w, render: art } = cfg;

// Cross sections run from tail to nose. Bevels catch the sun along the shoulders.
function shell(sections) {
  const points = [], faces = [];
  for (const [z, width, base, top, taper] of sections) {
    const k = points.length / 3;
    const shoulder = top - (top - base) * .32;
    for (const [x, y] of [[-1, base], [-1, shoulder], [-taper, top],
      [taper, top], [1, shoulder], [1, base]]) {
      points.push(x * width * half.x, y, z * half.z);
    }
    if (k) for (let i = 0; i < 6; i++) {
      const a = k + i, b = k + (i+1)%6;
      faces.push(a-6, a, b, b, b-6, a-6);
    }
  }
  const last = points.length / 3 - 6;
  for (let i = 1; i < 5; i++) faces.push(0, i, i+1, last, last+i+1, last+i);
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  geo.setIndex(faces);
  geo.computeVertexNormals();
  return geo;
}

export function showFlame(jet, amount) {
  jet.visible = amount > 0;
  if (jet.visible) {
    jet.scale.y = (.45 + amount * .55) * (1 + art.flicker * (Math.random() - .5));
  }
}

/** See-through, unshadowed and behind nothing when faint; the usual look when not. */
export function setFaint({ group }, faint, opacity) {
  group.traverse((part) => {
    if (!part.isMesh || part.material.blending === T.AdditiveBlending) return; // flames keep their own
    const m = part.material;
    m.userData.solid ??= { transparent: m.transparent, opacity: m.opacity, depthWrite: m.depthWrite };
    part.userData.castShadow ??= part.castShadow;
    Object.assign(m, faint ? { transparent: true, opacity, depthWrite: false } : m.userData.solid);
    m.needsUpdate = true;
    part.castShadow = !faint && part.userData.castShadow;
  });
}

export function buildCarModel() {
  const group = new T.Group();
  const paint = new T.MeshStandardMaterial({ color: art.paint, roughness: .28, metalness: .24 });
  const glass = new T.MeshStandardMaterial({ color: 0x092139, metalness: .65, roughness: .14 });
  const steel = new T.MeshStandardMaterial({ color: 0xbac5ce, metalness: .8, roughness: .32 });
  const dark = new T.MeshLambertMaterial({ color: 0x161920 });
  const white = new T.MeshBasicMaterial({ color: 0xfff9df });
  const red = new T.MeshBasicMaterial({ color: 0xff1632 });
  function add(geo, mat, x = 0, y = 0, z = 0, parent = group) {
    const part = new T.Mesh(geo, mat);
    part.position.set(x, y, z);
    part.castShadow = part.receiveShadow = !mat.isMeshBasicMaterial;
    parent.add(part);
    return part;
  }
  const box = (a, b, c, ...args) => add(new T.BoxGeometry(a, b, c), ...args);
  add(shell([
    [-1, .91, -.26, .27, .83], [-.72, 1.08, -.29, .38, .82],
    [.32, 1, -.29, .32, .82], [.78, 1.05, -.27, .24, .78],
    [1, .84, -.19, .12, .8],
  ]), paint);
  add(shell([
    [-.78, .82, .24, .35, .93], [-.36, .89, .27, .82, .72],
    [.04, .87, .26, .8, .74], [.52, .8, .22, .31, .96],
  ]), glass);
  box(1.18, .065, .78, paint, 0, .81, -.29);
  box(.26, .018, .78, white, 0, .85, -.29);
  box(.26, .02, .76, white, 0, .247, 1.27).rotation.x = .23;
  box(1.8, .1, .3, dark, 0, -.21, 1.7);
  box(2.05, .09, .3, dark, 0, .55, -1.63);
  for (const side of [-1, 1]) {
    box(.08, .35, .13, steel, side*.62, .4, -1.63);
    box(.38, .13, .22, white, side*.58, .13, 1.66);
    box(.46, .14, .1, red, side*.53, .13, -1.79);
    box(.14, .15, 1.65, dark, side*.9, -.24, 0);
  }

  const axle = (radius, depth) => new T.CylinderGeometry(radius, radius, depth, 20).rotateZ(Math.PI/2);
  const tyre = axle(w.radius, w.width);
  const rim = axle(w.radius*.69, w.width+.02);
  const wheels = WHEELS.map(({ side, end }) => {
    const hub = new T.Group(), spin = new T.Group();
    hub.position.set(side*w.x, w.y-w.suspensionRest, end*w.z);
    group.add(hub);
    hub.add(spin);
    add(tyre, dark, 0, 0, 0, spin);
    add(rim, steel, 0, 0, 0, spin);
    add(axle(w.radius*.55, .02), dark, side*(w.width/2+.02), 0, 0, spin);
    for (let i = 0; i < 3; i++) {
      box(.04, w.radius*1.16, .055, steel, side*(w.width/2+.04), 0, 0, spin).rotation.x = i*Math.PI/3;
    }
    return hub;
  });

  function booster(x, y, z, radius, length, rear = false) {
    const mount = new T.Group();
    mount.position.set(x, y, z);
    if (rear) mount.rotation.x = Math.PI/2;
    group.add(mount);
    add(new T.CylinderGeometry(radius*.72, radius, radius*1.6, 16), steel, 0, radius*.8, 0, mount);
    add(new T.CylinderGeometry(radius*.8, radius*.8, .04, 16), dark, 0, 0, 0, mount);
    const jet = new T.Group();
    mount.add(jet);
    for (const [size, spread, color, opacity] of [
      [1, 1.65, 0xff5412, .55], [.72, 1, 0xffb527, .9], [.42, .7, 0xd5ffff, 1],
    ]) {
      const h = size*length;
      const geo = new T.ConeGeometry(radius*spread, h, 12).rotateX(Math.PI);
      const mat = new T.MeshBasicMaterial({
        color, transparent: true, opacity, depthWrite: false, blending: T.AdditiveBlending,
      });
      add(geo, mat, 0, -h/2, 0, jet);
    }
    return jet;
  }
  const wheelFlames = WHEELS.map(({ side, end }) =>
    booster(side*(half.x-.22), -half.y-.22, end*(w.z-w.radius-.25), .21, art.liftJetLength));
  const rearFlame = booster(0, 0, -half.z-.42, .34, art.rearJetLength, true);
  return { group, wheels, wheelFlames, rearFlame };
}
