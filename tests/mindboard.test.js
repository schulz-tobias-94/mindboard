const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const scripts = ['board', 'celebration-decorations', 'celebration-particles', 'celebrations', 'app', 'cloud', 'boards'].map(name => readFileSync('public/' + name + '.js', 'utf8'));
const markup = readFileSync('public/index.html', 'utf8');
const key = 'a'.repeat(64);
const newBoard = () => ({
  title: 'Project',
  groups: [{
    id: 'group', title: 'Planning', color: 0, x: 200, y: 100,
    tasks: [{ id: 'task', text: 'Plan', done: false }]
  }]
});

function database() {
  const boards = new Map([[key, { rev: 0, board: newBoard() }]]);
  async function fetch(url, request) {
    const args = JSON.parse(request.body);
    const row = boards.get(args.p_key);
    let response;
    if (url.endsWith('mindboard_read')) {
      response = !row || row.deleted ? null :
        row.rev === args.p_known ? { rev: row.rev } : { rev: row.rev, board: row.board };
    } else if (url.endsWith('mindboard_create')) {
      const ok = !row && /^[a-f0-9]{64}$/.test(args.p_owner) && args.p_owner !== args.p_key;
      if (ok) boards.set(args.p_key, { rev: 0, board: args.p_board, owner: args.p_owner });
      response = { ok, rev: ok ? 0 : null };
    } else if (url.endsWith('mindboard_delete')) {
      response = Boolean(row?.owner && row.owner === args.p_owner);
      if (response) boards.set(args.p_key, { ...row, board: {}, deleted: true });
    } else {
      const ok = !row?.deleted && (row?.rev ?? -1) === args.p_expected;
      if (ok) boards.set(args.p_key, { ...row, rev: (row?.rev ?? -1) + 1, board: args.p_board });
      response = { ok, rev: ok ? boards.get(args.p_key).rev : null };
    }
    return { ok: true, json: async () => structuredClone(response) };
  }
  return { boards, fetch };
}

