import * as T from 'three';
import { mergeGeometries } from '../node_modules/three/examples/jsm/utils/BufferGeometryUtils.js';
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

// Periodic on both axes, including across the sky's longitude seam.
function noise(n) {
  const samples = Float32Array.from({ length: n * n }, random);
  return (u, v) => {
    const x = u * n, y = v * n;
    const i = Math.floor(x), j = Math.floor(y);
    const a = (j % n) * n, b = ((j + 1) % n) * n;
    const left = i % n, right = (i + 1) % n;
    return T.MathUtils.lerp(
      T.MathUtils.lerp(samples[a + left], samples[a + right], x - i),
      T.MathUtils.lerp(samples[b + left], samples[b + right], x - i), y - j);
  };
}

// Bake the clouds and sun into the reflection map once, in world directions.
function skyMap() {
  const { zenith, horizon, cloudCover, sunRadius } = art.sky;
  const sun = new T.Vector3(...art.sun).normalize();
  const layers = [96, 48, 24, 12].map(noise);
  const sky = texture(1024, 512, (ctx, w, h) => {
    const gradient = ctx.createLinearGradient(0, 0, 0, h);
    gradient.addColorStop(0, zenith);
    gradient.addColorStop(.32, '#609fd7');
    gradient.addColorStop(.475, art.haze.color);
    gradient.addColorStop(.5, horizon);
    gradient.addColorStop(.54, '#747f59');
    gradient.addColorStop(1, '#303935');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);

    const pixels = ctx.getImageData(0, 0, w, h / 2);
    const direction = new T.Vector3();
    for (let y = 0; y < h / 2; y++) {
      const v = (y + .5) / h, polar = Math.PI * v;
      const band = T.MathUtils.smoothstep(v, .12, .34) * (1 - T.MathUtils.smoothstep(v, .43, .5));
      for (let x = 0; x < w; x++) {
        const u = (x + .5) / w, angle = (u - .5) * 2 * Math.PI;
        direction.set(Math.sin(polar) * Math.cos(angle), Math.cos(polar), Math.sin(polar) * Math.sin(angle));
        const d = direction.distanceTo(sun);
        const glow = .48 * Math.exp(-6 * d) + .52 * Math.exp(-32 * d);
        const disc = 1 - T.MathUtils.smoothstep(d, sunRadius, sunRadius + Math.PI / h);
        let cloud = 0;
        for (const layer of layers) cloud = (cloud + layer(u, v * 2)) / 2;
        const mist = band * T.MathUtils.smoothstep(cloud + cloudCover, .96, 1.22);
        const p = 4 * (y * w + x);
        for (let c = 0; c < 3; c++) {
          const base = T.MathUtils.lerp(pixels.data[p + c], 250, mist);
          pixels.data[p + c] = T.MathUtils.lerp(base, 255 - c * 23, glow) + 100 * disc;
        }
      }
    }
    ctx.putImageData(pixels, 0, 0);
  });
  sky.mapping = T.EquirectangularReflectionMapping;
  return sky;
}

// Blend periodic noise at several scales so distant surfaces retain variation.
function surface(grass) {
  return texture(1024, 1024, (ctx, w, h) => {
    ctx.fillStyle = grass ? '#779351' : '#51545a';
    ctx.fillRect(0, 0, w, h);
    if (grass) {
      ctx.fillStyle = '#304f2430';
      for (let x = 0; x < w; x += w / 8) ctx.fillRect(x, 0, w / 16, h);
    }
    const pixels = ctx.getImageData(0, 0, w, h);
    const strengths = grass ? art.grassNoise : art.asphaltNoise;
    for (let n = 4, level = 0; n <= w; n *= 4, level++) {
      const sample = noise(n);
      const strength = strengths[level];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const delta = strength * (sample(x / w, y / h) - .5);
          const p = 4 * (y * w + x);
          for (let c = 0; c < 3; c++) pixels.data[p + c] += delta;
        }
      }
    }
    ctx.putImageData(pixels, 0, 0);
  });
}

