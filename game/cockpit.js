import * as T from 'three';
import { RoundedBoxGeometry } from '../node_modules/three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from '../node_modules/three/examples/jsm/utils/BufferGeometryUtils.js';
import cfg from './config.json' with { type: 'json' };
import { lapLength, pointAt, roadDistance } from './track.js';
import { driverEye } from './view.js';

const { cockpit: cab, render: { exterior }, track } = cfg;
const tau = Math.PI * 2;

// Keep the road straight ahead. In tall windows widen the view and shift the
// principal point left so the passenger display still clears the insight panel.
class DriverCamera extends T.PerspectiveCamera {
  updateProjectionMatrix() {
    this.zoom = Math.min(1, this.aspect / cab.minAspect);
    const halfWidth = Math.tan(T.MathUtils.degToRad(this.fov / 2)) * this.aspect / this.zoom;
    const available = halfWidth * (1 - 2*cab.panelFraction);
    this.filmOffset = this.getFilmWidth() * Math.max(0, cab.dashExtent - available);
    super.updateProjectionMatrix();
  }
}

function canvasMap(canvas, width, height) {
  canvas.width = width;
  canvas.height = height;
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function instruments(canvas) {
  const map = canvasMap(canvas, 864, 300);
  const ctx = canvas.getContext('2d');
  let lastSpeed, lastFuel;

  function dial(x, fraction, accent) {
    const start = .76 * Math.PI, span = 1.48 * Math.PI;
    function arc(radius, width, amount, color) {
      ctx.beginPath();
      ctx.arc(x, 158, radius, start, start + span * amount);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    }
    arc(143, 3, 1, '#617383');
    arc(131, 12, 1, '#263744');
    arc(131, 12, fraction, accent);
    for (let i = 0; i <= 40; i++) {
      const a = start + i * span / 40;
      const tick = i % 5 === 0;
      ctx.beginPath();
      for (const r of [tick ? 105 : 114, 122]) {
        ctx.lineTo(x + Math.cos(a)*r, 158 + Math.sin(a)*r);
      }
      ctx.lineWidth = tick ? 5 : 3;
      ctx.strokeStyle = tick ? '#e1edf6' : '#6c8095';
      ctx.stroke();
    }
  }
  function label(value, x, y, size, color = '#f7fbff') {
    ctx.fillStyle = color;
    ctx.font = '600 ' + size + 'px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(value, x, y);
  }
  function update(car) {
    const speed = Math.round(Math.abs(car.speed()) * 3.6);
    const fuel = Math.round(100 * car.fuel / cfg.boost.fuel);
    if (!ctx || (speed === lastSpeed && fuel === lastFuel)) return;
    lastSpeed = speed;
    lastFuel = fuel;
    const bg = ctx.createLinearGradient(0, 0, 0, 300);
    bg.addColorStop(0, '#162634');
    bg.addColorStop(.8, '#04080e');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 864, 300);
    dial(205, Math.min(1, speed / (cfg.drive.maxSpeed * 3.6)), '#55d4ff');
    dial(659, fuel / 100, fuel <= 15 ? '#ff563d' : '#ffb547');
    label(speed, 205, 196, 113);
    label('km/h', 205, 262, 46, '#a2dfff');
    label(fuel + '%', 659, 188, 78);
    label('FUEL', 659, 262, 45, '#ffcb80');
    // Driveline diagram between the two dials.
    ctx.fillStyle = '#6c8190';
    ctx.fillRect(428, 90, 8, 120);
    for (const y of [90, 210]) {
      ctx.fillRect(389, y-4, 86, 8);
      ctx.fillStyle = '#cedce4';
      for (const x of [379, 465]) ctx.fillRect(x, y-22, 20, 44);
      ctx.fillStyle = '#6c8190';
    }
    map.needsUpdate = true;
  }
  return { map, update };
}

// Turn the figure eight along its long axis. Both the print and the location
// marker use the game's distance along the road, including at the crossover.
function mapPoint(at) {
  const { x, z } = pointAt(track, at);
  const scale = 130 / (Math.SQRT2 * track.radius);
  return [360 - (x + z - track.crossingZ)*scale, 160 + (x - z + track.crossingZ)*scale];
}

