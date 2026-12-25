import * as T from 'three';
import { mergeGeometries } from '../node_modules/three/examples/jsm/utils/BufferGeometryUtils.js';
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

// Bake each rigid assembly once. Only the materials carry per-driver state.
function batch() {
  const parts = [];
  function add(geo, tint, x = 0, y = 0, z = 0) {
    const color = new T.Color(tint);
    const colors = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
    geo.setAttribute('color', new T.BufferAttribute(colors, 3));
    geo.deleteAttribute('uv');
    parts.push(geo.translate(x, y, z));
  }
  function box(color, x, y, z, width, height, depth, pitch = 0, yaw = 0) {
    add(new T.BoxGeometry(width, height, depth).rotateX(pitch).rotateY(yaw), color, x, y, z);
  }
  return { add, box, finish: () => mergeGeometries(parts) };
}

const carbon = 0x182032, alloy = 0xaab9ce, ivory = 0xfff9df, ice = 0x55efff;
const rest = w.y - w.suspensionRest;
const body = batch(), lights = batch();
const { box } = body;

// Pinch the lower tub inside the steering sweep, then flare behind the wheels.
body.add(shell([
  [-1, .87, -.24, .3, .85], [-.49, .87, -.3, .32, .86],
  [-.42, 1, -.3, .32, .86], [.42, 1, -.3, .31, .86],
  [.48, .7, -.28, .29, .9], [.97, .7, -.22, .166, .86],
  [1, .85, -.2, .155, .86],
]), art.paint);
const canopy = shell([
  [-.74, .64, .29, .35, .84], [-.34, .85, .29, .79, .69],
  [0, .85, .29, .79, .69], [.44, .68, .28, .32, .9],
]);
body.add(shell([
  [-.39, .61, .735, .8, .92], [-.31, .64, .76, .83, .93],
  [0, .6, .77, .83, .94], [.04, .57, .746, .79, .94],
]), art.paint);

// A broad forward chevron on the roof lines up with the bonnet stripe.
box(ivory, 0, .241, 1.295, .26, .014, 1.01, .14);
box(carbon, 0, -.197, 1.79, 1.77, .075, .11);
box(carbon, 0, -.05, 1.801, 1.14, .135, .024);
box(carbon, 0, .533, -1.65, 1.94, .073, .31, -.11);
for (const s of [-1, 1]) {
  box(ivory, s*.2, .833, -.26, .5, .012, .155, 0, -s*.6);
  box(art.paint, s*.94, .545, -1.65, .065, .19, .36, -.11);
  box(alloy, s*.55, .405, -1.65, .065, .25, .115, -.25);
  box(carbon, s*.86, -.23, 0, .16, .13, 1.56);
  box(ivory, s*.902, .105, 0, .015, .068, 1.48);
  for (let i = 0; i < 3; i++) {
    box(carbon, s*.903, -.041, -.49+i*.145, .026, .18, .068, -.4);
  }
  box(carbon, s*.47, .064, 1.8, .45, .114, .04);
  lights.box(ivory, s*.47, .07, 1.824, .39, .061, .016);
  lights.box(0xff1745, s*.555, .145, -1.815, .39, .076, .044);
}

const down = new T.Vector3(0, -1, 0);
function engine(x, y, z, direction, r, length) {
  const origin = new T.Vector3(x, y, z);
  const rotation = new T.Quaternion().setFromUnitVectors(down, direction);
  // Distances run inward from the mouth. Leave the bell open around a hot core.
  function stage(target, color, start, end, outer, inner, open = false) {
    const geo = new T.CylinderGeometry(inner*r, outer*r, (end-start)*r, 16, 1, open);
    const centre = origin.clone().addScaledVector(direction, -(start+end)*r/2);
    target.add(geo.applyQuaternion(rotation), color, ...centre.toArray());
  }
  stage(body, carbon, .23, 1.94, .89, .72);
  stage(body, art.paint, .84, 1.75, .97, .79);
  stage(body, alloy, 0, .22, 1, .98, true);
  stage(body, carbon, .025, .27, .95, .95);
  stage(lights, ice, .015, .03, .65, .65);
  stage(body, 0x070e19, .006, .02, .49, .49);
  stage(lights, ice, .33, .54, .94, .94);
  return { origin, rotation, r, length };
}