function roadPaint(asphalt) {
  return texture(asphalt.width, asphalt.height, (ctx, w, h) => {
    ctx.drawImage(asphalt, 0, 0);
    for (const x of [135, 330, 690, 885]) {
      const fade = ctx.createLinearGradient(x - 64, 0, x + 64, 0);
      fade.addColorStop(0, '#10101800');
      fade.addColorStop(.5, '#10101855');
      fade.addColorStop(1, '#10101800');
      ctx.fillStyle = fade;
      ctx.fillRect(x - 64, 0, 128, h);
    }
    // Mirror the same paint profile at both edges. Chips expose the aggregate.
    for (const side of [1, -1]) {
      ctx.setTransform(side, 0, 0, 1, side === 1 ? 0 : w, 0);
      for (let i = 0; i < 12; i++) {
        const y = i * h / 12;
        ctx.globalAlpha = 1 - art.curbWear * (.35 + random() * .55);
        ctx.fillStyle = i % 2 ? '#fff9eb' : '#e6362b';
        ctx.fillRect(36, y, 56, h / 12 + 1);
        ctx.fillStyle = '#332d29';
        ctx.fillRect(36, y, 56, 1.5);
      }
      ctx.globalAlpha = .9;
      ctx.fillStyle = '#fff9df';
      ctx.fillRect(104, 0, 13, h);
      for (let i = 0; i < art.curbWear * h * 6; i++) {
        const x = 36 + random() * 56, y = random() * h;
        const dx = 1 + random() * 4, dy = 1 + random() ** 4 * 15;
        ctx.globalAlpha = .25 + .65 * random();
        ctx.drawImage(asphalt, x, y, dx, dy, x, y, dx, dy);
      }
      // Occlusion at the foot of the safety barrier, even on its sunny side.
      const shade = ctx.createLinearGradient(16, 0, 68, 0);
      shade.addColorStop(0, `rgba(11,16,25,${art.contactOpacity})`);
      shade.addColorStop(1, 'rgba(11,16,25,0)');
      ctx.globalAlpha = 1;
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, 68, h);
    }
  });
}

// Two open strips share one unpainted square, including on the verge layer.
function ribbon(scene, span, y, material, patchMaterial) {
  const patch = new T.Mesh(new T.PlaneGeometry(span, span), patchMaterial);
  patch.rotation.x = -Math.PI / 2;
  patch.position.set(0, y, crossingZ);
  patch.receiveShadow = true;
  scene.add(patch);
  for (const [a, b] of roadEdges(track, span)) strip(scene, a, b, y, material);
}

function strip(scene, a, b, y, material) {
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
  material.map.repeat.y = Math.round(distance / art.asphaltTile) / distance;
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
    flush(shadows = true) {
      if (!parts.length) return;
      const mesh = new T.InstancedMesh(geometry, material, parts.length);
      parts.forEach(([matrix, color], i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, color);
      });
      mesh.castShadow = mesh.receiveShadow = shadows;
      scene.add(mesh);
    },
  };
}

