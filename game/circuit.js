import * as T from 'three';
import cfg from './config.json' with { type: 'json' };
import { obstacleBoxes, roadEdges, radians, checkpoints, gaps, clearance } from './track.js';

const { track, render: art } = cfg;
const { width, crossingZ } = track;
const random = () => T.MathUtils.seededRandom();
const matte = (color, map = null) => new T.MeshLambertMaterial({ color, map });

function texture(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.anisotropy = 4;
  return map;
}

// Blend periodic noise at several scales so distant surfaces retain variation.
function surface(grass) {
  return texture(1024, 1024, (ctx, w, h) => {
    ctx.fillStyle = grass ? '#78934b' : '#535458';
    ctx.fillRect(0, 0, w, h);
    if (grass) {
      ctx.fillStyle = '#304f2430';
      for (let x = 0; x < w; x += w / 8) ctx.fillRect(x, 0, w / 16, h);
    } else {
      for (const x of [135, 330, 690, 885]) {
        const fade = ctx.createLinearGradient(x - 64, 0, x + 64, 0);
        fade.addColorStop(0, '#10101800');
        fade.addColorStop(.5, '#10101855');
        fade.addColorStop(1, '#10101800');
        ctx.fillStyle = fade;
        ctx.fillRect(x - 64, 0, 128, h);
      }
      for (const x of [36, w - 92]) {
        for (let y = 0; y < h; y += h / 12) {
          ctx.fillStyle = Math.round(y * 12 / h) % 2 ? '#eeeadd' : '#ce3932';
          ctx.fillRect(x, y, 56, h / 12 + 1);
        }
        ctx.fillStyle = '#fff9df';
        ctx.fillRect(x === 36 ? 104 : w - 117, 0, 13, h);
      }
    }
    const pixels = ctx.getImageData(0, 0, w, h);
    for (let n = 4; n <= w; n *= 4) {
      const noise = Float32Array.from({ length: n * n }, () => random() - .5);
      const at = (x, y) => noise[(y % n) * n + x % n];
      const strength = n === w ? 68 : grass ? 29 : 13;
      for (let y = 0; y < h; y++) {
        const v = y * n / h, j = Math.floor(v);
        for (let x = 0; x < w; x++) {
          const u = x * n / w, i = Math.floor(u);
          const row = k => T.MathUtils.lerp(at(i, k), at(i + 1, k), u - i);
          const delta = strength * T.MathUtils.lerp(row(j), row(j + 1), v - j);
          const p = 4 * (y * w + x);
          for (let c = 0; c < 3; c++) pixels.data[p + c] += delta;
        }
      }
    }
    ctx.putImageData(pixels, 0, 0);
  });
}

// Two open strips share one unpainted square, including on the verge layer.
function ribbon(scene, span, y, material, period) {
  const patch = new T.Mesh(new T.PlaneGeometry(span, span), matte(span === width ? 0x535458 : 0xd4bd99));
  patch.rotation.x = -Math.PI / 2;
  patch.position.set(0, y, crossingZ);
  patch.receiveShadow = true;
  scene.add(patch);
  for (const [a, b] of roadEdges(track, span)) strip(scene, a, b, y, material, period);
}

function strip(scene, a, b, y, material, period) {
  const points = [], uv = [], indices = [];
  let distance = 0;
  for (let i = 0; i < a.length; i++) {
    if (i) for (const edge of [a, b]) {
      distance += Math.hypot(edge[i].x - edge[i-1].x, edge[i].z - edge[i-1].z) / 2;
    }
    points.push(a[i].x, y, a[i].z, b[i].x, y, b[i].z);
    uv.push(0, distance, 1, distance);
    const k = 2 * i;
    if (i) indices.push(k-2, k-1, k, k, k-1, k+1);
  }
  material.map.repeat.y = Math.round(distance / period) / distance;
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new T.Mesh(geo, material);
  mesh.receiveShadow = true;
  scene.add(mesh);
}

// Batch repeated scenery and track parts by geometry and material.
function batch(scene, geometry, material) {
  const parts = [];
  const obj = new T.Object3D();
  return {
    add(x, y, z, w, h, d, color, yaw = 0, pitch = 0) {
      obj.position.set(x, y, z);
      obj.rotation.set(pitch, yaw, 0, 'YXZ');
      obj.scale.set(w, h, d);
      obj.updateMatrix();
      parts.push([obj.matrix.clone(), new T.Color(color)]);
    },
    flush() {
      const mesh = new T.InstancedMesh(geometry, material, parts.length);
      parts.forEach(([matrix, color], i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, color);
      });
      mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
    },
  };
}

