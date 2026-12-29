// Chorely core: pure logic. No DOM, no storage, no clock reads (dates are passed in).

export const MAX_MEMBERS = 8;
export const MIN_MEMBERS = 1;
export const GOOD_WEEK_RATE = 0.7; // share of tasks done that keeps the household streak going
export const BALANCED_WITHIN_MIN = 10;
export const HISTORY_LIMIT = 52;
export const UNDO_LIMIT = 10;
export const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// ---------- dates (local calendar days as YYYY-MM-DD) ----------
const pad = (n) => String(n).padStart(2, '0');
export function toIso(date) {
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}
function isoParts(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return [y, m, d];
}
function isoToUtcMs(iso) {
  const [y, m, d] = isoParts(iso);
  return Date.UTC(y, m - 1, d);
}
export function addDays(iso, n) {
  const dt = new Date(isoToUtcMs(iso) + n * 86400000);
  return dt.getUTCFullYear() + '-' + pad(dt.getUTCMonth() + 1) + '-' + pad(dt.getUTCDate());
}
export function daysBetween(a, b) {
  return Math.round((isoToUtcMs(b) - isoToUtcMs(a)) / 86400000);
}
/** Local Monday of the week that holds the date (Date or YYYY-MM-DD). */
export function weekStartOf(dateOrIso) {
  const iso = typeof dateOrIso === 'string' ? dateOrIso : toIso(dateOrIso);
  const dow = new Date(isoToUtcMs(iso)).getUTCDay(); // 0 Sun .. 6 Sat
  return addDays(iso, -((dow + 6) % 7));
}
const EPOCH_MONDAY = '1970-01-05';
export function weekIndex(weekStartIso) {
  return Math.floor(daysBetween(EPOCH_MONDAY, weekStartIso) / 7);
}

// ---------- chores and split ----------
export const weeklyMinutes = (chore) => chore.minutes * chore.timesPerWeek;
export const totalWeeklyMinutes = (chores) => chores.reduce((s, c) => s + weeklyMinutes(c), 0);

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Target weekly minutes per member id: total x share / sum of shares. */
export function targets(members, chores) {
  const total = totalWeeklyMinutes(chores);
  const shareSum = members.reduce((s, m) => s + m.share, 0) || 1;
  const out = {};
  for (const m of members) out[m.id] = (total * m.share) / shareSum;
  return out;
}

/** Average weekly minutes per member id from chore assignments. */
export function loads(members, chores) {
  const out = {};
  for (const m of members) out[m.id] = 0;
  for (const c of chores) if (c.assigneeId in out) out[c.assigneeId] += weeklyMinutes(c);
  return out;
}

/**
 * Fair split. Pinned chores keep their assignee (if that member still exists); with keepAssigned,
 * every chore that already has a valid assignee keeps it and only the rest are placed.
 * Free chores go longest first to the member whose (load + chore) / share would be lowest,
 * so each step lands closest to the share-weighted targets.
 * Ties: the larger share, then member order. Deterministic; never mutates its input.
 * Returns a new chores array (same order as input).
 */
