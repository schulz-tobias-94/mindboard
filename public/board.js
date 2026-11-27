const clone = x => structuredClone(x);
const defaultCardWidth = 302;
const minCardWidth = 260;
const maxCardWidth = 760;
const cardWidth = value => Number.isFinite(value)
  ? Math.max(minCardWidth, Math.min(maxCardWidth, Math.round(value))) : defaultCardWidth;
const taskUrgency = value => Number.isInteger(value) && value >= 1 && value <= 5 ? value : null;
const maxBoardBytes = 1000000;
const fitsBoard = board => new TextEncoder().encode(JSON.stringify(board)).length <= maxBoardBytes;
const orderedJSON = value => JSON.stringify(value, (_, item) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
    : item);
const sameValue = (a, b) => orderedJSON(a) === orderedJSON(b);
const id = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), v => v.toString(16).padStart(2, '0')).join('');
const roomId = () => id() + id(),
  colors = ['#8271bd', '#497fb6', '#be9147', '#41947d', '#b76f91', '#648898', '#8b8f49'];
const makeTask = (text, done = false) => ({
  id: id(),
  text,
  done
});
const sample = () => ({
  title: 'Our project',
  groups: [{
    id: id(),
    title: 'Planning',
    color: 0,
    x: -515,
    y: -325,
    tasks: [makeTask('Define goals', true), makeTask('Create concept'), makeTask('Set deadlines')]
  }, {
    id: id(),
    title: 'Development',
    color: 1,
    x: 213,
    y: -325,
    tasks: [makeTask('Set up environment', true), makeTask('Build prototype'), makeTask('Implement features')]
  }, {
    id: id(),
    title: 'Organization',
    color: 2,
    x: -515,
    y: 103,
    tasks: [makeTask('Assign responsibilities', true), makeTask('Order materials'), makeTask('Schedule meeting')]
  }, {
    id: id(),
    title: 'Testing',
    color: 3,
    x: 213,
    y: 103,
    tasks: [makeTask('Test prototype'), makeTask('Collect feedback'), makeTask('Fix issues')]
  }]
});
const blank = () => ({
  title: 'Our project',
  groups: []
});
const string = (x, n) => typeof x === 'string' ? x.slice(0, n) : '';
function normalize(x) {
  if (!x || !Array.isArray(x.groups)) throw Error('Invalid board file');
  const seen = new Set();
  const unique = v => {
    let k = typeof v === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(v) && !seen.has(v) ? v : id();
    seen.add(k);
    return k;
  };
  return {
    title: string(x.title, 100) || 'Our project',
    groups: x.groups.filter(g => g && typeof g === 'object').slice(0, 150).map((g, i) => ({
      id: unique(g.id),
      title: string(g.title, 100) || 'New group',
      color: Number.isInteger(g.color) ? (g.color % colors.length + colors.length) % colors.length : i % colors.length,
      x: Number.isFinite(g.x) ? Math.max(-12000, Math.min(12000, g.x)) : 0,
      y: Number.isFinite(g.y) ? Math.max(-12000, Math.min(12000, g.y)) : 0,
      tasks: (Array.isArray(g.tasks) ? g.tasks : []).filter(t => t && typeof t === 'object').slice(0, 300).map(t => {
        const taskId = unique(t.id);
        const subtasks = (Array.isArray(t.subtasks) ? t.subtasks : [])
          .filter(child => child && typeof child === 'object').slice(0, 300)
          .map(child => ({ id: unique(child.id), text: string(child.text, 300) || 'New subtask', done: child.done === true }));
        return {
          id: taskId,
          text: string(t.text, 300) || 'New task',
          done: subtasks.length ? subtasks.every(child => child.done) : t.done === true,
          ...(taskUrgency(t.urgency) !== null ? { urgency: t.urgency } : {}),
          ...(subtasks.length ? { subtasks } : {})
        };
      }),
      ...(cardWidth(g.width) !== defaultCardWidth ? { width: cardWidth(g.width) } : {})
    }))
  };
}

function readChange(board, change) {
  if (change.type === 'replace') return board;
  if (change.type === 'title') return board.title;
  const group = board.groups.find(group => group.id === (change.group?.id ?? change.g));
  if (change.type === 'addGroup' || change.type === 'removeGroup') return group ?? null;
  if (change.type === 'removeSubtask' && !group) return null;
  if (change.type === 'removeTask' && !group) return null;
  if (!group) return undefined;
  if (change.type === 'groupTitle') return group.title;
  if (change.type === 'groupWidth') return cardWidth(group.width);
  if (change.type === 'move') return [group.x, group.y];
  if (change.type === 'taskOrder') return group.tasks.map(task => task.id).filter(id => change.order.includes(id));
  const task = group.tasks.find(task => task.id === (change.task?.id ?? change.t));
  if (change.type === 'addTask' || change.type === 'removeTask') return task ?? null;
  if (change.type === 'urgency') return task ? taskUrgency(task.urgency) : undefined;
  if (change.type === 'done') return task?.subtasks?.length ? undefined : task?.done;
  if (change.type === 'taskText') return task?.text;
  const child = task?.subtasks?.find(child => child.id === (change.subtask?.id ?? change.s));
  if (change.type === 'removeSubtask') return child ?? null;
  if (change.type === 'addSubtask') return task ? child ?? null : undefined;
  return change.type === 'subtaskDone' ? child?.done : child?.text;
}