function landscape(scene, box) {
  const size = cfg.ground.halfSize * 2;
  const turf = surface(true);
  turf.repeat.setScalar(size / art.grassTile);
  const field = new T.Mesh(new T.PlaneGeometry(size, size), matte(0xffffff, turf));
  field.rotation.x = -Math.PI / 2;
  field.receiveShadow = true;
  scene.add(field);

  const leaves = batch(scene, new T.IcosahedronGeometry(1, 0), matte(0xffffff));
  const mid = crossingZ + track.radius;
  const stands = 2 * track.radius + width / 2 + 9;
  const [low, high] = art.treeHeight;
  for (let i = 0; i < art.treeClusters; i++) {
    const cx = (random() - .5) * art.forestSize;
    const cz = crossingZ + (random() - .5) * art.forestSize;
    for (let j = 0; j < art.treesPerCluster; j++) {
      const x = cx + (random() - .5) * 30, z = cz + (random() - .5) * 30;
      if (clearance(track, { x, z }) < art.clearance) continue;
      if (Math.abs(x - stands) < 8 + high && Math.abs(z - mid) < 48 + high) continue;
      const h = low + random() * (high - low);
      box(x, h * .25, z, h * .07, h * .5, h * .07, 0x554334);
      const hue = .21 + random() * .1;
      for (let k = 0; k < 5; k++) {
        const r = h * (.2 + random() * .12);
        const color = new T.Color().setHSL(hue, .42, .05 + random() * .08);
        leaves.add(x + Math.cos(k * 2) * h * .16, h * (.48 + k * .065),
          z + Math.sin(k * 2) * h * .16, r, r * 1.3, r, color, random() * Math.PI);
      }
    }
  }
  leaves.flush();

  // Stepped grandstands with cantilever roofs, well outside the outer bend.
  const x = stands;
  for (const z of [mid - 32, mid, mid + 32]) {
    box(x, .04, z, 15, .08, 32, 0x92938a);
    for (let i = 0; i < 8; i++) {
      box(x - 4 + i, i * .25 + .25, z, 1, i * .5 + .5, 28, 0x516174);
      for (let j = 0; j < 44; j++) {
        if (j % 11 && random() > .24) box(x - 4 + i, i * .5 + .8, z - 13 + j * .6,
          .45, .65, .45, [0xbe4034, 0xe6dcc7, 0x214975, 0x353542][j % 4]);
      }
    }
    for (const dz of [-13, 0, 13]) box(x + 4, 3.5, z + dz, .4, 7, .4, 0x333941);
    box(x + 1, 7, z, 8, .4, 29, 0xdeddd4);
    box(x - 3, 6.8, z, .25, .65, 29, 0xbc3426);
  }
}