function app({ room = '', storage = {}, fetch, configured = Boolean(fetch), confirm = () => true, reducedMotion = false } = {}) {
  const ids = {};
  const timers = [];
  const frames = new Map();
  const windowListeners = {};
  const documentListeners = {};
  let time = 0;
  let frameId = 0;
  let reloaded = false;
  const canvasCalls = [];
  const canvasContext = new Proxy({}, {
    get: (target, key) => target[key] ?? ((...args) => canvasCalls.push([key, ...args]))
  });
  const motion = {
    matches: reducedMotion,
    addEventListener(type, callback) { this[type] = callback; }
  };
  let download;
  let clipboard;
  const document = {
    createElement: tag => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
    getElementById: id => ids[id],
    addEventListener(type, callback) { documentListeners[type] = callback; }
  };
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.dataset = {};
      this.style = { setProperty() {} };
      this.listeners = {};
      this.attributes = {};
      this.offsetWidth = 302;
      this.offsetHeight = 180;
      this.clientWidth = 1200;
      this.clientHeight = 850;
      this.value = '';
      this.hidden = false;
      this.classList = {
        toggle: (name, force) => force ? this.classList.add(name) : this.classList.remove(name),
        add: name => { if (!this.className?.split(' ').includes(name)) this.className = (this.className || '') + ' ' + name; },
        remove: (...names) => { this.className = this.className?.split(' ').filter(item => !names.includes(item)).join(' '); }
      };
    }
    append(...nodes) {
      this.children.push(...nodes);
      for (const node of nodes) node.parent = this;
    }
    remove() {
      if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this);
    }
    getContext() { return canvasContext; }
    replaceChildren() { this.children = []; }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(type, callback) { this.listeners[type] = callback; }
    fire(type, extra = {}) {
      return this.listeners[type]?.({
        type, target: this, preventDefault() {}, stopPropagation() {}, ...extra
      });
    }
    click() { return this.onclick?.() ?? this.fire('click'); }
    showModal() { this.open = true; }
    close() { this.open = false; }
    focus() { document.activeElement = this; }
    blur() { document.activeElement = new Element('body'); }
    matches(selector) {
      if (selector === '[data-focus]') return Boolean(this.dataset.focus);
      if (selector === 'input[type=text]') return this.tag === 'input' && this.type === 'text';
      return this.tag === selector;
    }
    closest() { return null; }
    querySelectorAll(selector) {
      return this.children.flatMap(node => [
        ...(selector === '.add-task input' ? node.className === 'add-task' ? node.querySelectorAll('input') : [] :
          node.matches(selector) ? [node] : []),
        ...node.querySelectorAll(selector)
      ]);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0]; }
    setSelectionRange() {}
    setPointerCapture() {}
    getBoundingClientRect() { return { left: 0, top: 0 }; }
    select() {}
  }
  for (const [, tag, id] of markup.matchAll(/<(\w+)\b[^>]*\bid="([^"]+)"/g)) ids[id] = new Element(tag);
  document.activeElement = new Element('body');
  let hash = room ? '#board=' + room : '';
  const location = {
    get hash() { return hash; },
    set hash(value) { hash = value && !value.startsWith('#') ? '#' + value : value; },
    protocol: 'https:',
    reload() { reloaded = true; },
    get href() { return 'https://example.test/mindboard/' + hash; }
  };
  const localStorage = Object.create({
    getItem: name => storage[name] ?? null,
    setItem(name, value) { storage[name] = value; this[name] = value; },
    removeItem(name) { delete storage[name]; delete this[name]; }
  });
  Object.assign(localStorage, storage);
  const context = vm.createContext({
    document, location, localStorage, URLSearchParams, HTMLInputElement: Element,
    structuredClone, TextEncoder, Blob, AbortSignal, crypto: webcrypto, atob,
    URL: { createObjectURL: blob => { download = blob; return 'blob:export'; }, revokeObjectURL() {} },
    navigator: { clipboard: { async writeText(url) { clipboard = url; } } },
    window: {
      addEventListener(type, callback) { windowListeners[type] = callback; },
      matchMedia: () => motion
    },
    performance: { now: () => time },
    requestAnimationFrame(callback) { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame(id) { frames.delete(id); },
    confirm,
    setTimeout() {}, clearTimeout() {}, setInterval: callback => timers.push(callback),
    fetch,
    CLOUD: configured ? { url: 'https://db.example.test', key: 'sb_publishable_test' } : { url: '', key: '' }
  });
  for (const script of scripts) vm.runInContext(script, context);
  return {
    ids, storage, context, location, frames, canvasCalls, windowListeners, documentListeners, motion,
    reloaded: () => reloaded,
    frameAt(ms) {
      time = ms;
      canvasCalls.length = 0;
      const due = [...frames.values()];
      frames.clear();
      for (const callback of due) callback(time);
    },
    snapshot: () => JSON.parse(vm.runInContext('JSON.stringify(board)', context)),
    commit: change => vm.runInContext('commit(' + JSON.stringify(change) + ')', context),
    idle: () => new Promise(resolve => setImmediate(resolve)),
    poll: async () => { timers[0](); await new Promise(resolve => setImmediate(resolve)); },
    download: () => download,
    clipboard: () => clipboard
  };
}