function circuitMap(canvas) {
  const map = canvasMap(canvas, 720, 320);
  const ctx = canvas.getContext('2d');
  if (!ctx) return map;
  ctx.fillStyle = '#112637';
  ctx.fillRect(0, 0, 720, 320);
  ctx.fillStyle = '#1b3648';
  for (let x = 0; x < 720; x += 40) ctx.fillRect(x, 0, 2, 320);
  for (let y = 0; y < 320; y += 40) ctx.fillRect(0, y, 720, 2);
  ctx.beginPath();
  const count = 4 * track.bendSegments;
  for (let i = 0; i < count; i++) ctx.lineTo(...mapPoint(i * lapLength(track) / count));
  ctx.closePath();
  for (const [width, color] of [[32, '#06111c'], [21, '#86d6ff'], [10, '#297cb8']]) {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  for (const at of track.checkpoints) {
    ctx.beginPath();
    ctx.arc(...mapPoint(at), 10, 0, tau);
    ctx.fillStyle = '#fff';
    ctx.fill();
  }
  ctx.fillStyle = '#d2ebff';
  ctx.font = 'bold 30px system-ui';
  ctx.fillText('CIRCUIT', 296, 44);
  const [x, y] = mapPoint(track.checkpoints.at(-1));
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = (i + Math.floor(i/4)) % 2 ? 'white' : 'black';
    ctx.fillRect(x + (i%4)*10, y - 35 + Math.floor(i/4)*10, 10, 10);
  }
  return map;
}

// Bake the rigid trim by finish, keeping the rotating assembly independent.
function batch(group) {
  const parts = new Map();
  function add(geometry, material, x, y, z) {
    if (!parts.has(material)) parts.set(material, []);
    const mesh = new T.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    parts.get(material).push(mesh);
    return mesh;
  }
  function box(w, h, d, mat, x, y, z, radius = .012) {
    const geo = radius ? new RoundedBoxGeometry(w, h, d, 1, radius) : new T.BoxGeometry(w, h, d);
    return add(geo, mat, x, y, z);
  }
  function rail(a, b, w, h, mat) {
    const start = new T.Vector3(...a), end = new T.Vector3(...b);
    const mesh = box(w, h, start.distanceTo(end) + w/2, mat, ...start.lerp(end, .5));
    mesh.lookAt(end);
    return mesh;
  }
  function finish() {
    for (const [material, meshes] of parts) {
      const geometries = meshes.map(mesh => {
        mesh.updateMatrix();
        const g = mesh.geometry;
        return (g.index ? g.toNonIndexed() : g).applyMatrix4(mesh.matrix);
      });
      group.add(new T.Mesh(mergeGeometries(geometries), material));
    }
  }
  return { add, box, rail, finish };
}

function profile(points, depth, bevel) {
  const shape = new T.Shape(points.map(([x, y]) => new T.Vector2(x, y)));
  return new T.ExtrudeGeometry(shape, {
    depth, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3,
  }).translate(0, 0, -depth/2);
}

function finishes() {
  const surface = (color, roughness = .8, metalness = 0) =>
    new T.MeshStandardMaterial({ color, roughness, metalness });
  // Repeatable leather grain without advancing the track or training RNG.
  const noise = new Uint8Array(128*128);
  let seed = 123;
  for (let i = 0; i < noise.length; i++) {
    seed = (seed * 16807) % 2147483647;
    noise[i] = seed % 256;
  }
  const grain = new T.DataTexture(noise, 128, 128, T.RedFormat);
  grain.wrapS = grain.wrapT = T.RepeatWrapping;
  grain.magFilter = T.LinearFilter;
  grain.minFilter = T.LinearMipMapLinearFilter;
  grain.generateMipmaps = true;
  grain.needsUpdate = true;
  grain.repeat.set(5, 2);
  const leather = surface(cab.leather, .74);
  leather.bumpMap = grain;
  leather.bumpScale = cab.grain;
  const paint = surface(exterior.paint, exterior.roughness, exterior.metalness);
  paint.envMapIntensity = cab.hoodReflection;
  return {
    leather, paint, thread: surface(cab.thread), satin: surface(cab.satin, .35, .65),
    liner: surface(0x414143), rubber: surface(0x101114),
    black: surface(0x040609), graphite: surface(0x35393e, .42, .28),
    glass: surface(0x283947, .24, .52),
    red: new T.MeshBasicMaterial({ color: 0xff4432 }),
    blue: new T.MeshBasicMaterial({ color: 0x47c4ff }),
  };
}

