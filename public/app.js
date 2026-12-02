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
  const replaced = change.type === 'replace';
  if (replaced) celebrations.clear();
  celebrations.update(board, replaced);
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
const taskViewKey = () => (room ? roomKey() : localKey) + '.hideCompleted';
const savedHiddenGroups = read(taskViewKey());
const hiddenGroups = new Set(Array.isArray(savedHiddenGroups) ? savedHiddenGroups : []);
let taskDrag = null;
let cardResize = null;
const groupModes = new Map();
const expandedTasks = new Set();

function resizeGroup(group, width, focus) {
  const before = cardWidth(group.width);
  return width !== before && commit({ type: 'groupWidth', g: group.id, width }, focus, true, before);
}


function reorderTasks(group, visible, from, to, focus) {
  if (from === to) return false;
  const order = visible.map(task => task.id);
  const [id] = order.splice(from, 1);
  order.splice(to, 0, id);
  const visibleIds = new Set(order);
  const before = group.tasks.map(task => task.id);
  let index = 0;
  return commit({
    type: 'taskOrder',
    g: group.id,
    order: before.map(id => visibleIds.has(id) ? order[index++] : id)
  }, focus, true, before);
}

function taskDropIndex(event, drag) {
  const bounds = drag.list.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom) return null;
  const index = drag.rows.findIndex(row => {
    const rect = row.getBoundingClientRect();
    return event.clientY < rect.top + rect.height / 2;
  });
  return index < 0 ? drag.rows.length : index;
}

function markTaskDrop(event) {
  const d = taskDrag;
  const index = taskDropIndex(event, d);
  d.rows.forEach((row, i) => {
    row.classList.toggle('drop-before', i === index);
    row.classList.toggle('drop-after', i === d.rows.length - 1 && index === d.rows.length);
  });
}

