import * as T from 'three';
import { mergeGeometries } from '../node_modules/three/examples/jsm/utils/BufferGeometryUtils.js';
import cfg from './config.json' with { type: 'json' };
import { WHEELS } from './car.js';

const { chassis: { half }, wheels: w, render: art } = cfg;

const { exterior } = art;
const { paint, glass, cladding, alloy, hoodY, archGap } = exterior;
const rest = w.y - w.suspensionRest;
const tyreTop = rest + w.suspensionTravel + w.radius;
const railY = rest - w.radius + exterior.height;
const roofY = railY - .07;
const rubber = 0x14171c, recess = 0x080b10, ivory = 0xfff9df, ice = 0x55efff;

// The leader and ghosts share geometry, but each car keeps its own materials.
const shapes = new WeakMap();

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
    const pair = shapes.get(part);
    if (pair) part.geometry = faint ? pair.faint : pair.solid;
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
    // Extruded profiles come unindexed, unlike the other primitives.
    if (!geo.index) geo.setIndex(Array.from({ length: colors.length / 3 }, (_, i) => i));
    parts.push(geo.translate(x, y, z));
  }
  function box(color, x, y, z, width, height, depth) {
    add(new T.BoxGeometry(width, height, depth), color, x, y, z);
  }
  return { add, box, finish: () => mergeGeometries(parts) };
}

// Extrude a flat outline symmetrically. For side elevations the first axis is +z.
function profile(outline, depth) {
  const shape = new T.Shape(outline.map(([x, y]) => new T.Vector2(x, y)));
  return new T.ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, 0, -depth/2);
}
function sideProfile(outline, width) {
  return profile(outline, width).rotateY(-Math.PI/2);
}

const body = batch(), trim = batch(), lights = batch();
const nose = half.z - .045;
const belt = hoodY - .065;
const floor = -half.y + .035;

// Open, squared arches. The front tyre sweeps a wider arc than its radius
// when steered. Use the same generous cut at both ends, down past full droop.
const reach = Math.min(Math.hypot(w.radius, w.width/2) + archGap, nose - w.z - .005);
const crown = tyreTop + archGap;
function arch(end, lip = 0) {
  const edge = Math.min(reach + lip, half.z - w.z - .006);
  return [
    [-edge, floor], [-edge, crown - .34], [-edge + .055, crown - .17 + lip],
    [-.20, crown + lip], [.20, crown + lip], [edge - .055, crown - .17 + lip],
    [edge, crown - .34], [edge, floor],
  ].map(([z, y]) => [end*w.z + z, y]);
}
body.add(sideProfile([
  [-nose, belt], [-nose, floor], ...arch(-1), ...arch(1), [nose, floor], [nose, belt],
], 2*half.x), paint);
trim.box(rubber, 0, (floor+crown)/2, 0, 1.01, crown-floor+.02, 2*nose-.015);
for (const end of [-1, 1]) {
  trim.box(rubber, 0, floor-.056, end*w.z, .91, .19, .46);
  trim.box(cladding, 0, rest+.09, end*w.z, .43, .23, .28);
}

// Continuous chamfer along the hood and both shoulders.
body.add(profile([
  [-half.x, belt], [-.82, hoodY], [.82, hoodY], [half.x, belt],
], 2*nose), paint);
for (const s of [-1, 1]) {
  body.box(paint, s*.61, hoodY+.009, 1.29, .14, .024, .91);
  trim.box(cladding, s*.87, floor+.035, 0, .14, .105, 1.7);
  trim.box(alloy, s*.925, floor+.084, 0, .045, .016, 1.58);
  for (const end of [-1, 1]) {
    const surround = [...arch(end), ...arch(end, .05).reverse()];
    trim.add(sideProfile(surround, .095), cladding, s*half.x);
  }
}

// The glass and paint share a glossy finish. Rake the front screen, leaving
// the back almost vertical, and carry the roof over the tailgate.
const eave = roofY - .052;
const tail = -nose + .025;
const windshield = .87;
body.add(sideProfile([
  [tail, hoodY], [tail+.045, eave], [.63, eave], [windshield, hoodY],
], 1.60), glass);
body.add(profile([
  [-.824, eave], [-.76, roofY], [.76, roofY], [.824, eave],
], 2.42), paint, 0, 0, -.55);
// The chase camera looks down on the roof. Stamp ribs behind the glass panel.
trim.box(recess, 0, roofY+.003, .14, 1.15, .012, .69);
body.box(glass, 0, roofY+.009, .14, 1.10, .006, .64);
for (const x of [-.48, -.24, 0, .24, .48]) {
  body.box(paint, x, roofY+.005, -.963, .055, .018, 1.21);
}
for (const s of [-1, 1]) {
  const x = s*.803;
  body.add(sideProfile([
    [tail-.01, hoodY], [tail+.035, eave], [-1.51, eave], [-1.56, hoodY],
  ], .047), paint, x);
  body.add(sideProfile([
    [.77, hoodY], [.54, eave], [.64, eave], [windshield+.01, hoodY],
  ], .047), paint, x);
  for (const [z, bottom] of [[-.92, .148], [-.105, -.158]]) {
    body.box(paint, x, (hoodY+eave)/2, z, .04, eave-hoodY, .082);
    trim.box(recess, s*.901, (.282+bottom)/2, z, .005, .282-bottom, .013);
    trim.box(alloy, s*.91, .22, z+.14, .036, .035, .15);
  }
  trim.box(cladding, s*.808, hoodY+.008, -.44, .031, .032, 2.57);
  trim.box(cladding, s*.675, railY-.021, -.55, .06, .042, 2.11);
  for (const z of [-1.51, -.54, .41]) trim.box(cladding, s*.675, roofY+.017, z, .072, .045, .15);
  body.box(paint, s*.855, hoodY+.05, .59, .15, .055, .07);
  body.box(paint, s*.972, hoodY+.102, .59, .176, .105, .11);
  trim.box(alloy, s*.972, hoodY+.103, .531, .14, .076, .012);
}