function shell(parts, m) {
  const { box, rail, add } = parts;
  const { paint, black, rubber, leather, liner, graphite, satin, glass, thread } = m;
  // Match the exterior's shoulder bevels, twin raised pressings and nose.
  const { hoodY } = exterior;
  const { x: halfWidth, z: halfLength } = cfg.chassis.half;
  const length = halfLength - .045 - .835;
  add(profile([[-halfWidth, -.08], [-halfWidth, -.065], [-.82, 0],
    [.82, 0], [halfWidth, -.065], [halfWidth, -.08]], length, .002),
    paint, 0, hoodY, .835 + length/2);
  box(1.61, .03, .09, black, 0, hoodY, .813);

  // Header, sun visors and rear-view mirror.
  box(1.56, .055, .65, liner, 0, .886, -.262);
  box(1.55, .047, .09, black, 0, .845, .061);
  box(.145, .046, .308, rubber, 0, .867, .17);
  rail([0, .858, .299], [.018, .812, .284], .026, .026, rubber);
  box(.23, .074, .036, rubber, .018, .806, .256).rotation.y = -.24;
  box(.214, .058, .009, glass, .0225, .806, .238).rotation.y = -.24;
  box(.031, .008, .013, graphite, .02, .768, .252);
  // Close the footwells even when a tall window reveals the lower console.
  box(1.62, .362, .51, black, 0, -.196, .495);
  box(.324, .136, .433, rubber, cab.navigation.x, .009, .201, .03);
  box(.287, .021, .372, graphite, cab.navigation.x, .078, .197);
  box(.26, .018, .21, black, cab.navigation.x, .085, .194);
  const selector = cab.navigation.x + .061;
  for (const [r, y, mat] of [[.051,.097,rubber], [.043,.11,satin], [.038,.119,graphite]]) {
    add(new T.CylinderGeometry(r, r, .018, 40), mat, selector, y, .202);
  }
  box(.004, .002, .014, m.blue, selector, .128, .228, 0);
  for (const s of [-1, 1]) {
    box(.091, .009, .05, graphite, selector-.127, .101, .202+s*.03);
    box(.037, .005, .011, satin, selector-.127, .106, .202+s*.03);
  }

  for (const s of [-1, 1]) {
    box(.14, .024, .91, paint, s*.61, hoodY+.009, 1.29);
    box(.003, .002, .87, black, s*.717, hoodY+.002, 1.29, 0);
    box(.49, .046, .16, leather, s*.38, .848, -.005);
    box(.406, .009, .019, graphite, s*.38, .825, .022);

    // Layer the windscreen seal, upholstered pillar and inboard grab handle.
    rail([s*.695, .88, .204], [s*.786, .316, .842], .087, .089, black);
    rail([s*.695, .88, .153], [s*.786, .316, .791], .086, .092, liner);
    rail([s*.744, .88, .151], [s*.84, .332, .79], .019, .032, rubber);
    rail([s*.715, .725, .242], [s*.747, .517, .48], .033, .035, leather);
    rail([s*.715, .725, .242], [s*.726, .737, .32], .044, .044, graphite);
    rail([s*.747, .517, .48], [s*.76, .507, .57], .044, .044, graphite);

    // Door cap, stitched insert, recessed release and armrest.
    box(.113, .434, 1.33, rubber, s*.829, .102, .134);
    box(.135, .057, 1.33, leather, s*.818, .32, .134);
    box(.016, .008, 1.22, satin, s*.754, .287, .135);
    box(.054, .113, .88, leather, s*.777, .221, .05);
    for (let z = -.12; z < .47; z += cab.stitchPitch) {
      box(.001, .0014, cab.stitchPitch*.65, thread, s*.75, .264, z, 0);
    }
    box(.025, .068, .22, black, s*.748, .219, .298);
    rail([s*.73, .217, .222], [s*.724, .235, .355], .017, .021, satin);
    box(.024, .042, .041, graphite, s*.736, .218, .377);
    box(.134, .067, .65, leather, s*.718, .115, .038);
    rail([s*.677, .124, .183], [s*.742, .196, .413], .043, .042, satin);

    box(.15, .055, .07, rubber, s*.855, hoodY+.05, .59);
    box(.176, .105, .11, paint, s*.972, hoodY+.102, .59);
    box(.155, .088, .01, black, s*.972, hoodY+.102, .534);
    box(.14, .076, .008, glass, s*.972, hoodY+.102, .529);
  }
}