const lift = WHEELS.map(({ side, end }) =>
  engine(side*.68, -half.y-.17, end*(w.z-w.radius-.25), down, .2, art.liftJetLength));
const rear = engine(0, 0, -half.z-.21, new T.Vector3(0, 0, -1), .32, art.rearJetLength);
const lateral = WHEELS.map(({ side, end }) => {
  // Bridge above even a fully compressed tyre, independent of steering.
  const y = rest + w.suspensionTravel + w.radius + .21;
  const z = end*w.z;
  box(carbon, side*.76, y-.088, z, .59, .125, .29);
  box(ivory, side*.796, y-.016, z, .53, .056, .25);
  box(art.paint, side*.56, .254, z, .125, .245, .285);
  return engine(side*(w.x+w.width/2+.235), y, z, new T.Vector3(side, 0, 0),
    .165, art.sideJetLength ?? 1.4);
});
const hull = body.finish(), lamps = lights.finish();

// Local +x faces out. Mirror the complete wheel by turning it around on the right.
function makeWheel() {
  const wheel = batch();
  const face = w.width/2;
  function disk(color, radius, width, x) {
    wheel.add(new T.CylinderGeometry(radius, radius, width, 20).rotateZ(Math.PI/2), color, x);
  }
  disk(0x101520, w.radius, w.width, 0);
  disk(alloy, w.radius*.72, .014, face);
  disk(carbon, w.radius*.64, .012, face+.009);
  for (let i = 0; i < 3; i++) {
    wheel.box(alloy, face+.019, 0, 0, .014, w.radius*1.33, .05, i*Math.PI/3);
  }
  disk(art.paint, .09, .027, face+.021);
  disk(carbon, .044, .014, face+.034);
  return wheel.finish();
}
const wheelGeo = makeWheel();
const plume = batch();
for (const [length, radius, tint] of [[1, 1.18, 0x1251bc], [.73, .88, 0x23cfff], [.46, .63, ivory]]) {
  plume.add(new T.ConeGeometry(radius, length, 12).rotateX(Math.PI), tint, 0, -length/2);
}
const exhaust = plume.finish();

export function buildCarModel() {
  const group = new T.Group();
  const finish = new T.MeshStandardMaterial({ vertexColors: true, roughness: .38, metalness: .22 });
  const glass = new T.MeshStandardMaterial({ color: 0x103559, roughness: .16, metalness: .55 });
  const light = new T.MeshBasicMaterial({ vertexColors: true });
  const fire = new T.MeshBasicMaterial({
    vertexColors: true, transparent: true, opacity: .77, depthWrite: false, blending: T.AdditiveBlending,
  });
  function mesh(parent, geometry, material) {
    const part = new T.Mesh(geometry, material);
    part.castShadow = part.receiveShadow = !material.isMeshBasicMaterial;
    parent.add(part);
    return part;
  }
  mesh(group, hull, finish);
  mesh(group, canopy, glass);
  mesh(group, lamps, light);
  const wheels = WHEELS.map(({ side, end }) => {
    const hub = new T.Group(), spin = new T.Group();
    hub.position.set(side*w.x, rest, end*w.z);
    group.add(hub);
    hub.add(spin);
    mesh(spin, wheelGeo, finish).rotation.y = side < 0 ? Math.PI : 0;
    return hub;
  });

  function flame({ origin, rotation, r, length }) {
    const jet = new T.Group();
    jet.position.copy(origin);
    jet.quaternion.copy(rotation);
    jet.visible = false;
    mesh(jet, exhaust, fire).scale.set(r, length, r);
    group.add(jet);
    return jet;
  }
  const wheelFlames = lift.map(flame), rearFlame = flame(rear), sideFlames = lateral.map(flame);
  return { group, wheels, wheelFlames, rearFlame, sideFlames };
}