// Recessed heritage grille and inset rectangular LED clusters.
trim.box(recess, 0, .142, nose+.005, 1.77, .30, .014);
trim.box(cladding, 0, -.128, nose+.016, 1.8, .25, .04);
trim.box(recess, 0, -.107, nose+.038, 1.04, .12, .009);
trim.box(alloy, 0, -.233, nose+.038, .96, .062, .014);
body.box(paint, 0, belt+.015, nose+.014, 1.68, .04, .028);
for (let i = 0; i < 5; i++) trim.box(cladding, 0, .035+i*.055, nose+.021, .946, .023, .018);
for (const s of [-1, 1]) {
  trim.box(alloy, s*.486, .143, nose+.025, .022, .29, .036);
  trim.box(cladding, s*.69, .174, nose+.014, .372, .184, .012);
  trim.box(recess, s*.69, .174, nose+.021, .344, .155, .01);
  lights.box(ivory, s*.682, .233, nose+.033, .31, .024, .012);
  for (const x of [.573, .659, .745]) lights.box(0xe4f6ff, s*x, .161, nose+.032, .066, .066, .01);
  lights.box(0xff9b25, s*.838, .162, nose+.032, .026, .104, .01);
  lights.box(ivory, s*.71, -.107, nose+.04, .125, .035, .01);
}

// Squared tailgate, vertical lamp stacks and bumper around the central jet.
body.box(paint, 0, .19, -nose-.012, 1.39, .337, .024);
trim.box(cladding, 0, -.116, -nose-.022, 1.8, .279, .046);
trim.box(rubber, 0, .342, -nose-.024, 1.38, .041, .027);
lights.box(0xff242b, 0, eave+.015, -nose-.009, .52, .024, .014);
for (const s of [-1, 1]) {
  trim.box(recess, s*.788, .178, -nose-.018, .184, .414, .036);
  lights.box(0xff2029, s*.84, .18, -nose-.041, .032, .355, .009);
  for (const y of [.038, .253, .32]) lights.box(0xe6091b, s*.766, y, -nose-.041, .108, .049, .009);
  lights.box(ivory, s*.766, .121, -nose-.041, .091, .033, .009);
  lights.box(0xe6091b, s*.728, -.171, -half.z, .158, .037, .006);
}

const down = new T.Vector3(0, -1, 0);
function engine(x, y, z, direction, r, length) {
  const origin = new T.Vector3(x, y, z);
  const rotation = new T.Quaternion().setFromUnitVectors(down, direction);
  const segments = exterior.nozzleSegments;
  function place(target, geometry, color, inset) {
    const centre = origin.clone().addScaledVector(direction, -inset*r);
    target.add(geometry.applyQuaternion(rotation), color, ...centre.toArray());
  }
  // Open tapered bell, machined rim and a luminous annulus at the mouth.
  place(trim, new T.CylinderGeometry(.73*r, r, 1.94*r, segments, 1, true), cladding, .97);
  function ring(target, color, inner, outer, inset) {
    place(target, new T.RingGeometry(inner*r, outer*r, segments).rotateX(Math.PI/2), color, inset);
  }
  place(trim, new T.CylinderGeometry(.92*r, .94*r, .16*r, segments, 1, true), alloy, .77);
  ring(trim, alloy, .83, 1, 0);
  place(trim, new T.CircleGeometry(.97*r, segments).rotateX(Math.PI/2), recess, .07);
  ring(lights, ice, .46, .66, .05);
  return { origin, rotation, r, length };
}

const lift = WHEELS.map(({ side, end }) =>
  engine(side*.68, -half.y-.17, end*(w.z-w.radius-.25), down, .2, art.liftJetLength));
const rear = engine(0, 0, -half.z-.21, new T.Vector3(0, 0, -1), .32, art.rearJetLength);
const lateral = WHEELS.map(({ side, end }) => {
  const y = tyreTop + .21;
  const z = end*w.z;
  trim.box(cladding, side*.968, y-.087, z, .43, .142, .35);
  trim.box(alloy, side*.976, y-.015, z, .405, .026, .31);
  for (const offset of [-.104, .104]) trim.box(cladding, side*.963, y, z+offset, .38, .048, .043);
  return engine(side*(w.x+w.width/2+.235), y, z, new T.Vector3(side, 0, 0),
    .165, art.sideJetLength ?? 1.4);
});
const hull = body.finish(), lamps = lights.finish();
const faintTrim = trim.finish();