function display(root, m, name, layout, map) {
  const { x = cab.eye.x, y, z, tilt, yaw = 0, width, height } = layout;
  const mount = new T.Group();
  mount.position.set(x, y, z);
  mount.rotation.set(tilt, yaw, 0, 'YXZ');
  root.add(mount);
  const parts = batch(mount);
  parts.box(width+.049, height+.043, .082, m.rubber, 0, 0, .045);
  parts.box(width+.038, height+.034, .01, m.satin, 0, 0, .006);
  parts.box(width+.03, height+.026, .01, m.black, 0, 0, .005);
  parts.finish();
  const screen = new T.Mesh(new T.PlaneGeometry(width, height), new T.MeshBasicMaterial({ map }));
  screen.name = name;
  screen.rotation.y = Math.PI;
  screen.position.z = -.001;
  mount.add(screen);
  return screen;
}

function navigation(root, m, canvas) {
  const { width, height } = cab.navigation;
  const screen = display(root, m, 'Circuit map', cab.navigation, circuitMap(canvas));
  // This overlay slides over the static map without touching its texture.
  const marker = new T.Mesh(new T.CircleGeometry(.009, 24), m.black);
  const dot = new T.Mesh(new T.CircleGeometry(.0068, 24), new T.MeshBasicMaterial({ color: 0xffb125 }));
  dot.position.z = .0002;
  marker.add(dot);
  screen.add(marker);
  marker.name = 'Location';
  function locate(at) {
    const [x, y] = mapPoint(at);
    marker.position.set((x/720 - .5)*width, (.5 - y/320)*height, .0004);
  }
  locate(roadDistance(track, cfg.start));
  return locate;
}

function dashboard(parts, m) {
  const { box, add, rail } = parts;
  const { black, leather, rubber, graphite, satin, thread } = m;
  // A deep rolled pad and lower knee bolster wrap around the centre stack.
  const section = [[.386,-.07], [.4,.15], [.454,.223], [.465,.33],
    [.43,.345], [.43,.351], [.52,.365], [.746,.365], [.827,.336], [.827,-.07]];
  add(profile(section, 1.53, .012).rotateY(-Math.PI/2), rubber, 0, 0, 0);
  box(1.531, .038, .36, leather, 0, .354, .58, .015);
  box(1.55, .009, .035, satin, 0, .337, .421);
  box(1.543, .114, .055, graphite, 0, .28, .455);
  box(1.552, .015, .035, satin, 0, .222, .422);
  box(1.54, .119, .091, leather, 0, .154, .425, .022);
  for (let x = -.75; x < .75; x += cab.stitchPitch) {
    for (const y of [.352, .358]) box(.65*cab.stitchPitch, .0015, .0013, thread, x, y, .3995, 0);
  }
  // Binnacle brow and the two sloping returns at the ends of the dash.
  const cx = cab.eye.x;
  add(profile([[-.213, 0], [-.18,.103], [-.155,.118], [.155,.118],
    [.18,.103], [.213,0]], .128, .007), leather, cx, .39, .564).rotation.x = .135;
  box(.353, .012, .059, leather, cx, .519, .49);
  for (const s of [-1, 1]) {
    box(.208, .15, .234, leather, s*.639, .314, .521, .024);
    rail([s*.717,.385,.439], [s*.752,.333,.376], .041, .046, graphite);
  }
  function vent(x, y, w, h, z) {
    box(w+.021, h+.02, .046, satin, x, y, z+.014);
    box(w+.015, h+.015, .048, rubber, x, y, z+.011);
    box(w, h, .03, black, x, y, z);
    for (let i = -1; i <= 1; i++) {
      box(w-.008, .004, .014, graphite, x, y+i*h*.254, z-.018, .001).rotation.x = -.12;
    }
    box(.034, .01, .019, rubber, x, y, z-.026);
    box(.029, .004, .006, satin, x, y+.001, z-.035);
  }
  for (const s of [-1, 1]) vent(s*.631, .321, .151, .091, .39);

  const x = cab.navigation.x;
  box(.362, .311, .123, rubber, x, .21, .442, .023);
  for (const s of [-1, 1]) vent(x+s*.092, .312, .123, .056, .384);
  box(.045, .056, .022, graphite, x, .312, .364);
  for (const s of [-1, 1]) {
    box(.003, .025, .002, m.red, x+s*.006, .313, .352, 0).rotation.z = s*.52;
  }
  box(.027, .003, .002, m.red, x, .302, .352, 0);
  // Passenger grab rail, with a shadow gap along the glovebox lid.
  box(.36, .008, .02, black, -.497, .128, .38);
  for (const side of [-1, 1]) {
    box(.032, .065, .079, satin, -.472+side*.139, .26, .393);
  }
  box(.304, .043, .043, leather, -.472, .267, .351);
}