export function splitChores(members, chores, { keepAssigned = false } = {}) {
  if (!members.length) return chores.map((c) => ({ ...c, assigneeId: null, pinned: false }));
  const ids = new Set(members.map((m) => m.id));
  const load = {};
  for (const m of members) load[m.id] = 0;
  const result = chores.map((c) => ({ ...c }));
  const free = [];
  for (const c of result) {
    if (ids.has(c.assigneeId) && (c.pinned || keepAssigned)) load[c.assigneeId] += weeklyMinutes(c);
    else {
      c.pinned = false;
      free.push(c);
    }
  }
  free.sort((a, b) => weeklyMinutes(b) - weeklyMinutes(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const c of free) {
    const w = weeklyMinutes(c);
    let best = members[0];
    for (const m of members) {
      const r = (load[m.id] + w) / m.share;
      const rb = (load[best.id] + w) / best.share;
      if (r < rb - 1e-9 || (Math.abs(r - rb) <= 1e-9 && m.share > best.share)) best = m;
    }
    c.assigneeId = best.id;
    load[best.id] += weeklyMinutes(c);
  }
  return result;
}

/** Neutral balance summary. Never ranks people. */
export function balanceStatus(members, chores) {
  const t = targets(members, chores);
  const l = loads(members, chores);
  let gap = 0;
  for (const m of members) gap = Math.max(gap, Math.abs(l[m.id] - t[m.id]));
  gap = Math.round(gap);
  return { balanced: gap <= BALANCED_WITHIN_MIN, gap, targets: t, loads: l, total: totalWeeklyMinutes(chores) };
}

// ---------- scheduling ----------
/** How many times a chore happens in a given week. Handles 0.5 (every 2 weeks), 0.25 (every 4) and in-between values. */
export function occurrencesInWeek(chore, weekStartIso) {
  const t = Math.max(0, chore.timesPerWeek);
  const k = weekIndex(weekStartIso);
  const phase = (hash(chore.id) % 1000) / 1000;
  return Math.floor((k + 1) * t + phase + 1e-9) - Math.floor(k * t + phase + 1e-9);
}

/** Days (0 = Mon .. 6 = Sun) for n occurrences, spread over the week. */
export function spreadDays(choreId, n) {
  if (n <= 0) return [];
  const shift = hash(choreId + ':day') % 7;
  const days = [];
  for (let i = 0; i < n; i++) days.push((Math.floor((i * 7) / n) + shift) % 7);
  return days.sort((a, b) => a - b);
}

/**
 * Tasks for one week. firstDay > 0 is a partial first week (household set up midweek): each chore gets
 * its share of the remaining days (rounded), spread over firstDay..Sunday, so nothing starts overdue.
 */
/** Days for n occurrences spread over firstDay..Sunday (partial first week). */
function spreadOver(choreId, n, firstDay) {
  const left = 7 - firstDay;
  const shift = hash(choreId + ':day') % left;
  const days = [];
  for (let i = 0; i < n; i++) days.push(firstDay + ((Math.floor((i * left) / n) + shift) % left));
  return days.sort((a, b) => a - b);
}
/**
 * Chores due this week whose partial-week count rounds to 0 (e.g. weekly chores on a Friday setup).
 * About left/7 of them still happen once, so a short first week is never empty or thin. The pick is a
 * fixed per-chore rank (hash of the id), so adding or editing one chore moves at most one other.
 * At least one is kept when nothing else would be due.
 */
function partialExtras(chores, weekStartIso, left, counts) {
  const zero = chores.filter((c) => counts.get(c.id) === 0 && occurrencesInWeek(c, weekStartIso) > 0);
  if (!zero.length) return [];
  const others = [...counts.values()].reduce((a, b) => a + b, 0);
  const k = Math.max(Math.round((zero.length * left) / 7), others === 0 ? 1 : 0);
  const rank = (c) => hash(c.id + ':partial');
  return zero.sort((a, b) => rank(a) - rank(b) || (a.id < b.id ? -1 : 1)).slice(0, k).map((c) => c.id);
}
export function buildWeekTasks(chores, weekStartIso, firstDay = 0) {
  const tasks = [];
  const left = 7 - firstDay;
  const counts = new Map(chores.map((c) => {
    const full = occurrencesInWeek(c, weekStartIso);
    return [c.id, firstDay > 0 ? Math.min(left, Math.round((full * left) / 7)) : full];
  }));
  if (firstDay > 0) for (const id of partialExtras(chores, weekStartIso, left, counts)) counts.set(id, 1);
  for (const c of chores) {
    const n = counts.get(c.id);
    const days = firstDay > 0 ? spreadOver(c.id, n, firstDay) : spreadDays(c.id, n);
    days.forEach((day, i) => {
      tasks.push({ id: weekStartIso + ':' + c.id + ':' + i, choreId: c.id, day, assigneeId: c.assigneeId, minutes: c.minutes, done: false, swapped: false });
    });
  }
  return tasks.sort((a, b) => a.day - b.day || b.minutes - a.minutes || (a.id < b.id ? -1 : 1));
}

/**
 * Fair split of one partial week's tasks. Rounding a chore's count to the days left can skew the
 * chore-level split, so open tasks are placed one by one (longest first) on whoever stays closest
 * to their share-weighted target. Done, swapped and pinned-chore tasks keep their person and count.
 */
export function fairTasks(tasks, members, chores) {
  if (!members.length) return tasks;
  const ids = new Set(members.map((m) => m.id));
  const pinned = new Set(chores.filter((c) => c.pinned && ids.has(c.assigneeId)).map((c) => c.id));
  const load = {};
  for (const m of members) load[m.id] = 0;
  const out = tasks.map((t) => ({ ...t }));
  const free = [];
  for (const t of out) {
    if (ids.has(t.assigneeId) && (t.done || t.swapped || pinned.has(t.choreId))) load[t.assigneeId] += t.minutes;
    else free.push(t);
  }
  free.sort((a, b) => b.minutes - a.minutes || (a.id < b.id ? -1 : 1));
  for (const t of free) {
    let best = members[0];
    for (const m of members) {
      const r = (load[m.id] + t.minutes) / m.share;
      const rb = (load[best.id] + t.minutes) / best.share;
      if (r < rb - 1e-9 || (Math.abs(r - rb) <= 1e-9 && m.share > best.share)) best = m;
    }
    t.assigneeId = best.id;
    load[best.id] += t.minutes;
  }
  return out;
}

/** Rebuild this week's tasks after chores change, keeping check-offs and swaps. */
export function syncWeek(state) {
  const old = new Map(state.week.tasks.map((t) => [t.id, t]));
  const memberIds = new Set(state.household.members.map((m) => m.id));
  const firstDay = state.week.firstDay || 0;
  let tasks = buildWeekTasks(state.household.chores, state.week.start, firstDay).map((t) => {
    const prev = old.get(t.id);
    if (!prev) return t;
    const keepAssignee = (prev.swapped || prev.done) && memberIds.has(prev.assigneeId);
    return { ...t, done: prev.done, swapped: prev.swapped && keepAssignee, assigneeId: keepAssignee ? prev.assigneeId : t.assigneeId };
  });
  if (firstDay > 0) tasks = fairTasks(tasks, state.household.members, state.household.chores);
  return { ...state, week: { ...state.week, tasks } };
}

// ---------- state ----------
export function emptyState(todayIso) {
  return {
    version: 1,
    phase: 'onboarding',
    household: { name: '', members: [], chores: [] },
    week: { start: weekStartOf(todayIso), tasks: [] },
    history: [],
    streak: { current: 0, best: 0 },
    undo: [],
  };
}

/** Finish onboarding: place chores without an assignee (given assignees are kept), build the current week. */
export function startHousehold(state, { name, members, chores }, todayIso) {
  const split = splitChores(members, chores, { keepAssigned: true });
  const start = weekStartOf(todayIso);
  // Set up midweek: the first week runs from today to Sunday (no overdue chores). Later weeks are full Monday weeks.
  const firstDay = Math.min(6, Math.max(0, daysBetween(start, todayIso)));
  const tasks = firstDay > 0 ? fairTasks(buildWeekTasks(split, start, firstDay), members, split) : buildWeekTasks(split, start);
  return {
    ...state,
    phase: 'ready',
    household: { name, members, chores: split },
    week: firstDay > 0 ? { start, firstDay, tasks } : { start, tasks },
    undo: [],
  };
}

function snapshot(state) {
  return JSON.stringify({ household: state.household, week: state.week, history: state.history, streak: state.streak });
}
/** Apply a change and remember the previous state for undo. */
export function withUndo(state, label, change) {
  const next = change(state);
  if (next === state) return state;
  const undo = [...(state.undo || []), { label, snap: snapshot(state) }].slice(-UNDO_LIMIT);
  return { ...next, undo };
}
export function undo(state) {
  const stack = state.undo || [];
  if (!stack.length) return state;
  const last = stack[stack.length - 1];
  return { ...state, ...JSON.parse(last.snap), undo: stack.slice(0, -1) };
}
export const lastUndoLabel = (state) => (state.undo && state.undo.length ? state.undo[state.undo.length - 1].label : null);

const mapTask = (state, taskId, fn) => ({
  ...state,
  week: { ...state.week, tasks: state.week.tasks.map((t) => (t.id === taskId ? fn(t) : t)) },
});

export function toggleTask(state, taskId) {
  const t = state.week.tasks.find((x) => x.id === taskId);
  if (!t) return state;
  const isMember = state.household.members.some((m) => m.id === t.assigneeId);
  const owner = state.household.chores.find((c) => c.id === t.choreId)?.assigneeId;
  // Un-checking a removed member's task hands it back to the chore's current owner.
  const reopen = (x) => (t.done && !isMember && owner ? { ...x, done: false, assigneeId: owner, swapped: false } : { ...x, done: !x.done });
  return withUndo(state, t.done ? 'Marked not done' : 'Checked off', (s) => mapTask(s, taskId, reopen));
}

/** Hand one task to another member for this week only. */
export function handOverTask(state, taskId, memberId) {
  const t = state.week.tasks.find((x) => x.id === taskId);
  if (!t || t.assigneeId === memberId || !state.household.members.some((m) => m.id === memberId)) return state;
  return withUndo(state, 'Swapped', (s) => mapTask(s, taskId, (x) => ({ ...x, assigneeId: memberId, swapped: true })));
}

/** Trade two tasks between their assignees for this week only. */
export function swapTasks(state, taskIdA, taskIdB) {
  const a = state.week.tasks.find((x) => x.id === taskIdA);
  const b = state.week.tasks.find((x) => x.id === taskIdB);
  if (!a || !b || a.assigneeId === b.assigneeId) return state;
  return withUndo(state, 'Swapped', (s) => ({
    ...s,
    week: {
      ...s.week,
      tasks: s.week.tasks.map((t) =>
        t.id === a.id ? { ...t, assigneeId: b.assigneeId, swapped: true } : t.id === b.id ? { ...t, assigneeId: a.assigneeId, swapped: true } : t
      ),
    },
  }));
}

/** Weekly minutes per current member for this week's tasks (what a swap preview shows). Removed members' tasks count for no one. */
export function weekLoads(state, tasks = state.week.tasks) {
  const out = {};
  for (const m of state.household.members) out[m.id] = { assigned: 0, done: 0 };
  for (const t of tasks) {
    if (!out[t.assigneeId]) continue;
    out[t.assigneeId].assigned += t.minutes;
    if (t.done) out[t.assigneeId].done += t.minutes;
  }
  return out;
}

/** Preview of chore-level loads if a chore moved to another member. */
export function previewReassign(state, choreId, memberId) {
  const chores = state.household.chores.map((c) => (c.id === choreId ? { ...c, assigneeId: memberId } : c));
  return loads(state.household.members, chores);
}

/** Largest distance from target, in minutes, for a loads map. Lower is fairer. */
function spread(members, load, target) {
  return members.reduce((g, m) => Math.max(g, Math.abs(load[m.id] - target[m.id])), 0);
}
/**
 * "Move this chore for every week" options, fairest first. Each option names the receiver's new weekly
 * total and their target, which is all the sheet shows. Ties keep member order; the current owner is last.
 */
export function moveOptions(members, chores, choreId) {
  const chore = chores.find((c) => c.id === choreId);
  const target = targets(members, chores);
  return members.map((m, i) => {
    const after = loads(members, chores.map((c) => (c.id === choreId ? { ...c, assigneeId: m.id } : c)));
    return { memberId: m.id, current: chore.assigneeId === m.id, total: after[m.id], target: target[m.id], gap: spread(members, after, target), i };
  }).sort((a, b) => a.current - b.current || a.gap - b.gap || a.i - b.i);
}
/** Share-weighted targets for this week's tasks. */
export function weekTargets(state) {
  const total = state.week.tasks.filter((t) => state.household.members.some((m) => m.id === t.assigneeId)).reduce((s, t) => s + t.minutes, 0);
  const shareSum = state.household.members.reduce((s, m) => s + m.share, 0) || 1;
  const out = {};
  for (const m of state.household.members) out[m.id] = (total * m.share) / shareSum;
  return out;
}
const assignedMap = (state, tasks) => Object.fromEntries(Object.entries(weekLoads(state, tasks)).map(([k, v]) => [k, v.assigned]));
/** "Hand it over this week" options for a task, fairest first: receiver's new week total and target. */
export function handOverOptions(state, taskId) {
  const t = state.week.tasks.find((x) => x.id === taskId);
  const ms = state.household.members;
  const target = weekTargets(state);
  return ms.filter((m) => m.id !== t.assigneeId).map((m, i) => {
    const after = assignedMap(state, state.week.tasks.map((x) => (x.id === taskId ? { ...x, assigneeId: m.id } : x)));
    return { memberId: m.id, total: after[m.id], target: target[m.id], gap: spread(ms, after, target), i };
  }).sort((a, b) => a.gap - b.gap || a.i - b.i);
}
/** "Trade for one of theirs" options, fairest first. The receiver is the person who takes this task. */
export function tradeOptions(state, taskId) {
  const t = state.week.tasks.find((x) => x.id === taskId);
  const ms = state.household.members;
  const isMember = (id) => ms.some((m) => m.id === id);
  if (!t || !isMember(t.assigneeId)) return [];
  const target = weekTargets(state);
  return state.week.tasks
    .filter((x) => !x.done && x.assigneeId !== t.assigneeId && x.id !== t.id && isMember(x.assigneeId))
    .map((x, i) => {
      const after = assignedMap(state, state.week.tasks.map((y) => (y.id === t.id ? { ...y, assigneeId: x.assigneeId } : y.id === x.id ? { ...y, assigneeId: t.assigneeId } : y)));
      return { taskId: x.id, memberId: x.assigneeId, total: after[x.assigneeId], target: target[x.assigneeId], gap: spread(ms, after, target), i };
    })
    .sort((a, b) => a.gap - b.gap || a.i - b.i);
}

/** Manual reassignment: pins the chore to a member and updates open tasks this week. */
export function reassignChore(state, choreId, memberId) {
  const chore = state.household.chores.find((c) => c.id === choreId);
  if (!chore || !state.household.members.some((m) => m.id === memberId)) return state;
  if (chore.assigneeId === memberId && chore.pinned) return state;
  return withUndo(state, 'Reassigned', (s) => {
    const chores = s.household.chores.map((c) => (c.id === choreId ? { ...c, assigneeId: memberId, pinned: true } : c));
    const tasks = s.week.tasks.map((t) => (t.choreId === choreId && !t.done && !t.swapped ? { ...t, assigneeId: memberId } : t));
    return { ...s, household: { ...s.household, chores }, week: { ...s.week, tasks } };
  });
}

/** Re-run the split. clearPins also drops manual picks. */
export function rebalance(state, { clearPins = false } = {}) {
  return withUndo(state, 'Balanced the week', (s) => {
    const base = clearPins ? s.household.chores.map((c) => ({ ...c, pinned: false })) : s.household.chores;
    const chores = splitChores(s.household.members, base);
    return syncWeek({ ...s, household: { ...s.household, chores } });
  });
}

export function setChores(state, chores, label = 'Chores updated') {
  return withUndo(state, label, (s) => {
    const split = splitChores(s.household.members, chores);
    return syncWeek({ ...s, household: { ...s.household, chores: split } });
  });
}

export function updateMembers(state, members, label = 'Household updated') {
  return withUndo(state, label, (s) => {
    const ids = new Set(members.map((m) => m.id));
    const chores = s.household.chores.map((c) => (ids.has(c.assigneeId) ? c : { ...c, assigneeId: null, pinned: false }));
    return syncWeek({ ...s, household: { ...s.household, members, chores: splitChores(members, chores) } });
  });
}

export function addMember(state, member) {
  if (state.household.members.length >= MAX_MEMBERS) return state;
  return updateMembers(state, [...state.household.members, member], 'Added ' + member.name);
}

/** Remove a member safely: their chores and open tasks move to others; history is kept. */
export function removeMember(state, memberId) {
  const members = state.household.members.filter((m) => m.id !== memberId);
  if (members.length === state.household.members.length || members.length < MIN_MEMBERS) return state;
  const gone = state.household.members.find((m) => m.id === memberId);
  return withUndo(state, 'Removed ' + gone.name, (s) => {
    const chores = splitChores(
      members,
      s.household.chores.map((c) => (c.assigneeId === memberId ? { ...c, assigneeId: null, pinned: false } : c))
    );
    const byChore = new Map(chores.map((c) => [c.id, c.assigneeId]));
    const tasks = s.week.tasks.map((t) =>
      t.assigneeId === memberId && !t.done ? { ...t, assigneeId: byChore.get(t.choreId), swapped: false } : t
    );
    const formerNames = { ...(s.week.formerNames || {}), [memberId]: gone.name };
    return { ...s, household: { ...s.household, members, chores }, week: { ...s.week, tasks, formerNames } };
  });
}

// ---------- rollover, history, streak ----------
export function weekSummary(state) {
  const { tasks } = state.week;
  const names = { ...(state.week.formerNames || {}) };
  for (const m of state.household.members) names[m.id] = m.name;
  const per = {};
  for (const m of state.household.members) per[m.id] = { id: m.id, name: m.name, assigned: 0, done: 0 };
  for (const t of tasks) {
    const p = (per[t.assigneeId] ||= { id: t.assigneeId, name: names[t.assigneeId] || 'Former housemate', assigned: 0, done: 0 });
    p.assigned += t.minutes;
    if (t.done) p.done += t.minutes;
  }
  const done = tasks.filter((t) => t.done);
  return {
    weekStart: state.week.start,
    members: Object.values(per),
    tasksDone: done.length,
    tasksTotal: tasks.length,
    minutesDone: done.reduce((s, t) => s + t.minutes, 0),
    minutesTotal: tasks.reduce((s, t) => s + t.minutes, 0),
  };
}

export const isGoodWeek = (summary) => summary.tasksTotal > 0 && summary.tasksDone / summary.tasksTotal >= GOOD_WEEK_RATE - 1e-9;

/**
 * Close finished weeks and open the current one. Idempotent: same day in, same state out.
 * Skipped weeks (no app use) get no history entry and gently restart the streak.
 * A clock that moved backwards changes nothing.
 */
export function rollover(state, todayIso) {
  if (state.phase !== 'ready') return state;
  const current = weekStartOf(todayIso);
  if (daysBetween(state.week.start, current) <= 0) return state;
  const summary = weekSummary(state);
  const history = summary.tasksTotal > 0 ? [summary, ...state.history].slice(0, HISTORY_LIMIT) : state.history;
  const skipped = daysBetween(state.week.start, current) / 7 - 1;
  let streakNow = isGoodWeek(summary) ? state.streak.current + 1 : 0;
  if (skipped > 0) streakNow = 0;
  const streak = { current: streakNow, best: Math.max(state.streak.best, streakNow), lastWeek: summary.weekStart, skippedWeeks: skipped };
  return {
    ...state,
    history,
    streak,
    week: { start: current, tasks: buildWeekTasks(state.household.chores, current) },
    undo: [],
  };
}

// ---------- views ----------
export function todayIndex(state, todayIso) {
  return Math.min(6, Math.max(0, daysBetween(state.week.start, todayIso)));
}
export function tasksForDay(state, day) {
  return state.week.tasks.filter((t) => t.day === day);
}
export function openEarlier(state, todayIso) {
  const d = todayIndex(state, todayIso);
  return state.week.tasks.filter((t) => t.day < d && !t.done);
}
