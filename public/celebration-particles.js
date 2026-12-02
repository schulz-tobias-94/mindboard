'use strict';

const celebrationColors = ['#B39DDB', '#F4CC70', '#F29DB5', '#86C9A5', '#8CB8E8', '#F2B590'];
const celebrationRandom = (min, max) => min + Math.random() * (max - min);

function celebrationCanvas(canvas) {
  const particles = [];
  let context;
  let width = 0;
  let height = 0;
  let pixelRatio = 1;

  function begin(w, h) {
    context ??= canvas.getContext('2d');
    if (!context) return null;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (w !== width || h !== height || ratio !== pixelRatio) {
      width = w;
      height = h;
      pixelRatio = ratio;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    canvas.hidden = false;
    return context;
  }

  function add(owner, now, origin, motion, count) {
    for (let i = 0; i < count && particles.length < 240; i++) {
      particles.push({
        owner, now, ...origin, ...motion(),
        color: celebrationColors[Math.floor(Math.random() * celebrationColors.length)],
        shape: Math.floor(Math.random() * 3),
        size: celebrationRandom(2, 5),
        spin: celebrationRandom(-4, 4)
      });
    }
  }

  function draw(now, view, groups) {
    if (!context) return;
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      const age = (now - p.now) / 1000;
      const group = p.group ? groups.get(p.group) : null;
      if (age >= p.life || (p.group && !group)) {
        particles.splice(i, 1);
        continue;
      }
      const dx = p.vx * age;
      const dy = p.vy * age + p.gravity * age ** 2 / 2;
      const scale = p.screen ? 1 : view.scale;
      const left = group ? view.x + group.x * scale : view.x;
      const top = group ? view.y + group.y * scale : view.y;
      const x = p.screen ? p.x + dx : left + ((group ? group.width * p.x : p.x) + dx) * scale;
      const y = p.screen ? p.y + dy : top + (p.y + dy) * scale;
      if (x < -20 || x > width + 20 || y < -20 || y > height + 20) continue;

      context.save();
      if (p.clip && group) {
        context.beginPath();
        if (context.roundRect) context.roundRect(left, top, group.width * scale, group.height * scale, 14 * scale);
        else context.rect(left, top, group.width * scale, group.height * scale);
        context.clip();
      }
      const fade = Math.min(1, (p.life - age) / .32);
      context.globalAlpha = fade * (p.spark ? .68 + .16 * Math.sin(age * 19 + p.spin) : .85);
      context.translate(x, y);
      context.rotate(p.spin * age);
      const size = p.size * Math.max(.5, Math.min(1.35, scale));
      context.fillStyle = p.color;
      context.strokeStyle = p.color;
      if (p.spark || p.shape === 0) {
        context.beginPath();
        context.arc(0, 0, size * (p.spark ? .47 : .6), 0, 2 * Math.PI);
        context.fill();
      } else if (p.shape === 1) {
        context.fillRect(-size, -size / 2, size * 2, size);
      } else {
        context.lineWidth = Math.max(1, size * .5);
        context.lineCap = 'round';
        context.beginPath();
        context.moveTo(-size, -size);
        context.quadraticCurveTo(size * 2, 0, 0, size);
        context.stroke();
      }
      context.restore();
    }
  }

  return {
    begin, add, draw,
    cancel(owner) {
      for (let i = particles.length - 1; i >= 0; i--) {
        if (particles[i].owner === owner) particles.splice(i, 1);
      }
    },
    hide() { canvas.hidden = true; },
    clear() {
      particles.length = 0;
      canvas.hidden = true;
      if (context) context.clearRect(0, 0, width, height);
    }
  };
}