// Shared backlit legends for the climate keys, dials and steering switches.
function legends(canvas) {
  const labels = ['AUTO', 'A/C', 'OFF', 'SYNC', '21.0', '22.0', '+', '-', 'OK', 'SET', 'RES', '<', '>'];
  const map = canvasMap(canvas, 128, labels.length * 80);
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#edf7ff';
    ctx.textAlign = 'center';
    ctx.font = 'bold 48px system-ui';
    labels.forEach((label, i) => ctx.fillText(label, 64, 80*i + 56, 120));
  }
  const light = new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
  return (parts, label, w, x, y, z) => {
    const geo = new T.PlaneGeometry(w, w*.625).rotateY(Math.PI);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setY(i, 1 - (labels.indexOf(label) + 1 - uv.getY(i)) / labels.length);
    }
    parts.add(geo, light, x, y, z);
  };
}

function climate(parts, m, label) {
  const { box, add } = parts;
  const x = cab.navigation.x, y = .216;
  box(.354, .112, .037, m.satin, x, y, .366);
  box(.346, .103, .036, m.black, x, y, .362);
  for (const s of [-1, 1]) {
    const cx = x + s*.126;
    for (const [r, z, mat] of [[.038,.34,m.rubber], [.034,.33,m.satin], [.029,.325,m.graphite]]) {
      add(new T.CylinderGeometry(r, r, .012, 40).rotateX(Math.PI/2), mat, cx, y, z);
    }
    for (const dir of [-1, 1]) {
      const arc = new T.TorusGeometry(.025, .0018, 6, 18, 1.12);
      add(arc, dir > 0 ? m.blue : m.red, cx, y, .318).rotation.z = Math.PI/2 - .56 - dir*.69;
    }
    label(parts, s > 0 ? '21.0' : '22.0', .041, cx, y-.004, .318);
  }
  const keys = ['AUTO', 'A/C', '-', '+', 'OFF', 'SYNC'];
  keys.forEach((key, i) => {
    const cx = x + (1 - i%3)*.053, cy = y + (i < 3 ? .021 : -.019);
    box(.05, .036, .016, m.graphite, cx, cy, .339, .005);
    label(parts, key, .041, cx, cy, .33);
    if (i < 2) box(.015, .0025, .002, m.blue, cx, cy+.013, .33, 0);
  });
  box(.303, .043, .034, m.black, x, .131, .354);
  for (let i = -3; i <= 3; i++) {
    box(.038, .033, .029, m.graphite, x+i*.041, .131, .333, .005);
    box(.023, .004, .01, m.satin, x+i*.041, .134, .318);
  }
}