function markings(scene, box) {
  const stripe = texture(256, 128, (ctx, w, h) => {
    ctx.fillStyle = '#272931';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ff9520';
    for (let i = -1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 64, h);
      ctx.lineTo(i * 64 + 32, h);
      ctx.lineTo(i * 64 + 96, 0);
      ctx.lineTo(i * 64 + 64, 0);
      ctx.fill();
    }
  });
  const ramp = texture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#606974';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ffc043';
    for (const x of [8, 480]) ctx.fillRect(x, 0, 24, h);
    ctx.lineWidth = 28;
    ctx.strokeStyle = '#fff6d9';
    for (const y of [130, 265, 400]) {
      ctx.beginPath();
      ctx.moveTo(130, y);
      ctx.lineTo(256, y - 76);
      ctx.lineTo(382, y);
      ctx.stroke();
    }
  });
  ramp.repeat.y = -1;
  const ramps = batch(scene, new T.BoxGeometry(), matte(0xffffff, ramp));
  const walls = batch(scene, new T.BoxGeometry(), matte(0xffffff, stripe));
  for (const { kind, center: p, half: s, yaw, pitch } of obstacleBoxes(track)) {
    if (kind !== 'barrier') {
      (kind === 'wall' ? walls : ramps).add(p.x, p.y, p.z, s.x*2, s.y*2, s.z*2, 0xffffff, yaw, pitch);
      continue;
    }
    const count = Math.ceil(s.z * 2 / 4);
    const step = s.z * 2 / count;
    box(p.x, p.y, p.z, s.x*2, s.y*2, s.z*2, 0x888e91, yaw);
    for (let i = 0; i < count; i++) {
      const d = step * (i + .5) - s.z;
      box(p.x + Math.sin(yaw)*d, s.y*1.6, p.z + Math.cos(yaw)*d,
        s.x*2.12, s.y*.86, step - .04, i % 2 ? 0xf5f1e4 : 0xc8312a, yaw);
    }
  }
  ramps.flush();
  walls.flush();
  for (const h of gaps(track)) {
    box(h.x, .04, h.z, h.width, .04, h.length, 0xff4810, radians(h.heading));
  }

  // Paired chevrons aim straight through both approaches and exits.
  for (const d of [-1, 1]) {
    for (const side of [-1, 1]) {
      const along = d * (width / 2 + 3);
      box(side, .04, crossingZ + along, .35, .02, 3, 0xffdc65, -side * Math.PI / 4);
      box(-along, .04, crossingZ + side, .35, .02, 3, 0xffdc65, -Math.PI / 2 - side * Math.PI / 4);
    }
  }
  return checkpoints(track).map((gate, index) => {
    const yaw = radians(gate.heading);
    const height = art.gateHeight;
    const material = new T.MeshPhongMaterial({ color: 0xe8ecf2 });
    const group = new T.Group();
    for (const side of [-1, 1]) {
      const x = side * width / 2;
      const post = new T.Mesh(new T.CylinderGeometry(.22, .35, height, 8), material);
      post.position.set(x, height/2, 0);
      post.castShadow = true;
      group.add(post);
      box(gate.x + x*Math.cos(yaw), .9, gate.z - x*Math.sin(yaw), 1, 1.8, 1, 0x303844, yaw);
    }
    const beam = new T.Mesh(new T.BoxGeometry(width + 1, .85, 1.25), material);
    beam.position.y = height;
    beam.castShadow = true;
    group.add(beam);
    group.position.set(gate.x, 0, gate.z);
    group.rotation.y = yaw;
    scene.add(group);

    const finish = index === track.checkpoints.length - 1;
    const cells = 20;
    const unit = (width - 2) / cells;
    for (let i = 0; i < cells; i++) {
      const offset = (i + .5 - cells/2) * unit;
      const x = gate.x + offset*Math.cos(yaw), z = gate.z - offset*Math.sin(yaw);
      if (finish) {
        for (let j = 0; j < 3; j++) {
          box(x, .04, z + (j-1)*unit, unit, .02, unit, (i+j)%2 ? 0xffffff : 0x12161b, yaw);
        }
      }
      if (i % 2 && (finish || i < 5 || i >= cells-5)) {
        box(x, height, z, unit, .88, 1.28, 0x17202c, yaw);
      }
    }
    return material;
  });
}

export function buildCircuit(scene) {
  T.MathUtils.seededRandom(art.seed);
  const sky = texture(512, 256, (ctx, w, h) => {
    const gradient = ctx.createLinearGradient(0, 0, 0, h);
    gradient.addColorStop(0, '#397abc');
    gradient.addColorStop(.45, '#d5efff');
    gradient.addColorStop(.5, '#fff8db');
    gradient.addColorStop(.56, '#657451');
    gradient.addColorStop(1, '#303935');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
  });
  sky.mapping = T.EquirectangularReflectionMapping;
  scene.background = scene.environment = sky;
  const sun = new T.DirectionalLight(0xffedd2, art.sunIntensity);
  const extent = art.shadowExtent;
  Object.assign(sun.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent, far: 2 * Math.hypot(...art.sun) });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.setScalar(art.shadowSize);
  sun.shadow.normalBias = .085;
  sun.castShadow = true;
  scene.add(sun, sun.target, new T.HemisphereLight(0xd9efff, 0x877957, art.skyIntensity));

  const boxes = batch(scene, new T.BoxGeometry(), matte(0xffffff));
  landscape(scene, boxes.add);
  ribbon(scene, width + 5, .01, matte(0xd4bd99, texture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = "#e3dece";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#67554955";
    for (let i = 0; i < 5000; i++) ctx.fillRect(random()*w, random()*h, 1, 1);
  })), art.asphaltTile);
  ribbon(scene, width, .02, matte(0xffffff, surface(false)), art.asphaltTile);
  const gates = markings(scene, boxes.add);
  boxes.flush();
  return { gates, sun };
}