function intendedValue(change) {
  switch (change.type) {
    case 'replace': return change.board;
    case 'taskOrder': return change.order;
    case 'groupWidth': return change.width;
    case 'urgency': return change.urgency;
    case 'move': return [change.x, change.y];
    case 'addGroup': return change.group;
    case 'addTask': return change.task;
    case 'addSubtask': return change.subtask;
    case 'removeSubtask': return null;
    case 'subtaskDone': return change.done;
    case 'removeGroup':
    case 'removeTask': return null;
    case 'done': return change.done;
    default: return change.text;
  }
}

function canApply(board, change, current) {
  if (current === undefined) return false;
  if (change.type === 'taskOrder') return current.length === change.order.length;
  if (change.type === 'addGroup') return current === null && board.groups.length < 150;
  if (change.type === 'addSubtask') {
    const task = board.groups.find(group => group.id === change.g)?.tasks.find(task => task.id === change.t);
    return current === null && (task?.subtasks?.length ?? 0) < 300;
  }
  if (change.type === 'addTask') {
    const group = board.groups.find(group => group.id === change.g);
    return current === null && group.tasks.length < 300;
  }
  return true;
}

function rebase(base, pending) {
  let next = clone(base);
  let applied = 0;
  let changed = false;
  for (const entry of pending) {
    const { change, before } = entry;
    const current = readChange(next, change);
    if (sameValue(current, intendedValue(change))) {
      applied++;
      continue;
    }
    const allowed = canApply(next, change, current);
    if (!allowed || !sameValue(current, before)) {
      return { next, applied, changed, conflict: { entry, current: clone(current), allowed } };
    }
    const candidate = apply(clone(next), change);
    if (!fitsBoard(candidate) && !change.type.startsWith('remove')) {
      return { next, applied, changed, conflict: { entry, current: clone(current), allowed: false, tooLarge: true } };
    }
    next = candidate;
    applied++;
    changed = true;
  }
  return { next, applied, changed, conflict: null };
}
function apply(b, o) {
  if (o.type === 'replace') return clone(o.board);
  if (o.type === 'title') {
    b.title = o.text;
    return b;
  }
  if (o.type === 'addGroup') {
    if (!b.groups.some(g => g.id === o.group.id)) b.groups.push(clone(o.group));
    return b;
  }
  const g = b.groups.find(g => g.id === o.g);
  if (!g) return b;
  switch (o.type) {
    case 'removeGroup':
      b.groups = b.groups.filter(x => x.id !== o.g);
      break;
    case 'groupTitle':
      g.title = o.text;
      break;
    case 'groupWidth': {
      const width = cardWidth(o.width);
      if (width === defaultCardWidth) delete g.width;
      else g.width = width;
      break;
    }
    case 'move':
      g.x = o.x;
      g.y = o.y;
      break;
    case 'taskOrder': {
      const tasks = new Map(g.tasks.map(task => [task.id, task]));
      if (new Set(o.order).size !== o.order.length || !o.order.every(id => tasks.has(id))) break;
      const ordered = new Set(o.order);
      let index = 0;
      g.tasks = g.tasks.map(task => ordered.has(task.id) ? tasks.get(o.order[index++]) : task);
      break;
    }
    case 'addTask':
      if (!g.tasks.some(t => t.id === o.task.id)) g.tasks.push(clone(o.task));
      break;
    case 'removeTask':
      g.tasks = g.tasks.filter(t => t.id !== o.t);
      break;
    case 'taskText':
      {
        const t = g.tasks.find(t => t.id === o.t);
        if (t) t.text = o.text;
        break;
      }
    case 'urgency': {
      const task = g.tasks.find(task => task.id === o.t);
      if (task) {
        const level = taskUrgency(o.urgency);
        if (level === null) delete task.urgency;
        else task.urgency = level;
      }
      break;
    }
    case 'addSubtask':
    case 'removeSubtask':
    case 'subtaskDone':
    case 'subtaskText': {
      const task = g.tasks.find(task => task.id === o.t);
      if (!task) break;
      const subtasks = task.subtasks ?? [];
      const child = subtasks.find(child => child.id === (o.subtask?.id ?? o.s));
      if (o.type === 'addSubtask' && !child && subtasks.length < 300) subtasks.push(clone(o.subtask));
      if (o.type === 'removeSubtask' && child) subtasks.splice(subtasks.indexOf(child), 1);
      if (o.type === 'subtaskDone' && child) child.done = o.done;
      if (o.type === 'subtaskText' && child) child.text = o.text;
      if (subtasks.length) {
        task.subtasks = subtasks;
        task.done = subtasks.every(child => child.done);
      } else {
        delete task.subtasks;
      }
      break;
    }
    case 'done':
      {
        const t = g.tasks.find(t => t.id === o.t);
        if (t && !t.subtasks?.length) t.done = o.done;
        break;
      }
  }
  return b;
}