function renderSubtasks(group, task, completionFocus) {
  const panel = el('div', 'subtasks');
  panel.id = 'subtasks-' + task.id;
  const subtasks = task.subtasks ?? [];
  const addFocus = 'subtask-add-' + task.id;
  for (const [index, child] of subtasks.entries()) {
    const row = el('div', 'task subtask' + (child.done ? ' done' : ''));
    const check = el('input');
    check.type = 'checkbox';
    check.checked = child.done;
    check.dataset.focus = 'subtask-check-' + child.id;
    check.setAttribute('aria-label', 'Complete subtask ' + child.text);
    check.addEventListener('change', () => {
      const completesParent = check.checked && subtasks.every(other => other === child || other.done);
      if (!commit({ type: 'subtaskDone', g: group.id, t: task.id, s: child.id, done: check.checked },
        completesParent ? completionFocus : check.dataset.focus, true, child.done)) check.checked = child.done;
    });
    const remove = button('×', 'Delete subtask ' + child.text, () => {
      const nearby = subtasks[index + 1] ?? subtasks[index - 1];
      const completesParent = subtasks.length > 1 && subtasks.every(other => other === child || other.done);
      commit({ type: 'removeSubtask', g: group.id, t: task.id, s: child.id },
        (completesParent && completionFocus) || (nearby ? 'subtask-check-' + nearby.id : addFocus),
        true, child);
    });
    const text = editor(child.text, 'Subtask text', 300, (text, before) => {
      if (!commit({ type: 'subtaskText', g: group.id, t: task.id, s: child.id, text }, null, false, before)) return false;
      child.text = text;
      check.setAttribute('aria-label', 'Complete subtask ' + text);
      remove.title = 'Delete subtask ' + text;
      remove.setAttribute('aria-label', remove.title);
      return true;
    });
    text.dataset.focus = 'subtask-text-' + child.id;
    row.append(check, text, remove);
    panel.append(row);
  }
  const form = el('form', 'add-task');
  const input = el('input');
  input.type = 'text';
  input.maxLength = 300;
  input.placeholder = 'Add subtask…';
  input.setAttribute('aria-label', 'New subtask for ' + task.text);
  input.dataset.focus = addFocus;
  input.dataset.draft = 'true';
  const add = el('button', '', '＋ Add');
  add.type = 'submit';
  form.append(input, add);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    if (subtasks.length >= 300) return notify('This task has reached the 300-subtask limit.');
    commit({ type: 'addSubtask', g: group.id, t: task.id, subtask: makeTask(text) }, addFocus);
  });
  panel.append(form);
  return panel;
}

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
    card.style.width = cardWidth(g.width) + 'px';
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
      card.querySelector('.add-task input')?.setAttribute('aria-label', 'New task in ' + text);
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
    const width = cardWidth(g.width);
    const resize = el('div', 'card-resize');
    resize.tabIndex = 0;
    resize.title = 'Resize group';
    resize.dataset.focus = 'resize-' + g.id;
    resize.setAttribute('role', 'separator');
    resize.setAttribute('aria-label', 'Resize ' + g.title);
    resize.setAttribute('aria-orientation', 'vertical');
    resize.setAttribute('aria-valuemin', minCardWidth);
    resize.setAttribute('aria-valuemax', maxCardWidth);
    resize.setAttribute('aria-valuenow', width);
    resize.addEventListener('keydown', event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      if (!cardResize) resizeGroup(g, cardWidth(width + (event.key === 'ArrowRight' ? 16 : -16)), resize.dataset.focus);
    });
    resize.addEventListener('pointerdown', event => {
      if (event.button !== 0 || cardResize || drag || taskDrag || panDrag || !initialized || creating) return;
      event.preventDefault();
      resize.focus({ preventScroll: true });
      cardResize = { pid: event.pointerId, group: g, card, resize, width, x: event.clientX, scale };
      vp.setPointerCapture(event.pointerId);
    });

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
    const mode = groupModes.get(g.id);
    const hidden = hiddenGroups.has(g.id);
    const visible = hidden ? g.tasks.filter(task => !task.done) : g.tasks;
    const toggle = button(hidden ? 'Show completed' : 'Hide completed',
      (hidden ? 'Show' : 'Hide') + ' completed tasks in ' + g.title, () => {
        if (hidden) hiddenGroups.delete(g.id);
        else hiddenGroups.add(g.id);
        write(taskViewKey(), [...hiddenGroups]);
        render(toggle.dataset.focus);
      }, 'task-filter');
    toggle.dataset.focus = 'filter-' + g.id;
    const controls = el('div', 'group-controls');
    controls.append(toggle);
    for (const [value, label] of [['reorder', 'Reorder'], ['urgency', 'Urgency']]) {
      const control = button(label, label + ' tasks in ' + g.title, () => {
        if (mode === value) groupModes.delete(g.id);
        else groupModes.set(g.id, value);
        render(control.dataset.focus);
      }, 'task-filter');
      control.dataset.focus = value + '-' + g.id;
      control.setAttribute('aria-pressed', mode === value);
      controls.append(control);
    }
    meta.append(controls);
    if (!visible.length) tasks.append(el('div', 'empty',
      g.tasks.length ? 'All tasks are completed and hidden.' : 'No tasks yet. Add one below.'));
    for (const [index, task] of visible.entries()) {
      const entry = el('div', 'task-entry');
      const subtasks = task.subtasks ?? [];
      const expanded = expandedTasks.has(task.id);
      const nearby = visible[index + 1] ?? visible[index - 1];
      const completionFocus = hidden ? nearby ? 'subtasks-' + nearby.id : toggle.dataset.focus : null;
      const row = el('div', 'task' + (task.done ? ' done' : '')),
        check = el('input');
      check.type = 'checkbox';
      check.checked = task.done;
      check.disabled = subtasks.length > 0;
      check.indeterminate = check.disabled && !task.done && subtasks.some(child => child.done);
      if (check.disabled) check.title = 'Completion follows the subtask checklist';
      check.setAttribute('aria-label', 'Complete ' + task.text);
      check.dataset.focus = 'check-' + task.id;
      check.addEventListener('change', () => {
        if (check.disabled) return;
        const focus = check.checked ? completionFocus : null;
        if (!commit({ type: 'done', g: g.id, t: task.id, done: check.checked }, focus, true, task.done)) {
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
      const level = taskUrgency(task.urgency);
      if (mode === 'urgency') {
        const select = el('select', 'task-urgency');
        select.dataset.focus = 'urgency-task-' + task.id;
        select.setAttribute('aria-label', 'Urgency of ' + task.text);
        for (const value of ['', '1', '2', '3', '4', '5']) {
          const option = el('option', '', value || 'Unrated');
          option.value = value;
          select.append(option);
        }
        select.value = level ?? '';
        select.addEventListener('change', () => {
          if (!commit({ type: 'urgency', g: g.id, t: task.id, urgency: taskUrgency(Number(select.value)) },
            select.dataset.focus, true, level)) select.value = level ?? '';
        });
        row.append(select);
      } else {
        const description = level === null ? 'Urgency unrated' : 'Urgency ' + level + ' of 5';
        const badge = el('span', 'urgency-badge', level ?? '–');
        badge.title = description;
        badge.setAttribute('role', 'img');
        badge.setAttribute('aria-label', description);
        row.append(badge);
      }
      if (mode === 'reorder' && visible.length > 1) {
        const grip = el('span', 'task-grip', '⠿');
        grip.title = 'Drag task';
        grip.setAttribute('aria-hidden', 'true');
        grip.addEventListener('pointerdown', event => {
          if (event.button !== 0 || taskDrag || drag || panDrag || cardResize || !initialized || creating) return;
          event.preventDefault();
          if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
          taskDrag = { pid: event.pointerId, group: g, visible, from: index, list: tasks,
            rows: [...tasks.children].filter(child => child !== entry), row: entry };
          entry.classList.add('task-dragging');
          vp.setPointerCapture(event.pointerId);
        });
        row.append(grip);
      }
      const moves = mode === 'reorder' ? [['up', -1, '↑'], ['down', 1, '↓']] : [];
      for (const [direction, offset, symbol] of moves) {
        const to = index + offset;
        const available = to >= 0 && to < visible.length;
        const key = value => 'task-' + value + '-' + task.id;
        const move = button(symbol, 'Move ' + task.text + ' ' + direction, () => {
          if (!available) return;
          const nextFocus = to + offset >= 0 && to + offset < visible.length ?
            direction : direction === 'up' ? 'down' : 'up';
          reorderTasks(g, visible, index, to, key(nextFocus));
        }, 'iconbtn task-move');
        move.dataset.focus = key(direction);
        move.disabled = !available;
        row.append(move);
      }
      const checked = subtasks.filter(child => child.done).length;
      const disclosure = button(
        (expanded ? '▾' : '▸') + (subtasks.length ? ' ' + checked + '/' + subtasks.length : ''),
        (expanded ? 'Hide' : 'Show') + ' subtasks for ' + task.text +
          (subtasks.length ? ' (' + checked + ' of ' + subtasks.length + ' complete)' : ''), () => {
          if (expanded) expandedTasks.delete(task.id);
          else expandedTasks.add(task.id);
          render(disclosure.dataset.focus);
        }, 'iconbtn task-disclosure');
      disclosure.dataset.focus = 'subtasks-' + task.id;
      disclosure.setAttribute('aria-expanded', expanded);
      if (expanded) disclosure.setAttribute('aria-controls', 'subtasks-' + task.id);
      row.append(disclosure);
      entry.append(row);
      if (expanded) entry.append(renderSubtasks(g, task, completionFocus));
      tasks.append(entry);
    }
    card.append(tasks);
    const form = el('form', 'add-task'),
      inp = el('input');
    inp.type = 'text';
    inp.placeholder = 'Add task…';
    inp.setAttribute('aria-label', 'New task in ' + g.title);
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
    meta.append(resize);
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
  const groups = new Map(board.groups.map(group => [group.id, group]));
  const geometry = new Map();
  for (const card of $('groups').children) {
    const g = groups.get(card.dataset.group);
    if (!g) continue;
    const rect = {
      card, x: parseFloat(card.style.left), y: parseFloat(card.style.top),
      width: card.offsetWidth, height: card.offsetHeight
    };
    geometry.set(g.id, rect);
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', `M 0 0 C ${x * .5} 0, ${x * .5} ${y}, ${x} ${y}`);
    p.setAttribute('stroke', totals(g.tasks).complete ? '#85bda0' : colors[g.color]);
    p.setAttribute('stroke-opacity', '.55');
    p.setAttribute('stroke-width', '2');
    p.setAttribute('fill', 'none');
    svg.append(p);
  }
  celebrations.layout(geometry);
}
function transform() {
  const vp = $('viewport');
  const x = vp.clientWidth / 2 + pan.x;
  const y = vp.clientHeight / 2 + pan.y;
  $('world').style.transform = `translate(${x}px,${y}px) scale(${scale})`;
  celebrations.view(x, y, scale);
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
  if (e.button !== 0 || drag || taskDrag || cardResize || !initialized || creating) return;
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
  if (e.button !== 0 || taskDrag || cardResize || e.target.closest('.group,.hub,.tools,.blocking,.toast')) return;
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
function pointerWidth(event, resize) {
  return cardWidth(resize.width + (event.clientX - resize.x) / resize.scale);
}
vp.addEventListener('pointermove', e => {
  if (cardResize && e.pointerId === cardResize.pid) {
    const width = pointerWidth(e, cardResize);
    cardResize.card.style.width = width + 'px';
    cardResize.resize.setAttribute('aria-valuenow', width);
    drawLinks();
  } else if (taskDrag && e.pointerId === taskDrag.pid) {
    markTaskDrop(e);
  } else if (drag && e.pointerId === drag.pid) {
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
  if (cardResize && e.pointerId === cardResize.pid) {
    const d = cardResize;
    cardResize = null;
    if (e.type === 'pointerup' && resizeGroup(d.group, pointerWidth(e, d), d.resize.dataset.focus)) return;
    render(d.resize.dataset.focus);
    return;
  }
  if (taskDrag && e.pointerId === taskDrag.pid) {
    const d = taskDrag;
    taskDrag = null;
    const to = e.type === 'pointerup' ? taskDropIndex(e, d) : null;
    d.row.classList.remove('task-dragging');
    d.rows.forEach(row => { row.classList.remove('drop-before'); row.classList.remove('drop-after'); });
    if (to !== null && reorderTasks(d.group, d.visible, d.from, to)) return;
    if (needsRender) render();
    return;
  }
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
vp.addEventListener('lostpointercapture', endPointer);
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
    if (!board.groups.some(g => x < g.x + cardWidth(g.width) + 8 && g.x < x + defaultCardWidth + 8 && Math.abs(g.y - y) < 230)) return {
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

const celebrations = createCelebrations(vp, $('hub'), $('celebrationDecorations'),
  $('celebrationCanvas'), $('celebrationLevel'));
