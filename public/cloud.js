'use strict';

function keyRole(key) {
  if (key.startsWith('sb_publishable_')) return 'publishable';
  try {
    const payload = key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(payload)).role;
  } catch {
    return null;
  }
}

const cloudRole = keyRole(CLOUD.key);
const configured = /^https:\/\//.test(CLOUD.url) && ['publishable', 'anon'].includes(cloudRole);
const queueKey = key => roomKey(key) + '.change.';
const ownerKey = key => roomKey(key) + '.owner';
let pending = [];
let saving = false;
let creating = false;
let conflict = null;
let boardUnavailable = false;
let seenRemoteBoard = false;

function remember(entry) {
  entry.stored = write(queueKey() + entry.id, entry);
  return entry;
}

function restoreQueue() {
  try {
    pending = Object.keys(localStorage)
      .filter(key => key.startsWith(queueKey()))
      .map(key => read(key))
      .filter(entry => entry?.id && entry.change)
      .map(entry => ({ ...entry, stored: true }))
      .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  } catch {
    pending = [];
  }
  // Old caches saved changes without a baseline. Review those if they differ from the server.
  if (Array.isArray(cache?.pending) && cache.pending.length) {
    for (const [index, change] of cache.pending.entries()) {
      const id = 'legacy-' + index;
      if (!pending.some(entry => entry.id === id)) pending.unshift(remember({ id, order: index, change }));
    }
    pending.sort((a, b) => a.order - b.order);
    if (pending.every(entry => entry.stored)) write(roomKey(), { base, rev });
  }
}

function queueChange(change, before) {
  const order = Math.max(Date.now(), (pending.at(-1)?.order ?? 0) + 1);
  pending.push(remember({ id: id(), order, change, before: clone(before) }));
  status(pending.at(-1).stored ? 'Saving changes…' : 'Browser storage unavailable · saving online…', 'warn');
}

function forget(entry) {
  removeStored(queueKey() + entry.id);
}

function saveSnapshot() {
  const previous = read(roomKey());
  if (previous?.rev > rev) return true;
  return write(roomKey(), { base, rev });
}

async function rpc(name, args) {
  const headers = { 'Content-Type': 'application/json', apikey: CLOUD.key };
  if (cloudRole === 'anon') headers.Authorization = 'Bearer ' + CLOUD.key;
  const response = await fetch(CLOUD.url.replace(/\/$/, '') + '/rest/v1/rpc/' + name, {
    method: 'POST',
    headers,
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(12000),
    cache: 'no-store'
  });
  if (!response.ok) throw Error('Database request failed (' + response.status + ')');
  return response.json();
}

function safeRender() {
  if (drag || taskDrag || cardResize || document.activeElement?.matches('input[type=text]')) needsRender = true;
  else render();
}

document.addEventListener('focusout', () => setTimeout(() => {
  if (needsRender && !drag && !taskDrag && !cardResize && !document.activeElement?.matches('input[type=text]')) render();
}, 0));

function block(title, message, retry = false, review = null) {
  $('blockTitle').textContent = title;
  $('blockMessage').textContent = message;
  $('retry').hidden = !retry;
  $('keepShared').hidden = !review;
  $('keepMine').hidden = !review?.allowed;
  $('blocking').hidden = false;
}

function showConflict(review) {
  const { change } = review.entry;
  const name = {
    title: 'Project title', groupTitle: 'Group title', taskText: 'Task text', taskOrder: 'Task order', done: 'Task completion',
    addSubtask: 'New subtask', removeSubtask: 'Subtask deletion', subtaskDone: 'Subtask completion', subtaskText: 'Subtask text',
    groupWidth: 'Group width', urgency: 'Task urgency', move: 'Group position', removeGroup: 'Group deletion', removeTask: 'Task deletion',
    addGroup: 'New group', addTask: 'New task', replace: 'Board import'
  }[change.type];
  let message = name + ' changed while you were editing. Choose which change to keep.';
  if (!review.allowed) {
    message = name + (review.tooLarge ? ' would exceed the board size limit.' : ' can no longer be applied to the shared board.');
  } else if (typeof review.current === 'string') {
    message = name + ' · Shared: “' + review.current + '” · Yours: “' + change.text + '”';
  }
  block('Review a concurrent edit', message, false, review);
  status('Edit needs review', 'warn');
}

function resolveConflict(keepMine) {
  if (!conflict) return;
  if (keepMine) {
    conflict.entry.before = conflict.current;
    remember(conflict.entry);
  } else {
    forget(conflict.entry);
    pending = pending.filter(entry => entry !== conflict.entry);
  }
  conflict = null;
  $('blocking').hidden = true;
  updatePreview();
  sync();
}

function updatePreview(quiet = false) {
  board = clone(base);
  for (const { change } of pending) board = apply(board, change);
  celebrations.update(board, quiet);
  safeRender();
}

