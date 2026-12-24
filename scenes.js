/* Calm animated backgrounds for the reader. Drawn on a small canvas, no downloads, no video files. */

const canvas = document.getElementById('scene');
const ctx = canvas ? canvas.getContext('2d') : null;
const NAMES = ['none', 'beach', 'plants', 'rain', 'fire', 'fireflies'];

let W = 300, H = 500, raf = 0, last = 0, t = 0, active = false, state = {};
let scene = localStorage.getItem('leaf.scene') || 'none';
if (!NAMES.includes(scene)) scene = 'none';

const rnd = (a, b) => a + Math.random() * (b - a);
const TAU = Math.PI * 2;

function init() {
  state = {};
  if (scene === 'plants') {
    state.fronds = Array.from({ length: 9 }, (_, i) => ({
      x: (i / 8) * W + rnd(-20, 20), len: H * rnd(0.35, 0.7), a: rnd(-0.5, 0.5), ph: rnd(0, TAU),
      sp: rnd(0.4, 0.9), n: Math.round(rnd(9, 13)), hue: rnd(100, 150), curve: rnd(-0.9, 0.9)
    }));
    state.dust = Array.from({ length: 30 }, () => ({ x: rnd(0, W), y: rnd(0, H), r: rnd(0.6, 1.8), s: rnd(2, 8), ph: rnd(0, TAU) }));
  } else if (scene === 'rain') {
    state.drops = Array.from({ length: 140 }, () => ({ x: rnd(0, W), y: rnd(0, H), l: rnd(8, 22), s: rnd(260, 520) }));
    state.bokeh = Array.from({ length: 9 }, () => ({ x: rnd(0, W), y: rnd(0, H * 0.7), r: rnd(14, 38), h: rnd(20, 50), ph: rnd(0, TAU) }));
  } else if (scene === 'fire') {
    state.p = [];
  } else if (scene === 'fireflies') {
    state.f = Array.from({ length: 34 }, () => ({
      x: rnd(0, W), y: rnd(H * 0.3, H * 0.9), ax: rnd(10, 40), ay: rnd(8, 30), sx: rnd(0.2, 0.6), sy: rnd(0.2, 0.6), p: rnd(0.8, 2), ph: rnd(0, TAU)
    }));
    state.trees = Array.from({ length: 11 }, (_, i) => ({ x: (i / 10) * W + rnd(-10, 10), w: rnd(14, 34), h: rnd(0.25, 0.6) * H }));
  }
}

function resize() {
  if (!canvas) return;
  W = canvas.width = Math.max(200, Math.round(innerWidth * 0.5));
  H = canvas.height = Math.max(300, Math.round(innerHeight * 0.5));
  init();
}

/* ---------- scenes ---------- */
function beach(c) {
  const hz = H * 0.5;
  let g = c.createLinearGradient(0, 0, 0, hz);
  g.addColorStop(0, '#1d2b4f'); g.addColorStop(0.6, '#c9706a'); g.addColorStop(1, '#f2b27a');
  c.fillStyle = g; c.fillRect(0, 0, W, hz + 2);
  const sx = W * 0.62, sy = hz - 6;
  g = c.createRadialGradient(sx, sy, 2, sx, sy, W * 0.5);
  g.addColorStop(0, 'rgba(255,232,180,.95)'); g.addColorStop(0.15, 'rgba(255,190,120,.55)'); g.addColorStop(1, 'rgba(255,150,100,0)');
  c.fillStyle = g; c.fillRect(0, 0, W, hz + 2);
  c.fillStyle = '#ffe9b8'; c.beginPath(); c.arc(sx, sy, W * 0.07, 0, TAU); c.fill();
  g = c.createLinearGradient(0, hz, 0, H);
  g.addColorStop(0, '#d08a78'); g.addColorStop(0.2, '#2f6f85'); g.addColorStop(1, '#0f2b3a');
  c.fillStyle = g; c.fillRect(0, hz, W, H - hz);
  for (let i = 0; i < 26; i++) {
    const gx = sx + Math.sin(i * 12.9 + t * 0.7) * W * 0.14 * (0.3 + (i % 5) / 5);
    const gy = hz + 4 + (i / 26) * (H - hz) * 0.5;
    c.fillStyle = `rgba(255,225,170,${0.12 + 0.18 * Math.abs(Math.sin(t * 1.3 + i))})`;
    c.fillRect(gx, gy, 10 + (i % 4) * 6, 1.4);
  }
  for (let i = 0; i < 5; i++) {
    const y0 = hz + (H - hz) * (0.12 + i * 0.16);
    const amp = 3 + i * 3, sp = 0.5 + i * 0.15;
    c.beginPath(); c.moveTo(0, H);
    for (let x = 0; x <= W; x += 6) {
      c.lineTo(x, y0 + Math.sin((x * 0.02) / (1 + i * 0.3) + t * sp + i) * amp + Math.sin(x * 0.007 + t * 0.3 + i * 2) * amp * 0.6);
    }
    c.lineTo(W, H); c.closePath();
    c.fillStyle = `rgba(${20 + i * 20},${70 + i * 18},${95 + i * 14},0.35)`; c.fill();
    c.strokeStyle = 'rgba(255,255,255,.18)'; c.lineWidth = 1.2; c.stroke();
  }
  const sandY = H * 0.9;
  c.beginPath(); c.moveTo(0, H);
  for (let x = 0; x <= W; x += 6) c.lineTo(x, sandY + Math.sin(x * 0.015 + t * 0.6) * 4);
  c.lineTo(W, H); c.closePath();
  g = c.createLinearGradient(0, sandY, 0, H);
  g.addColorStop(0, '#e5c79a'); g.addColorStop(1, '#b99468');
  c.fillStyle = g; c.fill();
}

