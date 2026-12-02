'use strict';

const boardsDialog = $('boardsDialog');
let boardsBusy = false;

function savedBoards() {
  const keys = new Set();
  for (const name of Object.keys(localStorage)) {
    const match = /^mindboard\.room\.([a-f0-9]{64})(?:\.owner)?$/.exec(name);
    if (match) keys.add(match[1]);
  }
  return [...keys].map(key => {
    const snapshot = read(roomKey(key));
    const owner = read(ownerKey(key));
    const title = snapshot?.base?.title ?? snapshot?.board?.title ?? owner?.title;
    return {
      key,
      title: typeof title === 'string' ? title : 'Shared board',
      owned: typeof owner?.token === 'string',
      availability: snapshot?.unavailable ? 'Unavailable · local copy' : !snapshot ? 'Creation unconfirmed' : ''
    };
  }).sort((a, b) => a.title.localeCompare(b.title));
}

function openBoard(key) {
  boardsDialog.close();
  location.hash = key ? 'board=' + key : '';
}

function renderBoards() {
  const list = $('boardsList');
  list.replaceChildren();
  const canUseCloud = configured && location.protocol !== 'file:';
  $('closeBoards').disabled = boardsBusy;
  $('newBoard').disabled = !canUseCloud || boardsBusy;
  $('localBoard').disabled = !room || boardsBusy;
  try {
    const entries = savedBoards();
    for (const { key, title, owned, availability } of entries) {
      const row = el('li', 'boards-row');
      const details = el('div');
      details.append(el('strong', '', title), el('div', 'sub',
        availability || (owned ? 'Owner' : 'Shared with you')));
      const actions = el('div', 'actions');
      const open = button('Open', 'Open ' + title, () => openBoard(key), '');
      open.disabled = boardsBusy;
      actions.append(open);
      if (owned) {
        const remove = button('Delete', 'Delete ' + title, () => deleteBoard(key, title), '');
        remove.disabled = !canUseCloud || boardsBusy;
        actions.append(remove);
      }
      row.append(details, actions);
      list.append(row);
    }
    $('boardsMessage').textContent = !canUseCloud ? 'Shared storage is unavailable.' :
      entries.length ? '' : 'No shared boards yet.';
  } catch {
    $('boardsMessage').textContent = 'Browser storage is unavailable.';
  }
}

async function boardAction(progress, action) {
  if (boardsBusy || creating) return;
  boardsBusy = true;
  renderBoards();
  $('boardsMessage').textContent = progress;
  let message = '';
  try {
    await action();
  } catch (error) {
    message = error.message;
  } finally {
    boardsBusy = false;
    renderBoards();
    if (message) $('boardsMessage').textContent = message;
  }
}

function deleteBoard(key, title) {
  if (boardsBusy || !configured) return;
  const token = read(ownerKey(key))?.token;
  if (!token || !confirm(`Permanently delete “${title}” for everyone?`)) return;
  return boardAction('Deleting board…', async () => {
    const deleted = await rpc('mindboard_delete', { p_key: key, p_owner: token });
    if (deleted !== true) throw Error('This browser could not authorize deletion.');
    removeStored(ownerKey(key));
    removeStored(roomKey(key));
    removeStored(roomKey(key) + '.hideCompleted');
    for (const name of Object.keys(localStorage)) {
      if (name.startsWith(queueKey(key))) removeStored(name);
    }
    if (key === room) {
      pending = [];
      initialized = false;
      boardUnavailable = true;
      celebrations.clear();
      openBoard(null);
    }
  });
}

$('myBoards').onclick = () => {
  renderBoards();
  boardsDialog.showModal();
};
boardsDialog.addEventListener('cancel', event => {
  if (boardsBusy) event.preventDefault();
});
$('localBoard').onclick = () => openBoard(null);
$('newBoard').onclick = () => boardAction('Creating board…', async () => {
  const { key } = await createSharedBoard({ ...blank(), title: 'Untitled board' });
  openBoard(key);
});
