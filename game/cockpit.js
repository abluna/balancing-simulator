import * as T from 'three';
import { RoundedBoxGeometry } from '../node_modules/three/examples/jsm/geometries/RoundedBoxGeometry.js';
import cfg from './config.json' with { type: 'json' };
import { driverEye } from './view.js';

function instruments(canvas) {
  canvas.width = 512;
  canvas.height = 144;
  const ctx = canvas.getContext('2d');
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  let lastSpeed, lastFuel;
  function update(car) {
    const speed = Math.round(Math.abs(car.speed()) * 3.6);
    const fuel = Math.round(100 * car.fuel / cfg.boost.fuel);
    if (speed === lastSpeed && fuel === lastFuel) return;
    lastSpeed = speed;
    lastFuel = fuel;
    ctx.fillStyle = '#060d15';
    ctx.fillRect(0, 0, 512, 144);
    ctx.fillStyle = 'white';
    ctx.font = 'bold 100px system-ui';
    ctx.textAlign = 'right';
    ctx.fillText(speed, 210, 108);
    ctx.font = 'bold 35px system-ui';
    ctx.fillText('km/h', 298, 106, 82);
    ctx.fillText('FUEL ' + fuel + '%', 496, 68, 176);
    for (let i = 0; i < 20; i++) {
      ctx.fillStyle = i < fuel / 5 ? '#ffad32' : '#273644';
      ctx.fillRect(332 + i * 8, 85, 6, 20);
    }
    map.needsUpdate = true;
  }
  return { map, update };
}

export function buildCockpit(canvas = document.createElement('canvas')) {
  const root = new T.Group();
  const { position, pitch, yaw } = driverEye(cfg);
  const camera = new T.PerspectiveCamera(cfg.cockpit.fov, 1, cfg.cockpit.near, 2000);
  camera.position.copy(position);
  camera.rotation.set(pitch, yaw, 0, 'YXZ');
  root.add(camera);

  const material = (color, roughness = .9, metalness = 0) =>
    new T.MeshStandardMaterial({ color, roughness, metalness });
  const leather = material(0x171a20);
  const rubber = material(0x080a0e);
  const metal = material(0x929da7, .36, .75);
  // Limit the sky reflection at the grazing angle over the bonnet.
  const paint = material(cfg.render.paint, .46);
  paint.envMapIntensity = .12;
  paint.emissive.set(cfg.render.paint);
  paint.emissiveIntensity = .22;
  const stripe = material(0xfff9df);
  function add(geometry, mat, x, y, z, parent = root) {
    const mesh = new T.Mesh(geometry, mat);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }
  function box(w, h, d, ...args) {
    const radius = Math.min(.025, .35 * Math.min(w, h, d));
    return add(new RoundedBoxGeometry(w, h, d, 2, radius), ...args);
  }
  function rail(a, b, width, mat) {
    const start = new T.Vector3(...a), end = new T.Vector3(...b);
    const center = start.clone().lerp(end, .5);
    box(width, width, start.distanceTo(end) + width, mat, ...center).lookAt(end);
  }

  // Sloping bonnet, raised shoulders and centre stripe.
  box(1.74, .15, 1.16, paint, 0, .16, 1.23).rotation.x = .14;
  box(.26, .006, 1.12, stripe, 0, .239, 1.24).rotation.x = .14;

  const lining = material(0x373940);
  box(1.48, .065, .48, lining, 0, .85, -.205);
  box(1.46, .048, .07, rubber, 0, .82, .025);
  box(1.36, .036, .072, lining, 0, .813, .018);
  for (const side of [-1, 1]) {
    box(.49, .045, .12, leather, side*.37, .804, .009).rotation.x = .09;
    box(.39, .012, .014, lining, side*.37, .787, .065);
    box(.044, .022, .035, rubber, side*.159, .795, .059);
  }
  // A short stalk and a smoked, slightly driver-facing mirror.
  rail([0, .827, .049], [.055, .82, .173], .022, rubber);
  const mirror = new T.Group();
  mirror.position.set(.055, .811, .175);
  mirror.rotation.y = -.16;
  root.add(mirror);
  box(.225, .069, .032, rubber, 0, 0, 0, mirror);
  box(.208, .054, .007, material(0x233443, .32, .55), 0, 0, -.017, mirror);

  for (const side of [-1, 1]) {
    const x = side * .81;
    box(.15, .12, 1.1, paint, x, .204, 1.22).rotation.x = .14;
    rail([side * .68, .827, .02], [x, .29, .79], .058, leather);
    rail([side * .65, .82, .02], [x * .96, .29, .79], .012, metal);
    box(.13, .42, 1.36, leather, x, .09, .15);
    box(.14, .05, 1.32, rubber, x, .295, .15);
    box(.014, .014, 1.25, metal, x * .918, .235, .15);
    // Open side glass, with a narrow upright at the quarter window.
    rail([side*.78, .31, .215], [side*.708, .703, .195], .034, rubber);
  }

  box(1.62, .39, .44, leather, 0, .113, .597);
  box(1.56, .046, .32, lining, 0, .301, .554);
  box(1.54, .007, .008, rubber, 0, .318, .398);
  box(1.59, .018, .025, metal, 0, .215, .376);
  box(1.56, .005, .012, paint, 0, .199, .367);
  for (const x of [-.53, -.15, .63]) {
    box(.18, .078, .03, rubber, x, .26, .371);
    for (let i = -1; i <= 1; i++) box(.16, .006, .02, metal, x, .26 + i*.018, .355);
  }
  const x = position.x;
  const display = instruments(canvas);
  box(.396, .17, .106, rubber, x, .377, .42);
  box(.376, .106, .014, metal, x, .415, .364);
  box(.369, .099, .016, rubber, x, .415, .362);
  const screen = add(new T.PlaneGeometry(.338, .088), new T.MeshBasicMaterial({ map: display.map }),
    x, .415, .353);
  screen.rotation.y = Math.PI;
  screen.name = 'Instruments';

  const wheel = new T.Group();
  wheel.name = 'Steering wheel';
  root.add(wheel);
  wheel.position.set(x, .18, .245);
  wheel.rotation.x = .24;
  add(new T.TorusGeometry(.183, .022, 16, 80), leather, 0, 0, 0, wheel);
  const band = new T.TorusGeometry(.183, .0226, 16, 8, .12);
  add(band, paint, 0, 0, 0, wheel).rotation.z = Math.PI/2 - .06;
  for (const side of [-1, 1]) {
    box(.126, .043, .03, metal, side*.11, -.013, 0, wheel).rotation.z = side*.16;
    box(.057, .034, .035, rubber, side*.112, -.012, -.005, wheel);
  }
  box(.04, .13, .024, metal, 0, -.115, 0, wheel);
  box(.155, .112, .065, rubber, 0, 0, -.01, wheel);
  box(.042, .01, .008, paint, 0, 0, -.044, wheel);

  function sync(group, car) {
    root.position.copy(group.position);
    root.quaternion.copy(group.quaternion);
    wheel.rotation.z = -(car.vehicle.wheelSteering(0) ?? 0) * cfg.cockpit.steeringRatio;
    display.update(car);
  }
  return { root, camera, sync };
}
