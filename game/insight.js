import cfg from './config.json' with { type: 'json' };
import { sense } from './brain.js';
import { WHEELS } from './car.js';
import { readings, strongest } from './senses.js';

const blue = '#59cbff', orange = '#ffad55', pale = '#dbe7f2', muted = '#9cafc2';
const ink = (v) => v < 0 ? orange : blue;

export function createInsight() {
  const canvas = document.querySelector('#insight canvas');
  const toggle = document.getElementById('collapse');
  toggle.onclick = () => {
    canvas.hidden = !canvas.hidden;
    shown = null;
    next = 0;
    toggle.setAttribute('aria-expanded', String(!canvas.hidden));
    toggle.textContent = canvas.hidden ? '+ What the car sees' : '− What the car sees';
    toggle.blur();
  };
  const c = canvas.getContext('2d');
  c.scale(2, 2);
  function rect(x, y, w, h, color) {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  }
  function label(text, x, y, color = pale, align = 'left') {
    c.fillStyle = color;
    c.font = '12px system-ui';
    c.textAlign = align;
    c.fillText(text, x, y);
  }
  function line(x, y, u, v, color, width = 1) {
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(u, v);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }
  function dot(x, y, r, color) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y, r, 0, 2*Math.PI);
    c.fill();
  }
  function fan(rays) {
    for (const r of [.5, 1]) {
      c.beginPath();
      c.arc(130, 120, 109*r, Math.PI, 2*Math.PI);
      c.strokeStyle = '#334354';
      c.stroke();
    }
    for (const ray of rays) {
      const x = 130 + 109*ray.x, y = 120 + 109*ray.y;
      const color = ray.height ? 'hsl(' + (95 - 80*ray.height) + ' 96% 65%)' : blue;
      line(130, 120, x, y, color, 2);
      dot(x, y, 3, color);
    }
    rect(126, 117, 8, 14, pale);
    label(cfg.evolve.rayRange + ' m', 10, 20, muted);
    label('Ray hit height', 10, 144, muted);
    label('Clear', 111, 144, blue);
    label('Low', 166, 144, '#fbe850');
    label('High', 218, 144, '#ff8648');
  }
  function bars(rows) {
    rows.forEach(({ name, signed, fill, value }, i) => {
      const y = 160 + i*16;
      label(name, 10, y);
      rect(113, y-8, 89, 6, '#334354');
      const mid = signed ? 44.5 : 0;
      rect(113 + mid, y-8, fill*(89-mid), 6, ink(value));
      if (signed) rect(157, y-10, 1, 10, muted);
      label(value.toFixed(2), 250, y, ink(value), 'right');
    });
  }

  function network(pass, genome) {
    label('Network', 10, 375);
    if (!pass) {
      label('Idle · manual control', 250, 375, muted, 'right');
      return;
    }
    const { inputs, hidden, outputs } = pass;
    label(inputs.length + ' → ' + hidden.length + ' → ' + outputs.length, 76, 375, muted);
    label('− negative', 147, 375, orange);
    label('+ pos', 250, 375, blue, 'right');
    const y = (layer, i) => 386 + 124*i/(layer.length-1);
    function links(a, b, x, end, offset, limit) {
      const lines = strongest(genome, offset, a, b.length, limit);
      for (const { from, to, strength } of lines) {
        const power = Math.abs(strength / lines[0].strength);
        c.globalAlpha = .18 + .58*power;
        line(x, y(a, from), end, y(b, to), ink(strength), .5 + power);
      }
      c.globalAlpha = 1;
    }
    links(inputs, hidden, 14, 106, 0, cfg.insight.inputLines);
    links(hidden, outputs, 106, 196, (inputs.length+1)*hidden.length, cfg.insight.outputLines);
    function nodes(layer, x, radius) {
      layer.forEach((v, i) => {
        dot(x, y(layer, i), radius, '#405065');
        c.globalAlpha = Math.min(1, Math.abs(v));
        dot(x, y(layer, i), radius, ink(v));
        c.globalAlpha = 1;
      });
    }
    nodes(inputs, 14, 1.8);
    nodes(hidden, 106, 5);
    nodes(outputs, 196, 6);
    ['Drive', 'Steer', 'Rear', 'FL', 'FR', 'RL', 'RR', 'Slide', 'Yaw'].forEach((name, i) =>
      label(name, 210, y(outputs, i)+4));
  }

  function controls(input, car, top) {
    c.save();
    c.translate(0, top);
    rect(37, 8, 40, 72, '#61758a');
    rect(42, 22, 30, 32, '#182638');
    label('▲', 57, 36, pale, 'center');
    function jet(x, y, v) {
      rect(x-14, y, 28, 23, '#334354');
      rect(x-14, y+23, 28, -23*v, '#b65110');
      label(Math.round(100*v), x, y+16, 'white', 'center');
    }
    WHEELS.forEach(({ side, end }, i) => jet(57-34*side, 33-24*end, car.wheelBoost[i]));
    jet(57, 75, car.rearBoost);
    // Side boosters: a bar outside each wheel, filling away from the car.
    WHEELS.forEach(({ side, end }, i) => {
      const x = 57 - 53*side, y = 33 - 24*end;
      rect(x-3, y, 6, 23, '#334354');
      rect(x-3, y+23, 6, -23*car.sideBoost[i], '#b65110');
    });
    label('Boosters %', 57, 113, muted, 'center');
    const { throttle, steer, pitch, roll } = input;
    label(throttle > 0 ? 'Throttle' : throttle < 0 ? 'Brake / reverse' : 'Coasting', 118, 22);
    label('Steer  ' + (steer > 0 ? 'L' : steer < 0 ? 'R' : '·') + '  ' + Math.round(Math.abs(steer)*100) + '%', 118, 44);
    rect(118, 52, 124, 6, '#334354');
    rect(180, 52, -62*steer, 6, ink(steer));
    rect(179, 50, 2, 10, pale);
    label('Nose  ' + (pitch ? pitch > 0 ? 'down' : 'up' : '—'), 118, 82, muted);
    label('Roll    ' + (roll ? roll > 0 ? 'right' : 'left' : '—'), 118, 102, muted);
    c.restore();
  }

  let next = 0, shown;
  return (now, car, input, pass, genome) => {
    if (canvas.hidden || (pass ? shown === pass : !shown && now < next)) return;
    shown = pass;
    next = now + 1000/cfg.insight.hz;
    const { rays, bars: rows } = readings(pass?.inputs ?? sense(car, cfg), cfg);
    c.clearRect(0, 0, 260, 648);
    fan(rays);
    bars(rows);
    network(pass, genome);
    controls(input, car, pass ? 524 : 390);
    canvas.style.height = pass ? '648px' : '512px';
  };
}