function leaf(c, x, y, ang, size, fill) {
  c.save(); c.translate(x, y); c.rotate(ang);
  c.beginPath(); c.moveTo(0, 0);
  c.quadraticCurveTo(size * 0.5, -size * 0.38, size, 0);
  c.quadraticCurveTo(size * 0.5, size * 0.38, 0, 0);
  c.fillStyle = fill; c.fill(); c.restore();
}

function plants(c) {
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0d1a12'); g.addColorStop(1, '#22402b');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  for (let i = 0; i < 3; i++) {
    c.fillStyle = `rgba(255,240,180,${0.035 + 0.02 * Math.sin(t * 0.4 + i)})`;
    c.beginPath();
    const x0 = W * (0.15 + i * 0.3);
    c.moveTo(x0, 0); c.lineTo(x0 + W * 0.12, 0); c.lineTo(x0 + W * 0.4, H); c.lineTo(x0 + W * 0.2, H);
    c.closePath(); c.fill();
  }
  for (const f of state.fronds) {
    let x = f.x, y = H, ang = -Math.PI / 2 + f.a;
    const seg = f.len / f.n;
    for (let k = 0; k < f.n; k++) {
      const k1 = k / f.n;
      ang += f.curve / f.n + Math.sin(t * f.sp + f.ph + k * 0.35) * 0.018;
      const nx = x + Math.cos(ang) * seg, ny = y + Math.sin(ang) * seg;
      c.strokeStyle = `hsla(${f.hue},35%,18%,.9)`; c.lineWidth = 2.2 * (1 - k1) + 0.6;
      c.beginPath(); c.moveTo(x, y); c.lineTo(nx, ny); c.stroke();
      const size = f.len * 0.2 * (1 - k1 * 0.55);
      const sway = Math.sin(t * f.sp * 1.4 + f.ph + k * 0.5) * 0.12;
      const fill = `hsla(${f.hue + k * 2},42%,${20 + k1 * 16}%,.92)`;
      leaf(c, nx, ny, ang - 0.95 + sway, size, fill);
      leaf(c, nx, ny, ang + 0.95 - sway, size, fill);
      x = nx; y = ny;
    }
  }
  for (const d of state.dust) {
    const px = (d.x + Math.sin(t * 0.3 + d.ph) * d.s) % W;
    const py = (d.y - t * 3 * (d.r / 1.8) + H * 10) % H;
    c.fillStyle = 'rgba(255,245,200,.35)';
    c.beginPath(); c.arc(px, py, d.r, 0, TAU); c.fill();
  }
}

function rain(c, dt) {
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0c141d'); g.addColorStop(1, '#1d2c3b');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  for (const b of state.bokeh) {
    const a = 0.08 + 0.05 * Math.sin(t * 0.6 + b.ph);
    const rg = c.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
    rg.addColorStop(0, `hsla(${b.h},90%,65%,${a * 2})`); rg.addColorStop(1, `hsla(${b.h},90%,60%,0)`);
    c.fillStyle = rg; c.beginPath(); c.arc(b.x, b.y, b.r, 0, TAU); c.fill();
  }
  c.strokeStyle = 'rgba(190,210,230,.35)'; c.lineWidth = 1;
  c.beginPath();
  for (const d of state.drops) {
    d.y += d.s * dt; d.x -= d.s * dt * 0.18;
    if (d.y > H) { d.y = -20; d.x = rnd(0, W + 40); }
    c.moveTo(d.x, d.y); c.lineTo(d.x + d.l * 0.18, d.y - d.l);
  }
  c.stroke();
}