// Chassis-mounted dampers sit inboard of the tyre even at full lock.
for (const { side, end } of WHEELS) {
  const x = side*(end > 0 ? .575 : .72);
  const z = end*w.z;
  const coil = [];
  const segments = 18;
  for (let i = 0; i <= segments; i++) {
    const a = i*Math.PI/3;
    const y = T.MathUtils.lerp(rest+.09, crown, i/segments);
    coil.push(new T.Vector3(.061*Math.cos(a), y, .061*Math.sin(a)));
  }
  const spring = new T.TubeGeometry(new T.CatmullRomCurve3(coil), segments, .014, 4);
  trim.add(spring, exterior.spring, x, 0, z);
  trim.add(new T.CylinderGeometry(.032, .032, crown-rest, 8, 1, true), alloy, x, (rest+crown)/2, z);
  trim.box(cladding, x/2, rest+.03, z, Math.abs(x)+.14, .105, .132);
}
const fittings = trim.finish();

// Local +x faces out. Mirror the complete wheel by turning it around on the right.
const simple = batch(), wheel = batch();
const face = w.width/2;
const radius = w.radius;
function disc(target, color, size, x, segments = exterior.treadCount) {
  target.add(new T.CircleGeometry(size, segments).rotateY(Math.PI/2), color, x);
}
simple.add(new T.CylinderGeometry(radius, radius, w.width, 12).rotateZ(Math.PI/2), rubber);
disc(simple, alloy, radius*.64, face+.005, 12);
disc(simple, rubber, radius*.51, face+.008, 12);
const faintWheel = simple.finish();

// Chamfered shoulders and separate tread blocks stay within the rolling radius.
const tyre = [
  [0, -face], [radius*.87, -face], [radius*.966, -face*.81],
  [radius*.966, face*.81], [radius*.87, face], [radius*.63, face],
].map(([r, x]) => new T.Vector2(r, x));
wheel.add(new T.LatheGeometry(tyre, exterior.treadCount).rotateZ(-Math.PI/2), rubber);
for (let i = 0; i < exterior.treadCount; i++) {
  const angle = 2*Math.PI*i/exterior.treadCount;
  const block = new T.BoxGeometry(w.width*.84, .022, radius*1.65/exterior.treadCount);
  wheel.add(block.translate(0, radius-.012, 0).rotateX(angle), 0x202329);
}
disc(wheel, recess, radius*.64, face-.018);
wheel.add(new T.RingGeometry(radius*.575, radius*.65, exterior.treadCount).rotateY(Math.PI/2), alloy, face+.003);
for (let i = 0; i < 6; i++) {
  const spoke = new T.BoxGeometry(.032, radius*.48, .05);
  wheel.add(spoke.translate(face, radius*.36, 0).rotateX(i*Math.PI/3), alloy);
}
wheel.add(new T.CylinderGeometry(.083, .083, .04, 12).rotateZ(Math.PI/2), alloy, face);
disc(wheel, cladding, .052, face+.021, 12);
const wheelGeo = wheel.finish();

const plume = batch();
for (const [length, radius, tint] of [[1, 1.18, 0x1251bc], [.73, .88, 0x23cfff], [.46, .63, ivory]]) {
  plume.add(new T.ConeGeometry(radius, length, 12).rotateX(Math.PI), tint, 0, -length/2);
}
const exhaust = plume.finish();

export function buildCarModel() {
  const group = new T.Group();
  const finish = new T.MeshStandardMaterial({
    vertexColors: true, roughness: exterior.roughness, metalness: exterior.metalness,
  });
  const matte = new T.MeshStandardMaterial({ vertexColors: true, roughness: exterior.trimRoughness });
  const light = new T.MeshBasicMaterial({ vertexColors: true });
  const fire = new T.MeshBasicMaterial({
    vertexColors: true, transparent: true, opacity: .77, depthWrite: false, blending: T.AdditiveBlending,
  });
  function mesh(parent, geometry, material, faint) {
    const part = new T.Mesh(geometry, material);
    if (faint) shapes.set(part, { solid: geometry, faint });
    part.castShadow = part.receiveShadow = !material.isMeshBasicMaterial;
    parent.add(part);
    return part;
  }
  mesh(group, hull, finish);
  mesh(group, fittings, matte, faintTrim);
  mesh(group, lamps, light);
  const wheels = WHEELS.map(({ side, end }) => {
    const hub = new T.Group(), spin = new T.Group();
    hub.position.set(side*w.x, rest, end*w.z);
    group.add(hub);
    hub.add(spin);
    mesh(spin, wheelGeo, matte, faintWheel).rotation.y = side < 0 ? Math.PI : 0;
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