// One unlit, non-casting batch for soft shadows at static points of contact.
function contacts(scene) {
  const map = texture(64, 64, (ctx, w, h) => {
    const fade = ctx.createRadialGradient(w/2, h/2, 0, w/2, h/2, w/2);
    fade.addColorStop(0, '#0c1220');
    fade.addColorStop(.45, '#0c1220a0');
    fade.addColorStop(1, '#0c122000');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, w, h);
  });
  return batch(scene, new T.PlaneGeometry().rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({ map, transparent: true, opacity: art.contactOpacity, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
}

function landscape(scene, box, shade) {
  const size = cfg.ground.halfSize * 2;
  const turf = surface(true);
  turf.repeat.setScalar(size / art.grassTile);
  const field = new T.Mesh(new T.PlaneGeometry(size, size), matte(0xffffff, turf));
  field.rotation.x = -Math.PI / 2;
  field.receiveShadow = true;
  scene.add(field);

  const leaves = batch(scene, new T.IcosahedronGeometry(1, 0), matte(0xffffff));
  const needles = batch(scene, new T.ConeGeometry(1, 1, 7), matte(0xffffff));
  const mid = crossingZ + track.radius;
  const stands = 2 * track.radius + width / 2 + 9;
  const slope = Math.tan(radians(cfg.camera.minElevation));
  const [low, high] = art.treeHeight;
  for (let i = 0; i < art.treeClusters; i++) {
    const pine = random() < art.pineFraction;
    const palette = pine ? art.pineColors : art.foliage;
    const spread = .16 + random() * .15;
    const cx = (random() - .5) * art.forestSize;
    const cz = crossingZ + (random() - .5) * art.forestSize;
    for (let j = 0; j < art.treesPerCluster; j++) {
      const x = cx + (random() - .5) * 30, z = cz + (random() - .5) * 30;
      const distance = clearance(track, { x, z });
      if (distance < art.clearance) continue;
      if (Math.abs(x - stands) < 8 + high && Math.abs(z - mid) < 48 + high) continue;
      // Keep the infields low and taper the treeline towards the road, so
      // shallow camera angles can see over the foliage to the obstacles.
      const infield = Math.hypot(x - track.radius, z - mid) < track.radius ||
        Math.hypot(x + track.radius, z - crossingZ + track.radius) < track.radius;
      const size = Math.min(low + random() * (high - low), distance * slope);
      const h = infield ? size * art.shrubHeight / high : size;
      if (!infield) box(x, h * .25, z, h * .07, h * .5, h * .07, 0x554334);
      shade(x, .003, z, size * .9, 1, size * .9, 0xffffff);
      const tint = new T.Color(palette[Math.floor(random() * palette.length)]);
      const yaw = random() * Math.PI * 2;
      const r = size * spread;
      if (pine && !infield) {
        for (let k = 0; k < 3; k++) {
          const radius = r * (1 - k * .21);
          needles.add(x, h * (.4 + k * .19), z, radius, h * .47, radius,
            tint.clone().multiplyScalar(.72 + k * .22), yaw + k);
        }
      } else {
        for (let k = 0; k < 4; k++) {
          const angle = yaw + k * Math.PI * 2 / 3;
          const offset = k === 3 ? 0 : r * .65;
          const y = h * (infield ? .22 + k * .1 : .5 + k * .075);
          const ry = h * ((infield ? .45 : .26) + random() * .1);
          leaves.add(x + Math.cos(angle) * offset, y, z + Math.sin(angle) * offset,
            r, ry, r, tint.clone().multiplyScalar(.68 + k * .16), angle);
        }
      }
    }
  }
  leaves.flush();
  needles.flush();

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

function markings(scene, box, shade) {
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
  // Keep the warning patterns legible on faces turned away from the sun.
  const warning = map => batch(scene, new T.BoxGeometry(), new T.MeshLambertMaterial({
    map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: art.warningFill, fog: false,
  }));
  const ramps = warning(ramp), walls = warning(stripe);
  for (const { kind, center: p, half: s, yaw, pitch } of obstacleBoxes(track)) {
    if (kind !== 'barrier') {
      if (kind === 'wall') shade(p.x, .023, p.z, s.x * 3, 1, s.z * 2 + 2, 0xffffff, yaw);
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
  // One shared frame geometry, one independently colourable material per gate.
  const height = art.gateHeight;
  const frame = mergeGeometries([
    ...[-1, 1].map(side => new T.CylinderGeometry(.22, .35, height, 8).translate(side * width/2, height/2, 0)),
    new T.BoxGeometry(width + 1, .85, 1.25).translate(0, height, 0),
  ]);
  return checkpoints(track).map((gate, index) => {
    const yaw = radians(gate.heading);
    const material = new T.MeshBasicMaterial({ color: 0xe8ecf2, fog: false });
    const arch = new T.Mesh(frame, material);
    arch.castShadow = true;
    arch.position.set(gate.x, 0, gate.z);
    arch.rotation.y = yaw;
    scene.add(arch);
    for (const side of [-1, 1]) {
      const offset = side * width / 2;
      const x = gate.x + offset*Math.cos(yaw), z = gate.z - offset*Math.sin(yaw);
      box(x, .9, z, 1, 1.8, 1, 0x303844, yaw);
      shade(x, .023, z, 3, 1, 3, 0xffffff, yaw);
    }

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
  scene.background = scene.environment = skyMap();

  // Three measures fog along the camera's view axis. Keep the crossing in
  // clear air even when the camera pulls back, pans or switches to the cabin.
  const center = new T.Vector3();
  const { color, start, span } = art.haze;
  scene.fog = new T.Fog(color, start, start + span);
  scene.onBeforeRender = (renderer, scene, camera) => {
    center.set(0, 0, crossingZ).applyMatrix4(camera.matrixWorldInverse);
    scene.fog.near = Math.max(start, -center.z);
    scene.fog.far = scene.fog.near + span;
  };

  const sun = new T.DirectionalLight(art.sunColor, art.sunIntensity);
  const extent = art.shadowExtent;
  Object.assign(sun.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent, far: 2 * Math.hypot(...art.sun) });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.setScalar(art.shadowSize);
  sun.shadow.normalBias = art.shadowNormalBias;
  sun.shadow.radius = art.shadowRadius;
  sun.castShadow = true;
  scene.add(sun, sun.target, new T.HemisphereLight(art.skyColor, art.groundColor, art.skyIntensity));

  const boxes = batch(scene, new T.BoxGeometry(), matte(0xffffff));
  const shade = contacts(scene);
  landscape(scene, boxes.add, shade.add);
  ribbon(scene, width + 5, .01, matte(0xd4bd99, texture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = "#e3dece";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#67554955";
    for (let i = 0; i < 5000; i++) ctx.fillRect(random()*w, random()*h, 1, 1);
  })), matte(0xd4bd99));
  const asphalt = surface(false);
  ribbon(scene, width, .02, matte(0xffffff, roadPaint(asphalt.image)), matte(0xffffff, asphalt));
  const gates = markings(scene, boxes.add, shade.add);
  boxes.flush();
  shade.flush(false);
  return { gates, sun };
}