function fire(c, dt) {
  let g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0e0705'); g.addColorStop(1, '#2a1208');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  g = c.createRadialGradient(W / 2, H, 4, W / 2, H, H * 0.75);
  g.addColorStop(0, 'rgba(255,120,30,.38)'); g.addColorStop(1, 'rgba(255,80,0,0)');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  const p = state.p;
  for (let i = 0; i < 4 && p.length < 170; i++) {
    p.push({ x: W / 2 + rnd(-W * 0.18, W * 0.18), y: H + 4, vx: rnd(-12, 12), vy: -rnd(40, 110) * (0.5 + Math.random()), life: 0, max: rnd(1.2, 2.4), r: rnd(10, 26) });
  }
  c.globalCompositeOperation = 'lighter';
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    q.life += dt; q.x += q.vx * dt + Math.sin(t * 3 + q.life * 5) * 0.4; q.y += q.vy * dt;
    if (q.life > q.max) { p.splice(i, 1); continue; }
    const k = 1 - q.life / q.max, r = q.r * (0.4 + k * 0.8);
    const rg = c.createRadialGradient(q.x, q.y, 0, q.x, q.y, r);
    rg.addColorStop(0, `rgba(255,${Math.round(150 + k * 90)},${Math.round(40 + k * 60)},${0.35 * k})`);
    rg.addColorStop(1, 'rgba(255,60,0,0)');
    c.fillStyle = rg; c.beginPath(); c.arc(q.x, q.y, r, 0, TAU); c.fill();
  }
  c.globalCompositeOperation = 'source-over';
}

function fireflies(c) {
  let g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#050f17'); g.addColorStop(1, '#0e2a28');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  g = c.createRadialGradient(W * 0.8, H * 0.15, 2, W * 0.8, H * 0.15, W * 0.4);
  g.addColorStop(0, 'rgba(230,240,255,.5)'); g.addColorStop(1, 'rgba(230,240,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  c.fillStyle = '#04090c';
  for (const tr of state.trees) {
    c.fillRect(tr.x - tr.w * 0.1, H - tr.h * 0.4, tr.w * 0.2, tr.h * 0.4);
    for (let k = 0; k < 3; k++) {
      const by = H - tr.h * (0.25 + k * 0.28), bw = tr.w * (1.6 - k * 0.35);
      c.beginPath(); c.moveTo(tr.x - bw, by); c.lineTo(tr.x, by - tr.h * 0.38); c.lineTo(tr.x + bw, by); c.closePath(); c.fill();
    }
  }
  c.globalCompositeOperation = 'lighter';
  for (const f of state.f) {
    const px = f.x + Math.sin(t * f.sx + f.ph) * f.ax, py = f.y + Math.cos(t * f.sy + f.ph) * f.ay;
    const a = 0.5 + 0.5 * Math.sin(t * f.p + f.ph);
    const rg = c.createRadialGradient(px, py, 0, px, py, 7);
    rg.addColorStop(0, `rgba(220,255,140,${a * 0.9})`); rg.addColorStop(1, 'rgba(220,255,140,0)');
    c.fillStyle = rg; c.beginPath(); c.arc(px, py, 7, 0, TAU); c.fill();
  }
  c.globalCompositeOperation = 'source-over';
}

const DRAW = { beach, plants, rain, fire, fireflies };

function frame(ts) {
  raf = requestAnimationFrame(frame);
  if (ts - last < 32) return;
  const dt = Math.min(0.1, (ts - last) / 1000);
  last = ts; t += dt;
  const fn = DRAW[scene];
  if (ctx && fn) { ctx.clearRect(0, 0, W, H); fn(ctx, dt); }
}

function sync() {
  const show = active && scene !== 'none';
  document.body.classList.toggle('scene-on', show);
  if (canvas) canvas.classList.toggle('on', show);
  const run = show && !document.hidden && !!ctx;
  if (run && !raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
  else if (!run && raf) { cancelAnimationFrame(raf); raf = 0; }
}

export function setScene(name) {
  scene = NAMES.includes(name) ? name : 'none';
  localStorage.setItem('leaf.scene', scene);
  init();
  sync();
}
export function setSceneActive(on) { active = !!on; sync(); }
export const getScene = () => scene;

window.addEventListener('resize', resize);
document.addEventListener('visibilitychange', sync);
resize();
