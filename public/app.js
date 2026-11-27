'use strict';

const $ = id => document.getElementById(id);
function read(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}
function write(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
    return true;
  } catch {
    return false;
  }
}
function removeStored(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage can be blocked while a board is open.
  }
}
let room = new URLSearchParams(location.hash.slice(1)).get('board');
if (room && !/^[a-f0-9]{64}$/.test(room)) room = null;
const localKey = 'mindboard.local.v1',
  roomPrefix = 'mindboard.room.',
  roomKey = (key = room) => roomPrefix + key;
let cache = room ? read(roomKey()) : read(localKey);
let board;
try {
  board = cache ? normalize(room ? cache.base ?? cache.board : cache) : room ? blank() : sample();
} catch {
  board = room ? blank() : sample();
  cache = null;
}
let base = board;
let rev = room && Number.isInteger(cache?.rev) ? cache.rev : null;
let initialized = !room || rev !== null,
  needsRender = false,
  drag = null,
  panDrag = null,
  scale = 1,
  pan = {
    x: 0,
    y: 0
  },
  toastTimer;
function status(text, cls = '') {
  $('statusText').textContent = text;
  $('statusDot').className = 'dot ' + cls;
}
function notify(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').hidden = true, 4500);
}
function commit(change, focus, renderNow = true, before = readChange(board, change)) {
  if (!initialized || creating) return false;
  const next = apply(clone(board), change);
  if (!fitsBoard(next)) {
    notify('This board has reached the 1 MB size limit.');
    return false;
  }
  board = next;
  if (room) {
    queueChange(change, before);
    sync();
  } else {
    const stored = write(localKey, board);
    status(stored ? 'Saved on this device' : 'Browser storage unavailable', stored ? 'good' : 'warn');
  }
  if (renderNow) render(focus);
  return true;
}
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
function button(text, label, cb, cls = 'iconbtn') {
  const b = el('button', cls, text);
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.title = label;
  b.addEventListener('click', cb);
  return b;
}
function editor(value, label, limit, onchange) {
  const input = el('input');
  input.type = 'text';
  input.value = value;
  input.maxLength = limit;
  input.setAttribute('aria-label', label);
  input.addEventListener('change', () => {
    const v = input.value.trim() || value;
    if (v !== value) {
      if (onchange(v, value)) value = v;
    }
    input.value = value;
  });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      input.blur();
    }
    if (e.key === 'Escape') {
      input.value = value;
      input.blur();
    }
  });
  return input;
}
function totals(tasks) {
  const done = tasks.filter(t => t.done).length,
    n = tasks.length;
  return {
    done,
    n,
    p: n ? Math.round(done / n * 100) : 0,
    complete: n > 0 && done === n
  };
}
function updateHub() {
  const t = totals(board.groups.flatMap(g => g.tasks));
  if (document.activeElement !== $('projectName')) {
    $('projectName').value = $('projectName').defaultValue = board.title;
  }
  $('totalPercent').textContent = t.p + '%';
  $('totalCount').textContent = `${t.done} of ${t.n} tasks completed · ${board.groups.length} groups`;
  $('totalFill').style.width = t.p + '%';
  $('totalFill').style.background = t.complete ? '#278568' : '#5576c7';
  $('hub').classList.toggle('finished', t.complete);
}
const projectName = $('projectName');
projectName.addEventListener('change', () => {
  const before = projectName.defaultValue;
  const text = projectName.value.trim() || before;
  if (text !== before && commit({
    type: 'title',
    text
  }, null, false, before)) projectName.defaultValue = text;
  projectName.value = projectName.defaultValue;
});
projectName.addEventListener('keydown', e => {
  if (e.key === 'Enter') e.target.blur();
  if (e.key === 'Escape') {
    e.target.value = e.target.defaultValue;
    e.target.blur();
  }
});
function render(focus) {
  const active = document.activeElement;
  const focused = focus || active?.dataset?.focus;
  const draft = active?.dataset?.draft === 'true' ? active.value : null;
  const selection = active?.selectionStart;
  const list = $('groups');
  list.replaceChildren();
  updateHub();
  for (const g of board.groups) {
    const t = totals(g.tasks),
      card = el('section', 'group' + (t.complete ? ' complete' : ''));
    card.dataset.group = g.id;
    card.style.left = g.x + 'px';
    card.style.top = g.y + 'px';
    card.style.setProperty('--group', t.complete ? '#41947d' : colors[g.color]);
    card.append(el('div', 'stripe'));
    const head = el('div', 'head');
    const handle = el('span', 'handle', '⠿');
    handle.title = 'Drag group';
    handle.setAttribute('aria-hidden', 'true');
    head.append(handle);
    const title = editor(g.title, 'Group title', 100, (text, before) => {
      if (!commit({
        type: 'groupTitle',
        g: g.id,
        text
      }, null, false, before)) return false;
      g.title = text;
      card.querySelector('.add-task input')?.setAttribute('aria-label', 'New sub-task in ' + text);
      const del = head.querySelector('button');
      if (del) {
        del.title = 'Delete group ' + text;
        del.setAttribute('aria-label', del.title);
      }
      return true;
    });
    title.dataset.focus = 'title-' + g.id;
    head.append(title, button('×', 'Delete group ' + g.title, () => {
      if (confirm(`Delete “${g.title}” and its ${g.tasks.length} tasks?`)) commit({
        type: 'removeGroup',
        g: g.id
      }, null, true, g);
    }));
    head.addEventListener('pointerdown', e => {
      if (e.target.closest('input,button')) return;
      startDrag(e, g, card);
    });
    card.append(head);
    const meta = el('div', 'group-meta'),
      mr = el('div', 'meta-row');
    mr.append(el('span', '', t.complete ? '✓ Completed' : `${t.done} / ${t.n} tasks`), el('strong', '', t.p + '%'));
    const track = el('div', 'track'),
      fill = el('div', 'fill');
    fill.style.width = t.p + '%';
    track.append(fill);
    meta.append(mr, track);
    card.append(meta);
    const tasks = el('div', 'tasks');
    if (!g.tasks.length) tasks.append(el('div', 'empty', 'No tasks yet. Add one below.'));
    for (const task of g.tasks) {
      const row = el('div', 'task' + (task.done ? ' done' : '')),
        check = el('input');
      check.type = 'checkbox';
      check.checked = task.done;
      check.setAttribute('aria-label', 'Complete ' + task.text);
      check.dataset.focus = 'check-' + task.id;
      check.addEventListener('change', () => {
        if (!commit({ type: 'done', g: g.id, t: task.id, done: check.checked }, null, true, task.done)) {
          check.checked = task.done;
        }
      });
      const txt = editor(task.text, 'Task text', 300, (text, before) => {
        if (!commit({
          type: 'taskText',
          g: g.id,
          t: task.id,
          text
        }, null, false, before)) return false;
        task.text = text;
        check.setAttribute('aria-label', 'Complete ' + text);
        const del = row.querySelector('button');
        if (del) {
          del.title = 'Delete task ' + text;
          del.setAttribute('aria-label', del.title);
        }
        return true;
      });
      txt.dataset.focus = 'task-' + task.id;
      row.append(check, txt, button('×', 'Delete task ' + task.text, () => commit({
        type: 'removeTask',
        g: g.id,
        t: task.id
      }, null, true, task)));
      tasks.append(row);
    }
    card.append(tasks);
    const form = el('form', 'add-task'),
      inp = el('input');
    inp.type = 'text';
    inp.placeholder = 'Add sub-task…';
    inp.setAttribute('aria-label', 'New sub-task in ' + g.title);
    inp.maxLength = 300;
    inp.dataset.focus = 'add-' + g.id;
    inp.dataset.draft = 'true';
    const add = el('button', '', '＋ Add');
    add.type = 'submit';
    form.append(inp, add);
    form.addEventListener('submit', e => {
      e.preventDefault();
      const text = inp.value.trim();
      if (!text) return;
      if (g.tasks.length >= 300) return notify('This group has reached the 300-task limit.');
      commit({
        type: 'addTask',
        g: g.id,
        task: makeTask(text)
      }, 'add-' + g.id);
    });
    card.append(form);
    list.append(card);
  }
  drawLinks();
  if (focused) {
    const target = [...list.querySelectorAll('[data-focus]')].find(n => n.dataset.focus === focused);
    if (target) {
      if (draft !== null && !focus && target.dataset.draft === 'true') target.value = draft;
      target.focus({
        preventScroll: true
      });
      if (typeof selection === 'number' && target.type === 'text') try {
        target.setSelectionRange(selection, selection);
      } catch {}
    }
  }
  needsRender = false;
}
function drawLinks() {
  const svg = $('links');
  svg.replaceChildren();
  for (const card of $('groups').children) {
    const g = board.groups.find(x => x.id === card.dataset.group);
    if (!g) continue;
    const x = parseFloat(card.style.left) + card.offsetWidth / 2,
      y = parseFloat(card.style.top) + card.offsetHeight / 2;
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', `M 0 0 C ${x * .5} 0, ${x * .5} ${y}, ${x} ${y}`);
    p.setAttribute('stroke', totals(g.tasks).complete ? '#85bda0' : colors[g.color]);
    p.setAttribute('stroke-opacity', '.55');
    p.setAttribute('stroke-width', '2');
    p.setAttribute('fill', 'none');
    svg.append(p);
  }
}
function transform() {
  const vp = $('viewport');
  $('world').style.transform = `translate(${vp.clientWidth / 2 + pan.x}px,${vp.clientHeight / 2 + pan.y}px) scale(${scale})`;
  $('zoom').textContent = Math.round(scale * 100) + '%';
  $('viewport').style.backgroundSize = `${22 * scale}px ${22 * scale}px`;
  $('viewport').style.backgroundPosition = `${vp.clientWidth / 2 + pan.x}px ${vp.clientHeight / 2 + pan.y}px`;
}
function fit() {
  let l = -115,
    r = 115,
    t = -81,
    b = 81;
  for (const c of $('groups').children) {
    const x = parseFloat(c.style.left),
      y = parseFloat(c.style.top);
    l = Math.min(l, x);
    r = Math.max(r, x + c.offsetWidth);
    t = Math.min(t, y);
    b = Math.max(b, y + c.offsetHeight);
  }
  const vp = $('viewport');
  scale = Math.max(.12, Math.min(1.15, (vp.clientWidth - 56) / (r - l), (vp.clientHeight - 110) / (b - t)));
  pan = {
    x: -(l + r) / 2 * scale,
    y: -(t + b) / 2 * scale - 12
  };
  transform();
}
function zoom(f, cx, cy) {
  const vp = $('viewport'),
    rect = vp.getBoundingClientRect(),
    x = cx === undefined ? 0 : cx - rect.left - vp.clientWidth / 2,
    y = cy === undefined ? 0 : cy - rect.top - vp.clientHeight / 2;
  const next = Math.max(.12, Math.min(2.3, scale * f));
  pan = {
    x: x - (x - pan.x) * next / scale,
    y: y - (y - pan.y) * next / scale
  };
  scale = next;
  transform();
}
function startDrag(e, g, card) {
  if (e.button !== 0 || drag || !initialized || creating) return;
  e.preventDefault();
  e.stopPropagation();
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
  const current = [...$('groups').children].find(x => x.dataset.group === g.id);
  if (!current) return;
  card = current;
  drag = {
    g: g.id,
    card,
    startX: e.clientX,
    startY: e.clientY,
    x: g.x,
    y: g.y,
    pid: e.pointerId
  };
  card.classList.add('dragging');
  $('viewport').setPointerCapture(e.pointerId);
}
const vp = $('viewport');
vp.addEventListener('pointerdown', e => {
  if (e.button !== 0 || e.target.closest('.group,.hub,.tools,.blocking,.toast')) return;
  e.preventDefault();
  panDrag = {
    pid: e.pointerId,
    x: e.clientX,
    y: e.clientY,
    px: pan.x,
    py: pan.y
  };
  vp.setPointerCapture(e.pointerId);
  vp.classList.add('panning');
});
vp.addEventListener('pointermove', e => {
  if (drag && e.pointerId === drag.pid) {
    const x = drag.x + (e.clientX - drag.startX) / scale,
      y = drag.y + (e.clientY - drag.startY) / scale;
    drag.card.style.left = Math.max(-12000, Math.min(12000, x)) + 'px';
    drag.card.style.top = Math.max(-12000, Math.min(12000, y)) + 'px';
    drawLinks();
  } else if (panDrag && e.pointerId === panDrag.pid) {
    pan = {
      x: panDrag.px + e.clientX - panDrag.x,
      y: panDrag.py + e.clientY - panDrag.y
    };
    transform();
  }
});
function endPointer(e) {
  if (drag && e.pointerId === drag.pid) {
    const d = drag;
    drag = null;
    d.card.classList.remove('dragging');
    const x = Math.round(parseFloat(d.card.style.left)),
      y = Math.round(parseFloat(d.card.style.top));
    if (e.type === 'pointerup' && (x !== d.x || y !== d.y) && commit({
      type: 'move',
      g: d.g,
      x,
      y
    }, null, true, [d.x, d.y])) return;
    render();
  }
  if (panDrag && e.pointerId === panDrag.pid) {
    panDrag = null;
    vp.classList.remove('panning');
  }
}
vp.addEventListener('pointerup', endPointer);
vp.addEventListener('pointercancel', endPointer);
vp.addEventListener('wheel', e => {
  e.preventDefault();
  zoom(Math.exp(-e.deltaY * .0014), e.clientX, e.clientY);
}, {
  passive: false
});
$('plus').onclick = () => zoom(1.2);
$('minus').onclick = () => zoom(1 / 1.2);
$('fit').onclick = fit;
window.addEventListener('resize', transform);
function newPosition() {
  const spots = [[-515, -325], [213, -325], [-515, 103], [213, 103], [-151, -390], [-151, 250], [-850, -325], [548, -325], [-850, 103], [548, 103]];
  for (let i = 0; i < 150; i++) {
    const [x, y] = spots[i] || [(-2 + (i - 10) % 5) * 335, -790 - Math.floor((i - 10) / 5) * 320];
    if (!board.groups.some(g => Math.abs(g.x - x) < 310 && Math.abs(g.y - y) < 230)) return {
      x,
      y
    };
  }
  return {
    x: 500,
    y: 500
  };
}
$('addGroup').onclick = () => {
  if (board.groups.length >= 150) return notify('This board has reached the 150-group limit.');
  const g = {
    id: id(),
    title: 'New group',
    color: board.groups.length % colors.length,
    ...newPosition(),
    tasks: []
  };
  if (!commit({
    type: 'addGroup',
    group: g
  }, 'title-' + g.id)) return;
  fit();
  const input = [...$('groups').querySelectorAll('input')].find(x => x.dataset.focus === 'title-' + g.id);
  input?.select();
};
$('export').onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(board)], {
    type: 'application/json'
  }));
  const a = el('a');
  a.href = url;
  a.download = 'mindboard-backup.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$('import').onclick = () => $('file').click();
$('file').onchange = async () => {
  const file = $('file').files[0];
  $('file').value = '';
  if (!file) return;
  try {
    if (file.size > 2000000) throw Error('File is too large');
    const imported = normalize(JSON.parse(await file.text()));
    if (confirm('Replace all groups and tasks on this board with the imported board?')) {
      if (commit({
        type: 'replace',
        board: imported
      })) fit();
    }
  } catch (e) {
    notify('Could not import: ' + e.message);
  }
};