async function sync() {
  if (!room || !configured || saving || conflict || boardUnavailable) return;
  saving = true;
  try {
    // A tab recovering a queue may share entries already acknowledged by another tab.
    try {
      pending = pending.filter(entry => !entry.stored || localStorage.getItem(queueKey() + entry.id) !== null);
    } catch {
      // Continue synchronizing the in-memory queue if browser storage is unavailable.
    }
    const remote = await rpc('mindboard_read', { p_key: room, p_known: pending.length ? null : rev });
    if (remote === null) {
      boardUnavailable = true;
      celebrations.stop();
      initialized = false;
      const snapshot = read(roomKey());
      if (snapshot) write(roomKey(), { ...snapshot, unavailable: true });
      block('Shared board unavailable', 'This board may have been deleted. You can export any local copy from this device.');
      status('Shared board unavailable', 'warn');
      return;
    }
    if (!Number.isSafeInteger(remote?.rev)) throw Error('Invalid board response');
    const firstSnapshot = !seenRemoteBoard;
    const batch = pending.slice();
    if (remote.board || batch.length) {
      // New edits may arrive while the revision-only poll is in flight.
      const source = remote.board ? normalize(remote.board) : base;
      const result = rebase(source, batch);
      let nextRev = remote.rev;
      if (result.changed) {
        const writeResult = await rpc('mindboard_write', {
          p_key: room, p_expected: remote.rev, p_board: result.next
        });
        if (!writeResult?.ok) {
          status('Concurrent update · retrying…', 'warn');
          return;
        }
        nextRev = writeResult.rev;
      }
      base = result.next;
      rev = nextRev;
      const stored = saveSnapshot();
      pending.splice(0, result.applied).forEach(forget);
      seenRemoteBoard = true;
      updatePreview(firstSnapshot);
      if (result.conflict) {
        conflict = result.conflict;
        showConflict(conflict);
        return;
      }
      if (!stored) {
        status('Shared · browser storage unavailable', 'warn');
        return;
      }
    }
    seenRemoteBoard = true;
    if (!initialized) {
      initialized = true;
      $('blocking').hidden = true;
      render();
      fit();
    }
    status(pending.length ? 'Saving changes…' : 'Shared · synced', pending.length ? 'warn' : 'good');
  } catch (error) {
    status('Sync unavailable · retrying', 'warn');
    if (!initialized) block('Unable to open shared board', error.message + ' — check the connection and try again.', true);
  } finally {
    saving = false;
  }
}

async function createSharedBoard(snapshot) {
  if (creating) throw Error('A board is already being created.');
  if (!configured || location.protocol === 'file:') throw Error('Shared boards require a configured web deployment.');
  const key = roomId();
  const token = roomId();
  if (!write(ownerKey(key), { token, title: snapshot.title })) {
    throw Error('Allow browser storage so Mindboard can save the owner credential.');
  }
  creating = true;
  try {
    const result = await rpc('mindboard_create', { p_key: key, p_owner: token, p_board: snapshot });
    if (!result?.ok) {
      removeStored(ownerKey(key));
      throw Error('Could not create board');
    }
    write(roomKey(key), { base: snapshot, rev: result.rev });
    return { key, rev: result.rev };
  } finally {
    creating = false;
  }
}

async function share() {
  if (!configured) return notify('Connect Supabase to enable shared boards.');
  if (location.protocol === 'file:') return notify('Open Mindboard on a web server to create a shared link.');
  if (room && !initialized) return notify('This shared board is unavailable.');
  if (!room) {
    if (creating) return;
    $('share').disabled = true;
    block('Creating shared board…', 'Saving your current board to the shared database.');
    try {
      const created = await createSharedBoard(board);
      room = created.key;
      celebrations.clear();
      celebrations.update(board, true);
      hiddenGroups.clear();
      groupModes.clear();
      expandedTasks.clear();
      safeRender();
      base = board;
      rev = created.rev;
      location.hash = 'board=' + room;
      status('Shared · synced', 'good');
    } catch (error) {
      notify(error.message);
      return;
    } finally {
      $('share').disabled = false;
      $('blocking').hidden = true;
    }
  }
  const url = location.href;
  try {
    await navigator.clipboard.writeText(url);
    notify('Shared link copied. Anyone with the link can edit.');
  } catch {
    prompt('Copy this shared board link (anyone with it can edit):', url);
  }
}

$('retry').onclick = sync;
$('keepShared').onclick = () => resolveConflict(false);
$('keepMine').onclick = () => resolveConflict(true);
$('share').onclick = share;
window.addEventListener('hashchange', () => {
  const current = new URLSearchParams(location.hash.slice(1)).get('board');
  if (current !== room) {
    celebrations.clear();
    location.reload();
  }
});

if (room) {
  restoreQueue();
  updatePreview(true);
  if (configured) {
    if (!initialized) block('Opening shared board…', 'Connecting to the shared database.');
    sync();
  } else {
    if (!initialized) block('Shared storage unavailable', 'Open the original shared link or remove the board fragment to use your local board.');
    status(initialized ? 'Shared · offline copy' : 'Shared storage unavailable', 'warn');
  }
} else {
  const stored = write(localKey, board);
  status(stored ? 'Local · saved on this device' : 'Browser storage unavailable', stored ? 'good' : 'warn');
  celebrations.update(board, true);
  render();
}
fit();
setInterval(() => { if (!document.hidden) sync(); }, 2500);
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
window.addEventListener('online', sync);
window.addEventListener('beforeunload', event => {
  if (pending.some(entry => !entry.stored)) {
    event.preventDefault();
    event.returnValue = '';
  }
});
