'use strict';

function createCelebrations(viewport, hub, layer, canvas, setting) {
  const preferenceKey = 'mindboard.celebrations';
  const levels = ['full', 'subtle', 'off'];
  const saved = read(preferenceKey);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const particles = celebrationCanvas(canvas);
  const hats = new Map();
  const showers = new Map();
  const bounces = new Map();
  const animationKeys = new WeakMap();
  const crown = celebrationOrnament('crown');
  layer.append(crown);
  let preference = levels.includes(saved) ? saved : null;
  let previous = null;
  let layout = new Map();
  let view = { x: 0, y: 0, scale: 1 };
  let grand = null;
  let frame = null;
  const fireworks = [1100, 1530, 1980, 2400, 2730];
  const mode = () => preference ?? (reduced.matches ? 'subtle' : 'full');
  const animated = () => mode() === 'full' && !reduced.matches;

  function bounce(node, event, now, golden = false) {
    if (!node) return;
    if (!event || now - event.at >= 520) {
      if (animationKeys.has(node)) {
        node.classList.remove('celebration-bounce', 'celebration-wave-bounce');
        animationKeys.delete(node);
      }
      return;
    }
    if (animationKeys.get(node) === event) return;
    const className = golden ? 'celebration-wave-bounce' : 'celebration-bounce';
    node.classList.remove('celebration-bounce', 'celebration-wave-bounce');
    node.style.setProperty('--celebration-delay', (event.at - now) + 'ms');
    node.classList.add(className);
    animationKeys.set(node, event);
  }

  function paintMotion(now) {
    bounce(hub, grand, now, true);
    bounce(crown, grand, now);
    for (const [id, event] of bounces) {
      bounce(layout.get(id)?.card, event, now, event.golden);
      bounce(hats.get(id), event, now);
      if (now - event.at >= 520) bounces.delete(id);
    }
  }

  function stopGrand() {
    if (!grand) return;
    particles.cancel(grand);
    grand = null;
    bounce(hub);
    bounce(crown);
    for (const [id, event] of bounces) {
      if (event.golden) stopBounce(id);
    }
  }

  function stopBounce(id) {
    bounces.delete(id);
    bounce(layout.get(id)?.card);
    bounce(hats.get(id));
  }

  function stop() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    stopGrand();
    showers.clear();
    for (const id of bounces.keys()) stopBounce(id);
    particles.clear();
  }

  function positionHats() {
    for (const [id, hat] of hats) {
      const group = layout.get(id);
      hat.hidden = !group;
      if (!group) continue;
      hat.style.left = group.x + group.width - 14 + 'px';
      hat.style.top = group.y + 'px';
    }
  }

  function decorate(state, animate) {
    const enabled = mode() !== 'off';
    crown.hidden = !enabled;
    hub.classList.toggle('celebration-gold', enabled && state.complete);
    crown.classList.toggle('celebration-static', !animate);
    crown.classList.toggle('celebration-up', enabled && state.complete);
    const newHats = [];
    for (const [id, complete] of state.groups) {
      let hat = hats.get(id);
      if (enabled && complete && !hat) {
        hat = celebrationOrnament('hat');
        hats.set(id, hat);
        layer.append(hat);
        newHats.push(hat);
      }
    }
    positionHats();
    // Give new ornaments a painted starting position before driving their entrance transition.
    if (animate && newHats.length) layer.getBoundingClientRect();
    for (const [id, hat] of hats) {
      if (!enabled || !state.groups.has(id)) {
        hat.remove();
        hats.delete(id);
      } else {
        hat.classList.toggle('celebration-static', !animate);
        hat.classList.toggle('celebration-up', state.groups.get(id));
      }
    }
  }

  function snapshot(board) {
    const groups = new Map();
    let hasTasks = false;
    let allDone = true;
    for (const group of board.groups) {
      const nonempty = group.tasks.length > 0;
      const complete = nonempty && group.tasks.every(task => task.done);
      groups.set(group.id, complete);
      hasTasks ||= nonempty;
      if (nonempty && !complete) allDone = false;
    }
    return { groups, complete: hasTasks && allDone };
  }

  function onscreen(group, width, height) {
    if (!group) return false;
    const x = view.x + group.x * view.scale;
    const y = view.y + group.y * view.scale;
    return x < width && x + group.width * view.scale > 0 && y < height && y + group.height * view.scale > 0;
  }

  function groupBurst(id, run, now, count) {
    for (const corner of [0, 1]) {
      particles.add(run, now, { group: id, x: corner, y: 4 }, () => ({
        vx: (corner ? 1 : -1) * celebrationRandom(22, 100),
        vy: celebrationRandom(-145, -45), gravity: 185, life: celebrationRandom(.65, 1.05)
      }), count);
    }
  }

  function groupRain(id, run, now) {
    particles.add(run, now, { group: id, x: celebrationRandom(.08, .92), y: 3, clip: true }, () => ({
      vx: celebrationRandom(-19, 19), vy: celebrationRandom(31, 94), gravity: 45,
      life: celebrationRandom(.35, .63)
    }), 2);
  }

  function firework(run, now, index) {
    const width = viewport.clientWidth;
    const height = viewport.clientHeight;
    const candidates = [...layout.values()].filter(group => onscreen(group, width, height));
    const group = candidates[Math.floor(index * candidates.length / fireworks.length)];
    const edgeX = group ? view.x + (group.x + group.width * (index % 2 ? .82 : .18)) * view.scale : 0;
    const edgeY = group ? view.y + group.y * view.scale - 30 : 0;
    const screenX = Math.max(26, Math.min(width - 26, edgeX || width * (index % 2 ? .72 : .28)));
    const screenY = edgeY > 26 ? edgeY : height * (.26 + (index % 3) * .17);
    particles.add(run, now, { x: (screenX - view.x) / view.scale, y: (screenY - view.y) / view.scale }, () => {
      const angle = celebrationRandom(0, Math.PI * 2);
      const speed = celebrationRandom(38, 110) / Math.max(.45, view.scale);
      return {
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, gravity: 76,
        life: celebrationRandom(.42, .72), spark: true
      };
    }, 22);
  }

  function grandRain(run, now, age, first) {
    const count = first ? 24 : Math.max(1, Math.round(7 * (1 - (age - 1000) / 3300)));
    for (let i = 0; i < count; i++) {
      particles.add(run, now, {
        screen: true, x: celebrationRandom(0, viewport.clientWidth),
        y: first ? celebrationRandom(0, viewport.clientHeight * .65) : -8
      }, () => ({
        vx: celebrationRandom(-30, 30), vy: celebrationRandom(62, 175), gravity: 38,
        life: celebrationRandom(.55, Math.min(1.45, (5000 - age) / 1000))
      }), 1);
    }
  }

  function wave(context, run, now) {
    const progress = (now - run.at - 500) / 1000;
    if (progress < 0 || progress > 1 || !context) return;
    context.save();
    const radius = (60 + progress * 560) * view.scale;
    context.beginPath();
    context.arc(view.x, view.y, radius, 0, Math.PI * 2);
    context.strokeStyle = '#F4CC70';
    context.globalAlpha = .35 * (1 - progress);
    context.lineWidth = Math.max(1, 8 * view.scale * (1 - progress));
    context.stroke();
    context.restore();
  }

  function alongLink(context, group, portion) {
    const x = group.x + group.width / 2;
    const y = group.y + group.height / 2;
    context.beginPath();
    for (let i = 0; i <= 4; i++) {
      const t = Math.max(0, portion - .15 + i * .0375);
      const inverse = 1 - t;
      const cx = x * (.5 * 3 * t * inverse + t ** 3);
      const cy = y * (3 * inverse * t ** 2 + t ** 3);
      const method = i ? 'lineTo' : 'moveTo';
      context[method](view.x + cx * view.scale, view.y + cy * view.scale);
    }
    context.lineCap = 'round';
    context.strokeStyle = '#F4CC70';
    context.lineWidth = 6;
    context.globalAlpha = .38;
    context.stroke();
    context.strokeStyle = '#fff0bd';
    context.lineWidth = 2.3;
    context.globalAlpha = .92;
    context.stroke();
  }

  function tick(now) {
    frame = null;
    const width = viewport.clientWidth;
    const height = viewport.clientHeight;
    const context = particles.begin(width, height);
    for (const [id, run] of showers) {
      if (now - run.at >= 3000) {
        particles.cancel(run);
        showers.delete(id);
      } else if (onscreen(layout.get(id), width, height)) {
        if (!run.burst) {
          groupBurst(id, run, now, run.count);
          run.burst = true;
        }
        if (now >= run.nextRain && now - run.at < 2390) {
          groupRain(id, run, now);
          run.nextRain = now + 145;
        }
      }
    }
    if (grand) {
      const age = now - grand.at;
      if (age >= 5000) {
        stopGrand();
      } else {
        wave(context, grand, now);
        if (age >= 500 && age <= 1700) {
          context?.save();
          for (const [id, arrival] of grand.arrivals) {
            if (!previous.groups.has(id)) continue;
            const group = layout.get(id);
            if (age < arrival && group && context) alongLink(context, group, (age - 500) / (arrival - 500));
            if (age >= arrival && !grand.hits.has(id)) {
              grand.hits.add(id);
              bounces.set(id, { at: grand.at + arrival, golden: true });
            }
          }
          context?.restore();
        }
        const launch = fireworks.findIndex((time, index) => time <= age && index >= grand.fireworks);
        if (launch >= 0 && age - fireworks[launch] < 500) firework(grand, now, launch);
        if (launch >= 0) grand.fireworks = launch + 1;
        if (age >= 1000 && age < 4350 && now >= grand.nextRain) {
          grandRain(grand, now, age, grand.nextRain === 0);
          grand.nextRain = now + 105;
        }
      }
    }
    paintMotion(now);
    particles.draw(now, view, layout);
    if (grand || showers.size || bounces.size) schedule();
    else particles.clear();
  }

  function schedule() {
    if (frame === null) frame = requestAnimationFrame(tick);
  }

  function update(board, quiet = false) {
    const state = snapshot(board);
    const now = performance.now();
    let cancelled = false;
    for (const [id, run] of showers) {
      if (state.groups.get(id)) continue;
      showers.delete(id);
      particles.cancel(run);
      stopBounce(id);
      cancelled = true;
    }
    if (grand && !state.complete) {
      stopGrand();
      cancelled = true;
    }
    for (const id of bounces.keys()) {
      if (!state.groups.has(id)) stopBounce(id);
    }
    const before = previous;
    previous = state;
    // Leave running ornament transitions alone on ordinary sync acknowledgements.
    const changed = !before || before.complete !== state.complete || before.groups.size !== state.groups.size ||
      [...state.groups].some(([id, complete]) => before.groups.get(id) !== complete);
    if (changed) decorate(state, Boolean(before) && !quiet && !reduced.matches);
    if (!quiet && before && animated() && !document.hidden) {
      const grandStarting = !before.complete && state.complete;
      if (grandStarting) {
        stop();
        const arrivals = new Map([...state.groups.keys()].map(id => {
          const group = layout.get(id);
          const length = group ? Math.hypot(group.x + group.width / 2, group.y + group.height / 2) : 0;
          return [id, 950 + Math.min(550, length * .5)];
        }));
        grand = { at: now, arrivals, hits: new Set(), fireworks: 0, nextRain: 0 };
      }
      if (!grand || grandStarting) {
        const completed = [...state.groups].filter(([id, done]) => done && before.groups.get(id) === false);
        const budget = grand ? 32 : 72;
        const count = Math.max(1, Math.min(grand ? 5 : 10, Math.floor(budget / Math.max(1, completed.length))));
        for (const [id] of completed) {
          const run = { at: now, nextRain: now, count, burst: false };
          showers.set(id, run);
          if (!grand) bounces.set(id, run);
        }
      }
    }
    if (cancelled) {
      particles.hide();
      if (!grand && !showers.size && !bounces.size) stop();
    }
    paintMotion(now);
    if (grand || showers.size || bounces.size) schedule();
  }

  function clear() {
    stop();
    previous = null;
    for (const hat of hats.values()) hat.remove();
    hats.clear();
    crown.classList.add('celebration-static');
    crown.classList.remove('celebration-up');
    hub.classList.remove('celebration-gold');
  }

  function refreshPreference() {
    setting.value = mode();
    stop();
    if (previous) decorate(previous, false);
  }
  refreshPreference();
  setting.addEventListener('change', () => {
    if (!levels.includes(setting.value)) return;
    preference = setting.value;
    write(preferenceKey, preference);
    refreshPreference();
  });
  reduced.addEventListener('change', refreshPreference);
  window.addEventListener('pagehide', stop);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });

  return {
    update, clear, stop,
    layout(groups) {
      layout = groups;
      positionHats();
      if (grand || bounces.size) paintMotion(performance.now());
    },
    view(x, y, scale) { view = { x, y, scale }; }
  };
}