function steering(root, dash, m, label) {
  const wheel = new T.Group();
  wheel.name = 'Steering wheel';
  const { y, z, tilt, radius, grip } = cab.wheel;
  const x = cab.eye.x;
  wheel.position.set(x, y, z);
  wheel.rotation.x = tilt;
  root.add(wheel);
  dash.box(.154, .126, .213, m.rubber, x, y, z+.113, .034);
  for (const s of [-1, 1]) {
    dash.rail([x, y+.013, z+.085], [x+s*.195, y+.096, z+.039], .021, .021, m.rubber);
    for (const [r, d, mat] of [[.155,.009,m.satin], [.173,.025,m.graphite],
      [.189,.005,m.satin], [.21,.036,m.rubber]]) {
      dash.add(new T.CylinderGeometry(.019, .019, d, 24).rotateZ(Math.PI/2),
        mat, x+s*r, y+.095, z+.04);
    }
  }

  const parts = batch(wheel);
  const { add, box } = parts;
  // Thicken the inside of the rim into thumb rests at ten and two.
  const rim = new T.TorusGeometry(radius, grip, 24, 128);
  const p = rim.attributes.position;
  const swellAt = angle => Math.exp(-(((angle - .49)/.19)**2));
  for (let i = 0; i < p.count; i++) {
    const angle = Math.atan2(p.getY(i), Math.abs(p.getX(i)));
    const inside = (radius + grip - Math.hypot(p.getX(i), p.getY(i))) / (2*grip);
    const swell = swellAt(angle);
    p.setXYZ(i, p.getX(i)*(1 - .102*inside*swell), p.getY(i), p.getZ(i)*(1 + .27*swell));
  }
  rim.computeVertexNormals();
  add(rim, m.leather, 0, 0, 0);
  for (const s of [-1, 1]) {
    for (const a of [.78, -.58]) {
      const seam = new T.TorusGeometry(grip+.0004, .0011, 5, 24).rotateY(Math.PI/2);
      add(seam, m.black, s*radius*Math.cos(a), radius*Math.sin(a), 0).rotation.z = s*a;
    }
  }
  const stitches = Math.round(tau*radius / cab.stitchPitch);
  for (let i = 0; i < stitches; i++) {
    const a = i*tau/stitches;
    const r = radius - grip*.66, swell = swellAt(Math.asin(Math.sin(a)));
    box(.0015, cab.stitchPitch*.61, .0014, m.thread, r*Math.cos(a)*(1-.085*swell), r*Math.sin(a),
      -grip*.753*(1+.27*swell), 0).rotation.z = a+.24;
  }

  for (const s of [-1, 1]) {
    const spoke = [[.038,.024], [.153,.033], [.166,.009], [.144,-.038], [.069,-.06]];
    add(profile(spoke.map(([u,v]) => [s*u,v]), .022, .007), m.satin, 0, 0, 0);
    box(.101, .065, .027, m.rubber, s*.11, -.004, -.013);
    box(.086, .052, .018, m.graphite, s*.113, -.004, -.024);
    for (const row of [-1, 1]) {
      const cx = s*.138, cy = -.004 + row*.012;
      box(.024, .022, .01, m.black, cx, cy, -.034, .004);
      label(parts, row > 0 ? '+' : '-', .023, cx, cy, -.04);
    }
    if (s > 0) {
      for (const [r, mat, depth] of [[.023,m.satin,-.034], [.021,m.black,-.035], [.012,m.graphite,-.036]]) {
        add(new T.CylinderGeometry(r, r, .006, 32).rotateX(Math.PI/2), mat, s*.099, -.004, depth);
      }
      label(parts, 'OK', .019, .099, -.004, -.04);
      for (const d of [-1, 1]) label(parts, d > 0 ? '<' : '>', .013, .099+d*.016, -.004, -.04);
    } else {
      for (const row of [-1, 1]) {
        const cy = -.004 + row*.012;
        box(.042, .022, .01, m.black, -.098, cy, -.034, .004);
        label(parts, row > 0 ? 'RES' : 'SET', .029, -.098, cy, -.04);
      }
    }
    box(.026, .137, .022, m.satin, s*.031, -.105, 0).rotation.z = -s*.26;
  }
  box(.049, .142, .027, m.rubber, 0, -.107, -.006);
  const pad = [[-.073,.024], [-.053,.048], [.053,.048], [.073,.024],
    [.063,-.033], [.035,-.066], [-.035,-.066], [-.063,-.033]];
  add(profile(pad, .036, .009), m.rubber, 0, 0, -.023);
  add(profile(pad.map(([u,v]) => [u*.9,v*.86]), .008, .007), m.leather, 0, 0, -.047);
  box(.038, .003, .002, m.graphite, 0, -.037, -.059);
  parts.finish();
  return wheel;
}

export function buildCockpit(canvas = document.createElement('canvas')) {
  const root = new T.Group();
  const { position, pitch, yaw } = driverEye(cfg);
  const camera = new DriverCamera(cab.fov, 1, cab.near, 2000);
  // Include more of the wheel below the driver's forward gaze.
  camera.setViewOffset(1, 1, 0, cab.verticalOffset, 1, 1);
  camera.position.copy(position);
  camera.rotation.set(pitch, yaw, 0, 'YXZ');
  root.add(camera);

  const newCanvas = () => canvas.ownerDocument?.createElement('canvas') ?? { getContext: () => null };
  const materials = finishes();
  const parts = batch(root);
  const label = legends(newCanvas());
  shell(parts, materials);
  dashboard(parts, materials);
  climate(parts, materials, label);
  const wheel = steering(root, parts, materials, label);
  parts.finish();

  const cluster = instruments(canvas);
  display(root, materials, 'Instruments', cab.cluster, cluster.map);
  const locate = navigation(root, materials, newCanvas());

  function sync(group, car) {
    root.position.copy(group.position);
    root.quaternion.copy(group.quaternion);
    wheel.rotation.z = -(car.vehicle.wheelSteering(0) ?? 0) * cab.steeringRatio;
    cluster.update(car);
    locate(car.at ?? 0);
  }
  return { root, camera, sync };
}