test('local canvas edits, progress, connections, zoom, storage and JSON round-trip', async () => {
  const local = app();
  const { ids } = local;
  assert.equal(ids.groups.children.length, 4);
  assert.equal(ids.links.children.length, 4);
  assert.equal(ids.totalPercent.textContent, '25%');
  ids.addGroup.click();
  let card = ids.groups.children.at(-1);
  const heading = card.children[1];
  const title = heading.querySelector('input');
  title.value = 'Review';
  title.fire('change');
  const form = card.children.at(-1);
  form.querySelector('input').value = 'Read notes';
  form.fire('submit');
  card = ids.groups.children.at(-1);
  const task = card.children[3].children[0].children[0];
  const text = task.children[1];
  text.value = 'Read the notes';
  text.fire('change');
  task.children[0].checked = true;
  task.children[0].fire('change');
  card = ids.groups.children.at(-1);
  assert.match(card.className, /complete/);
  assert.equal(ids.totalPercent.textContent, '31%');
  const path = ids.links.children.at(-1).attributes.d;
  card.children[1].fire('pointerdown', { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
  ids.viewport.fire('pointermove', { pointerId: 1, clientX: 60, clientY: 80 });
  assert.notEqual(ids.links.children.at(-1).attributes.d, path);
  ids.viewport.fire('pointerup', { pointerId: 1 });
  const zoom = ids.zoom.textContent;
  ids.plus.click();
  assert.notEqual(ids.zoom.textContent, zoom);
  const transform = ids.world.style.transform;
  ids.viewport.fire('pointerdown', { button: 0, pointerId: 2, clientX: 1, clientY: 2 });
  ids.viewport.fire('pointermove', { pointerId: 2, clientX: 40, clientY: 55 });
  ids.viewport.fire('pointerup', { pointerId: 2 });
  assert.notEqual(ids.world.style.transform, transform);
  const saved = local.snapshot();
  assert.deepEqual(app({ storage: local.storage }).snapshot(), saved);
  ids.export.click();
  const backup = local.download();
  assert.deepEqual(JSON.parse(await backup.text()), saved);
  card = ids.groups.children.at(-1);
  card.children[3].children[0].children[0].children[2].click();
  assert.equal(local.snapshot().groups.at(-1).tasks.length, 0);
  ids.groups.children.at(-1).children[1].querySelector('button').click();
  assert.equal(ids.groups.children.length, 4);
  ids.file.files = [backup];
  await ids.file.onchange();
  assert.deepEqual(local.snapshot(), saved);
});

test('overlapping clients merge independent edits and review a conflicting title', async () => {
  const { fetch, boards } = database();
  const first = app({ room: key, fetch });
  const second = app({ room: key, fetch });
  await first.idle();
  first.commit({ type: 'done', g: 'group', t: 'task', done: true });
  second.commit({ type: 'move', g: 'group', x: 400, y: 500 });
  await first.idle();
  await second.poll();
  await first.poll();
  assert.deepEqual(first.snapshot(), second.snapshot());
  assert.equal(first.snapshot().groups[0].x, 400);
  assert.equal(first.snapshot().groups[0].tasks[0].done, true);

  const staleEditor = second.ids.groups.children[0].children[1].querySelector('input');
  staleEditor.focus();
  first.commit({ type: 'groupTitle', g: 'group', text: 'Shared title' });
  await first.idle();
  await second.poll();
  staleEditor.value = 'My title';
  staleEditor.fire('change');
  await second.idle();
  assert.equal(second.ids.statusText.textContent, 'Edit needs review');
  assert.match(second.ids.blockMessage.textContent, /Shared title.*My title/);
  assert.equal(boards.get(key).board.groups[0].title, 'Shared title');
  second.ids.keepMine.click();
  await second.idle();
  await first.poll();
  assert.equal(first.snapshot().groups[0].title, 'My title');
});

test('shared edits survive reload offline and another board has independent data', async () => {
  const { fetch, boards } = database();
  let online = true;
  const unreliable = (...args) => online ? fetch(...args) : Promise.reject(Error('offline'));
  const first = app({ room: key, fetch: unreliable });
  await first.idle();
  online = false;
  first.commit({ type: 'taskText', g: 'group', t: 'task', text: 'Offline edit' });
  await first.idle();
  const reopened = app({ room: key, storage: first.storage, fetch: unreliable });
  await reopened.idle();
  assert.equal(reopened.snapshot().groups[0].tasks[0].text, 'Offline edit');
  online = true;
  await reopened.poll();
  assert.equal(boards.get(key).board.groups[0].tasks[0].text, 'Offline edit');
  await first.poll();
  assert.equal(first.ids.statusText.textContent, 'Shared · synced');

  const local = app({ fetch });
  local.commit({ type: 'title', text: 'Independent board' });
  await local.ids.share.click();
  assert.match(local.location.hash, /^#board=[a-f0-9]{64}$/);
  const other = app({ room: local.location.hash.slice(7), fetch });
  await other.idle();
  assert.equal(other.snapshot().title, 'Independent board');
  assert.equal(boards.get(key).board.title, 'Project');
});

test('an import or deletion cannot silently discard another edit', async () => {
  const { fetch, boards } = database();
  const first = app({ room: key, fetch });
  const second = app({ room: key, fetch });
  await first.idle();
  first.commit({ type: 'taskText', g: 'group', t: 'task', text: 'Saved task' });
  await first.idle();
  second.commit({ type: 'removeGroup', g: 'group' });
  await second.idle();
  assert.equal(second.ids.keepMine.hidden, false);
  second.ids.keepShared.click();
  await second.idle();
  assert.equal(second.snapshot().groups[0].tasks[0].text, 'Saved task');

  first.commit({ type: 'title', text: 'Saved title' });
  await first.idle();
  second.commit({ type: 'replace', board: { title: 'Import', groups: [] } });
  await second.idle();
  assert.equal(second.ids.statusText.textContent, 'Edit needs review');
  assert.equal(boards.get(key).board.title, 'Saved title');
});

test('My Boards remembers opened links, creates a blank board and reserves deletion for its owner', async () => {
  const { fetch, boards } = database();
  const browser = app({ room: key, fetch });
  await browser.idle();
  browser.ids.myBoards.click();
  assert.equal(browser.ids.boardsDialog.open, true);
  const legacy = browser.ids.boardsList.children[0];
  assert.equal(legacy.children[0].children[0].textContent, 'Project');
  assert.deepEqual(legacy.children[1].children.map(item => item.textContent), ['Open']);

  await browser.ids.newBoard.click();
  assert.equal(browser.ids.boardsDialog.open, false);
  const created = browser.location.hash.slice(7);
  assert.notEqual(created, key);
  assert.deepEqual(boards.get(created).board, { title: 'Untitled board', groups: [] });

  let loseDeleteResponse = true;
  const unreliable = async (url, request) => {
    const response = await fetch(url, request);
    if (loseDeleteResponse && url.endsWith('mindboard_delete')) {
      loseDeleteResponse = false;
      throw Error('Connection lost');
    }
    return response;
  };
  const owner = app({ room: created, fetch: unreliable, storage: browser.storage });
  const guest = app({ room: created, fetch });
  await owner.idle();
  await guest.ids.share.click();
  assert.equal(guest.clipboard(), guest.location.href);
  assert.ok(!guest.clipboard().includes(boards.get(created).owner));
  guest.ids.myBoards.click();
  const guestActions = guest.ids.boardsList.children[0].children[1].children;
  assert.deepEqual(guestActions.map(item => item.textContent), ['Open']);

  const denied = await fetch('/rpc/mindboard_delete', {
    body: JSON.stringify({ p_key: created, p_owner: created })
  });
  assert.equal(await denied.json(), false);

  owner.ids.myBoards.click();
  assert.equal(owner.ids.boardsList.children.length, 2);
  const deleteButton = () => owner.ids.boardsList.children
    .find(row => row.children[0].children[1].textContent === 'Owner').children[1].children[1];
  await deleteButton().click();
  assert.equal(owner.ids.boardsMessage.textContent, 'Connection lost');
  await deleteButton().click();
  assert.equal(owner.location.hash, '');
  assert.equal(owner.ids.boardsList.children.length, 1);
  assert.deepEqual(boards.get(created).board, {});
  assert.equal(boards.get(key).board.title, 'Project');

  await guest.poll();
  assert.equal(guest.ids.statusText.textContent, 'Shared board unavailable');
  assert.equal(guest.commit({ type: 'title', text: 'Cannot change a deleted board' }), false);
  const recreate = await fetch('/rpc/mindboard_write', {
    body: JSON.stringify({ p_key: created, p_expected: -1, p_board: newBoard() })
  });
  assert.equal((await recreate.json()).ok, false);
});

test('local mode keeps My Boards available and disables shared creation', () => {
  const local = app();
  local.ids.myBoards.click();
  assert.equal(local.ids.boardsDialog.open, true);
  assert.equal(local.ids.newBoard.disabled, true);
  assert.equal(local.ids.groups.children.length, 4);
});

test('task buttons and pointer drops reorder tasks while group filters stay local', async () => {
  const local = app();
  const first = () => local.ids.groups.children[0];
  const rows = () => first().children[3].children;
  const names = () => local.snapshot().groups[0].tasks.map(task => task.text);
  const controls = () => first().children[2].children[2].children;
  const filter = () => controls()[0];
  assert.equal(rows()[0].children[0].children.length, 5);
  controls()[1].click();
  filter().click();
  assert.equal(rows().length, 2);
  assert.equal(local.ids.groups.children[1].children[3].children.length, 3);
  rows()[0].children[0].children.at(-2).click();
  assert.deepEqual(names(), ['Define goals', 'Set deadlines', 'Create concept']);
  const reloaded = app({ storage: local.storage });
  assert.equal(reloaded.ids.groups.children[0].children[3].children.length, 2);
  filter().click();

  first().children[3].getBoundingClientRect = () => ({left: 0, right: 100, top: 0, bottom: 90});
  rows().forEach((row, i) => {
    row.getBoundingClientRect = () => ({top: i * 30, height: 30});
  });
  const grip = rows()[2].children[0].children[4];
  grip.fire('pointerdown', { button: 0, pointerId: 1 });
  local.ids.viewport.fire('pointerup', { pointerId: 1, clientX: 300, clientY: 10 });
  assert.equal(names()[2], 'Create concept');
  grip.fire('pointerdown', { button: 0, pointerId: 2 });
  local.ids.viewport.fire('pointermove', { pointerId: 2, clientX: 30, clientY: 10 });
  local.ids.viewport.fire('pointerup', { pointerId: 2, clientX: 30, clientY: 10 });
  assert.deepEqual(names(), ['Create concept', 'Define goals', 'Set deadlines']);
  local.ids.export.click();
  local.ids.file.files = [local.download()];
  await local.ids.file.onchange();
  assert.deepEqual(names(), ['Create concept', 'Define goals', 'Set deadlines']);
});

test('shared ordering preserves concurrent task data and flags a concurrent reorder', async () => {
  const { fetch, boards } = database();
  const row = boards.get(key);
  row.board.groups[0].tasks.push({ id: 'a2', text: 'Second', done: false }, { id: 'a3', text: 'Third', done: false });
  const first = app({ room: key, fetch });
  const second = app({ room: key, fetch });
  await first.idle();
  first.commit({ type: 'done', g: 'group', t: 'task', done: true });
  first.commit({ type: 'addTask', g: 'group', task: { id: 'a4', text: 'New', done: false } });
  await first.idle();
  await first.poll();
  second.commit({ type: 'taskOrder', g: 'group', order: ['a2', 'task', 'a3'] });
  await second.idle();
  assert.deepEqual(boards.get(key).board.groups[0].tasks.map(t => t.id), ['a2', 'task', 'a3', 'a4']);
  assert.equal(boards.get(key).board.groups[0].tasks[1].done, true);
  first.commit({ type: 'taskOrder', g: 'group', order: ['a3', 'a2', 'task', 'a4'] });
  await first.idle();
  assert.match(first.ids.blockMessage.textContent, /Task order changed/);
});

test('urgency and adjustable width persist, with per-group editing controls', async () => {
  const local = app();
  const group = () => local.ids.groups.children[0];
  const controls = () => group().children[2].children[2].children;
  const row = () => group().children[3].children[0].children[0];
  assert.equal(row().children[3].textContent, '–');
  controls()[1].click();
  assert.equal(row().children[4].className, 'task-grip');
  controls()[2].click();
  assert.equal(row().children.length, 5);
  assert.equal(local.ids.groups.children[1].children[3].children[0].children[0].children[3].tag, 'span');
  row().children[3].value = '5';
  row().children[3].fire('change');
  controls()[2].click();
  assert.equal(row().children[3].textContent, 5);

  const handle = () => group().children[2].children[3];
  assert.equal(group().style.width, '302px');
  handle().fire('keydown', { key: 'ArrowRight' });
  assert.equal(group().style.width, '318px');
  handle().fire('pointerdown', { button: 0, pointerId: 8, clientX: 60 });
  local.ids.viewport.fire('pointermove', { pointerId: 8, clientX: 2000 });
  assert.equal(group().style.width, '760px');
  local.ids.viewport.fire('pointercancel', { pointerId: 8 });
  assert.equal(group().style.width, '318px');
  handle().fire('pointerdown', { button: 0, pointerId: 9, clientX: 60 });
  local.ids.viewport.fire('pointerup', { pointerId: 9, clientX: -2000 });
  assert.equal(group().style.width, '260px');

  local.ids.export.click();
  local.ids.file.files = [local.download()];
  await local.ids.file.onchange();
  const restored = app({ storage: local.storage }).snapshot().groups[0];
  assert.equal(restored.width, 260);
  assert.equal(restored.tasks[0].urgency, 5);
  controls()[2].click();
  row().children[3].value = '';
  row().children[3].fire('change');
  assert.equal(local.snapshot().groups[0].tasks[0].urgency, undefined);
});

test('shared width and urgency merge and competing urgency prompts for review', async () => {
  const { fetch, boards } = database();
  const first = app({ room: key, fetch });
  const second = app({ room: key, fetch });
  await first.idle();
  first.commit({ type: 'groupWidth', g: 'group', width: 450 });
  await first.idle();
  second.commit({ type: 'urgency', g: 'group', t: 'task', urgency: 4 });
  await second.idle();
  const group = boards.get(key).board.groups[0];
  assert.equal(group.width, 450);
  assert.equal(group.tasks[0].urgency, 4);
  first.commit({ type: 'urgency', g: 'group', t: 'task', urgency: 2 });
  await first.idle();
  assert.match(first.ids.blockMessage.textContent, /Task urgency changed/);
});

test('subtask checklists are local to the view and drive parent completion', async () => {
  const local = app();
  const group = () => local.ids.groups.children[0];
  const entry = () => group().children[3].children[0];
  const parent = () => local.snapshot().groups[0].tasks[0];
  const checklist = () => entry().children[1];
  assert.equal(parent().done, true);
  assert.equal(entry().children.length, 1);
  entry().children[0].children.at(-1).click();
  assert.equal(group().children[3].children[1].children.length, 1);
  for (const title of ['Outline', 'Review']) {
    const form = checklist().children.at(-1);
    form.children[0].value = title;
    form.fire('submit');
  }
  assert.equal(parent().done, false);
  assert.equal(entry().children[0].children[0].disabled, true);
  const rename = checklist().children[0].children[1];
  rename.value = 'Draft outline';
  rename.fire('change');
  for (const index of [0, 1]) {
    const check = checklist().children[index].children[0];
    check.checked = true;
    check.fire('change');
    assert.equal(parent().done, index === 1);
  }
  const hide = () => group().children[2].children[2].children[0];
  hide().click();
  assert.equal(group().children[3].children.length, 2);
  hide().click();
  const check = checklist().children[0].children[0];
  check.checked = false;
  check.fire('change');
  assert.equal(parent().done, false);
  local.ids.export.click();
  local.ids.file.files = [local.download()];
  await local.ids.file.onchange();
  const reopened = app({ storage: local.storage });
  assert.equal(reopened.ids.groups.children[0].children[3].children[0].children.length, 1);
  assert.equal(reopened.snapshot().groups[0].tasks[0].subtasks[0].text, 'Draft outline');
  checklist().children[1].children[2].click();
  checklist().children[0].children[2].click();
  assert.equal(parent().subtasks, undefined);
  assert.equal(parent().done, false);
  assert.equal(entry().children[0].children[0].disabled, false);
});

test('shared subtask checks merge and concurrent deletion protects a changed subtask', async () => {
  const { fetch, boards } = database();
  boards.get(key).board.groups[0].tasks[0].subtasks = [
    { id: 's1', text: 'One', done: false }, { id: 's2', text: 'Two', done: false }
  ];
  const first = app({ room: key, fetch });
  const second = app({ room: key, fetch });
  const commit = (client, type, s, value) => client.commit({ type, g: 'group', t: 'task', s, ...value });
  await first.idle();
  commit(first, 'subtaskDone', 's1', { done: true });
  await first.idle();
  commit(second, 'subtaskDone', 's2', { done: true });
  await second.idle();
  assert.equal(boards.get(key).board.groups[0].tasks[0].done, true);
  commit(first, 'removeSubtask', 's2');
  await first.idle();
  assert.match(first.ids.blockMessage.textContent, /Subtask deletion changed/);
  assert.equal(boards.get(key).board.groups[0].tasks[0].subtasks.length, 2);
});

test('a queued manual check cannot complete a parent after a subtask is added', async () => {
  const { fetch, boards } = database();
  const first = app({ room: key, fetch });
  const second = app({ room: key, fetch });
  await first.idle();
  first.commit({ type: 'addSubtask', g: 'group', t: 'task', subtask: { id: 'new-sub', text: 'Verify', done: false } });
  await first.idle();
  second.commit({ type: 'done', g: 'group', t: 'task', done: true });
  await second.idle();
  assert.match(second.ids.blockMessage.textContent, /can no longer be applied/);
  assert.equal(boards.get(key).board.groups[0].tasks[0].done, false);
});

function celebrationBoard(local, groups, completed = false) {
  const board = {
    title: 'Release checklist',
    groups: Array.from({ length: groups }, (_, index) => ({
      id: 'group-' + index, title: 'Group ' + index, color: 0,
      x: (index % 5) * 55 - 140, y: 30 + index % 4 * 32,
      tasks: [{ id: 'task-' + index, text: 'Task ' + index, done: completed }]
    }))
  };
  local.commit({ type: 'replace', board });
  return board;
}

const completeTask = (local, index, done = true) => local.commit({
  type: 'done', g: 'group-' + index, t: 'task-' + index, done
});

const activeOrnaments = client => client.ids.celebrationDecorations.children
  .filter(node => node.className?.split(' ').includes('celebration-up'));

test('group celebrations track geometry and cancel on completion reversals', () => {
  const local = app();
  celebrationBoard(local, 2);
  completeTask(local, 0);
  assert.equal(local.frames.size, 1);
  assert.match(local.ids.groups.children[0].className, /celebration-bounce/);
  const hat = activeOrnaments(local)[0];
  assert.match(hat.className, /celebration-hat/);
  assert.match(hat.innerHTML, /<svg/);
  local.frameAt(50);
  assert.ok(local.canvasCalls.some(([method]) => method === 'clip'));

  let card = local.ids.groups.children[0];
  card.children[1].fire('pointerdown', { button: 0, pointerId: 7, clientX: 100, clientY: 100 });
  local.ids.viewport.fire('pointermove', { pointerId: 7, clientX: 140, clientY: 130 });
  assert.equal(parseFloat(hat.style.left), parseFloat(card.style.left) + card.offsetWidth - 14);
  assert.equal(hat.style.top, card.style.top);
  local.ids.viewport.fire('pointerup', { pointerId: 7 });
  local.ids.plus.click();
  const zoomed = local.ids.world.style.transform;
  local.ids.viewport.fire('pointerdown', { button: 0, pointerId: 8, clientX: 50, clientY: 50 });
  local.ids.viewport.fire('pointermove', { pointerId: 8, clientX: 80, clientY: 95 });
  local.ids.viewport.fire('pointerup', { pointerId: 8 });
  assert.notEqual(local.ids.world.style.transform, zoomed);
  local.frameAt(180);
  assert.ok(local.canvasCalls.some(([method]) => method === 'translate'));

  completeTask(local, 0, false);
  assert.equal(activeOrnaments(local).length, 0);
  assert.equal(local.frames.size, 0);
  assert.equal(local.ids.celebrationCanvas.hidden, true);
  completeTask(local, 0);
  local.commit({ type: 'addTask', g: 'group-0', task: { id: 'extra', text: 'Review', done: false } });
  assert.equal(local.frames.size, 0);
  assert.equal(activeOrnaments(local).length, 0);
  local.commit({ type: 'removeTask', g: 'group-0', t: 'extra' });
  assert.equal(local.frames.size, 1);
  local.commit({ type: 'removeGroup', g: 'group-0' });
  assert.equal(local.frames.size, 0);
  assert.equal(local.ids.celebrationDecorations.children.length, 1);
});

test('grand celebration runs the wave, rain and finale, with static imports and refreshes', () => {
  const local = app();
  const board = celebrationBoard(local, 2);
  completeTask(local, 0);
  completeTask(local, 1);
  assert.equal(activeOrnaments(local).length, 3);
  assert.match(local.ids.hub.className, /celebration-gold/);
  assert.match(local.ids.hub.className, /celebration-wave-bounce/);
  local.frameAt(650);
  assert.ok(local.canvasCalls.some(([method]) => method === 'lineTo'));
  local.frameAt(1250);
  assert.match(local.ids.groups.children[0].className, /celebration-wave-bounce/);
  assert.ok(local.canvasCalls.some(([method]) => method === 'translate'));
  local.frameAt(5200);
  assert.equal(local.frames.size, 0);
  assert.equal(local.ids.celebrationCanvas.hidden, true);
  assert.equal(activeOrnaments(local).length, 3);

  const reopened = app({ storage: local.storage });
  assert.equal(activeOrnaments(reopened).length, 3);
  assert.equal(reopened.frames.size, 0);
  completeTask(local, 1, false);
  completeTask(local, 1);
  local.frameAt(5850);
  completeTask(local, 1, false);
  assert.equal(local.frames.size, 0);
  assert.equal(activeOrnaments(local).length, 1);
  assert.doesNotMatch(local.ids.hub.className, /celebration-gold/);
  assert.equal(local.ids.celebrationCanvas.hidden, true);
  board.groups.forEach(group => { group.tasks[0].done = true; });
  local.commit({ type: 'replace', board });
  assert.equal(activeOrnaments(local).length, 3);
  assert.equal(local.frames.size, 0);
  celebrationBoard(local, 0);
  assert.equal(activeOrnaments(local).length, 0);
  assert.equal(local.frames.size, 0);
  local.commit({ type: 'replace', board: { title: 'Empty group', groups: [
    { id: 'empty', title: 'Empty', color: 0, x: 200, y: 0, tasks: [] }
  ] } });
  assert.equal(activeOrnaments(local).length, 0);
});

test('shared completion runs once across acknowledgements and board switches cancel effects', async () => {
  const { fetch, boards } = database();
  const local = app({ room: key, fetch });
  const collaborator = app({ room: key, fetch });
  await local.idle();
  collaborator.commit({ type: 'done', g: 'group', t: 'task', done: true });
  await collaborator.idle();
  await local.poll();
  assert.equal(activeOrnaments(local).length, 2);
  assert.equal(local.frames.size, 1);
  local.frameAt(5100);
  await local.poll();
  assert.equal(local.frames.size, 0);
  const fresh = app({ room: key, fetch, storage: {
    ['mindboard.room.' + key]: JSON.stringify({ base: newBoard(), rev: 0 })
  } });
  await fresh.idle();
  assert.equal(activeOrnaments(fresh).length, 2);
  assert.equal(fresh.frames.size, 0);

  const row = boards.get(key);
  row.board.groups[0].tasks[0].done = false;
  row.rev++;
  await local.poll();
  row.board.groups[0].tasks[0].done = true;
  row.rev++;
  await local.poll();
  assert.equal(local.frames.size, 1);
  local.location.hash = '';
  local.windowListeners.hashchange();
  assert.equal(local.reloaded(), true);
  assert.equal(local.frames.size, 0);
  assert.equal(activeOrnaments(local).length, 0);
});

test('celebration preferences persist locally and reduced motion stays static', () => {
  const local = app();
  celebrationBoard(local, 1);
  completeTask(local, 0);
  local.frameAt(1200);
  local.ids.celebrationLevel.value = 'off';
  local.ids.celebrationLevel.fire('change');
  assert.equal(local.frames.size, 0);
  assert.equal(local.ids.celebrationCanvas.hidden, true);
  assert.equal(activeOrnaments(local).length, 0);
  assert.equal(app({ storage: local.storage }).ids.celebrationLevel.value, 'off');

  local.ids.celebrationLevel.value = 'subtle';
  local.ids.celebrationLevel.fire('change');
  assert.equal(activeOrnaments(local).length, 2);
  completeTask(local, 0, false);
  completeTask(local, 0);
  assert.equal(local.frames.size, 0);
  const reduced = app({ reducedMotion: true });
  assert.equal(reduced.ids.celebrationLevel.value, 'subtle');
  reduced.ids.celebrationLevel.value = 'full';
  reduced.ids.celebrationLevel.fire('change');
  celebrationBoard(reduced, 1);
  completeTask(reduced, 0);
  assert.equal(reduced.frames.size, 0);
  assert.equal(activeOrnaments(reduced).length, 2);
});

test('full-board effects stay bounded on a 150-group Mindboard', () => {
  const local = app();
  const board = celebrationBoard(local, 150, true);
  board.groups[0].tasks[0].done = false;
  local.commit({ type: 'replace', board });
  completeTask(local, 0);
  let largestFrame = 0;
  for (let ms = 16; ms <= 5100; ms += 16) {
    local.frameAt(ms);
    largestFrame = Math.max(largestFrame, local.canvasCalls.filter(([method]) => method === 'translate').length);
    assert.ok(local.frames.size <= 1);
  }
  assert.ok(largestFrame > 0 && largestFrame <= 240);
  assert.equal(local.frames.size, 0);
  assert.equal(activeOrnaments(local).length, 151);
});
