// Persistence and validation at the boundary: localStorage, backup files, share links.
import { STORAGE_KEY, SHARE_PARAM, APP_NAME } from './config.js?v=17';
import { ICON_IDS, GENERIC_ICON } from './chore-icon-ids.js?v=17';
import { MAX_MEMBERS, MIN_MEMBERS, MAX_CHORES, RECAP_MAX, weekStartOf, emptyState, splitChores, buildWeekTasks } from './core.js?v=17';

const NAME_MAX = 24;
const KNOWN_ICONS = new Set(ICON_IDS);
/** Icon id for a chore, from the generated known list only. Chores outside the library (custom ones) get the generic icon. */
export const iconFor = (choreId) => (typeof choreId === 'string' && choreId !== GENERIC_ICON && KNOWN_ICONS.has(choreId) ? choreId : GENERIC_ICON);
const CHORE_NAME_MAX = 40;

const GRAPHEMES = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
/** Cut to at most max UTF-16 units (the old limit, matching input maxlength) without splitting a character. */
export function clipText(s, max) {
  if (s.length <= max) return s;
  const parts = GRAPHEMES ? Array.from(GRAPHEMES.segment(s), (x) => x.segment) : Array.from(s);
  let out = '';
  for (const p of parts) {
    if (out.length + p.length > max) break;
    out += p;
  }
  return out;
}
export function cleanText(s, max) {
  if (typeof s !== 'string') return '';
  return clipText(s.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim(), max).trim();
}
const isNum = (n, lo, hi) => typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi;
const isIso = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(s);
const isTaskId = (s) => typeof s === 'string' && /^[A-Za-z0-9_:.-]{1,160}$/.test(s);
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
function dedupeById(list) {
  const seen = new Set();
  return list.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)));
}

export function validMember(m) {
  if (!m || !isId(m.id)) return null;
  const name = cleanText(m.name, NAME_MAX);
  if (!name || (m.share !== 1 && m.share !== 0.5)) return null;
  // v16: everyone gets an equal share. Old Half (0.5) still loads, as an equal share; the saved format keeps share: 1.
  return { id: m.id, name, share: 1 };
}

export function validChore(c, memberIds) {
  if (!c || !isId(c.id)) return null;
  const name = cleanText(c.name, CHORE_NAME_MAX);
  if (!name || !isNum(c.minutes, 1, 600) || !isNum(c.timesPerWeek, 0.25, 14)) return null;
  const assigneeId = memberIds.has(c.assigneeId) ? c.assigneeId : null;
  return {
    id: c.id, name,
    room: cleanText(c.room, 20) || 'Household',
    icon: iconFor(c.id), // stored or imported icon text (old emoji) is ignored
    minutes: Math.round(c.minutes),
    timesPerWeek: c.timesPerWeek,
    assigneeId,
    pinned: !!c.pinned && !!assigneeId,
  };
}

/** Validate a whole state from storage or a backup. Returns a clean state or null. */
export function validateState(raw, todayIso) {
  if (!raw || typeof raw !== 'object' || raw.version !== 1) return null;
  const h = raw.household || {};
  const members = (Array.isArray(h.members) ? h.members : []).map(validMember).filter(Boolean).slice(0, MAX_MEMBERS);
  const ids = new Set(members.map((m) => m.id));
  if (ids.size !== members.length) return null;
  const chores = dedupeById((Array.isArray(h.chores) ? h.chores : []).map((c) => validChore(c, ids)).filter(Boolean)).slice(0, MAX_CHORES);
  const phase = raw.phase === 'ready' && members.length >= MIN_MEMBERS ? 'ready' : 'onboarding';
  const base = emptyState(todayIso);
  if (phase !== 'ready') return base;
  const choreIds = new Set(chores.map((c) => c.id));
  const w = isObj(raw.week) ? raw.week : {};
  const start = isIso(w.start) && weekStartOf(w.start) === w.start ? w.start : weekStartOf(todayIso);
  // Keep stored owners; only place chores whose owner is missing (a reload must not re-split).
  const split = splitChores(members, chores, { keepAssigned: true });
  const byChore = new Map(split.map((c) => [c.id, c.assigneeId]));
  const formerNames = {};
  if (isObj(w.formerNames)) for (const [k, v] of Object.entries(w.formerNames)) if (isId(k) && !ids.has(k) && cleanText(v, NAME_MAX)) formerNames[k] = cleanText(v, NAME_MAX);
  let tasks = (Array.isArray(w.tasks) ? w.tasks : [])
    .filter((t) => isObj(t) && isTaskId(t.id) && choreIds.has(t.choreId) && isNum(t.day, 0, 6) && Number.isInteger(t.day) && isNum(t.minutes, 1, 600))
    .map((t) => {
      const done = !!t.done;
      // A removed member keeps credit for what they finished; their open tasks go to the chore's owner.
      const keep = ids.has(t.assigneeId) || (done && Object.hasOwn(formerNames, t.assigneeId));
      const swapped = !!t.swapped && keep;
      return {
        id: t.id, choreId: t.choreId, day: t.day, assigneeId: keep ? t.assigneeId : byChore.get(t.choreId), minutes: t.minutes, done, swapped,
        // 1.1 flags, stored only when set (v10 ignores them): let go, how a moved task moved, carried over from last week.
        ...(t.letGo === true && !done ? { letGo: true } : {}),
        ...(swapped && (t.moved === 'handover' || t.moved === 'trade') ? { moved: t.moved } : {}),
        ...(t.carried === true ? { carried: true } : {}),
      };
    });
  tasks = dedupeById(tasks);
  // Partial first week (set up midweek); older saves have none and are full weeks.
  const firstDay = Number.isInteger(w.firstDay) && w.firstDay > 0 && w.firstDay <= 6 ? w.firstDay : 0;
  if (!Array.isArray(w.tasks)) tasks = buildWeekTasks(split, start, firstDay);
  const history = (Array.isArray(raw.history) ? raw.history : []).filter((e) => isObj(e) && isIso(e.weekStart)).slice(0, 52).map((e) => ({
    weekStart: e.weekStart,
    members: (Array.isArray(e.members) ? e.members : []).filter(isObj).slice(0, 16).map((m) => ({ id: String(m.id).slice(0, 64), name: cleanText(m.name, NAME_MAX), assigned: +m.assigned || 0, done: +m.done || 0 })),
    tasksDone: +e.tasksDone || 0, tasksTotal: +e.tasksTotal || 0, minutesDone: +e.minutesDone || 0, minutesTotal: +e.minutesTotal || 0,
  }));
  const s = raw.streak || {};
  const recap = validRecap(raw.recap, start, choreIds);
  // Preview: per-day records for the daily streak. Odd entries are dropped, never the household.
  const dayLog = (Array.isArray(raw.dayLog) ? raw.dayLog : [])
    .filter((e) => isObj(e) && isIso(e.d) && isNum(e.t, 0, 1e4) && isNum(e.n, 0, 1e4))
    .map((e) => ({ d: e.d, t: Math.floor(e.t), n: Math.min(Math.floor(e.n), Math.floor(e.t)) }))
    .slice(-371);
  return {
    ...base,
    phase,
    household: { name: cleanText(h.name, 30), members, chores: split },
    week: firstDay ? { start, firstDay, tasks, formerNames } : { start, tasks, formerNames },
    history,
    ...(dayLog.length ? { dayLog } : {}),
    streak: {
      current: isNum(s.current, 0, 1e4) ? Math.floor(s.current) : 0,
      best: isNum(s.best, 0, 1e4) ? Math.floor(s.best) : 0,
      ...(isIso(s.lastWeek) ? { lastWeek: s.lastWeek } : {}),
      ...(isNum(s.skippedWeeks, 0, 1e4) ? { skippedWeeks: Math.floor(s.skippedWeeks) } : {}),
    },
    ...(recap ? { recap } : {}),
  };
}

const RECAP_WHY = new Set(['kept', 'reset', 'skipped', 'short']);
const count = (n) => (isNum(n, 0, 1e5) ? Math.floor(n) : 0);
/** The Monday recap card, only for the week it was made for. Anything odd drops the card, never the household. */
function validRecap(r, weekStart, choreIds) {
  if (!isObj(r) || r.forWeek !== weekStart || !isIso(r.weekStart) || !RECAP_WHY.has(r.why)) return null;
  const missed = (Array.isArray(r.missed) ? r.missed : []).filter((x) => isObj(x) && choreIds.has(x.choreId) && isNum(x.minutes, 1, 600)).slice(0, RECAP_MAX)
    .map((x) => ({ choreId: x.choreId, assigneeId: isId(x.assigneeId) ? x.assigneeId : null, minutes: x.minutes, ...(x.carried === true ? { carried: true } : {}) }));
  return {
    weekStart: r.weekStart, forWeek: r.forWeek, why: r.why,
    streak: count(r.streak), skipped: count(r.skipped), days: isNum(r.days, 1, 7) ? Math.floor(r.days) : 7,
    tasksDone: count(r.tasksDone), tasksTotal: count(r.tasksTotal), minutesDone: count(r.minutesDone),
    missed, more: count(r.more),
  };
}

// ---------- localStorage ----------
/** Where an unreadable or partly invalid save is kept, untouched, before the app writes over it. */
export const ORIGINAL_KEY = STORAGE_KEY + ':original';
const countOf = (x) => (Array.isArray(x) ? x.length : 0);
/**
 * Load with a damage report. problem: null | 'unreadable' (nothing usable) | 'partial' (some people,
 * chores or tasks were dropped). On a problem the stored text is copied to ORIGINAL_KEY once
 * (an earlier copy is never overwritten), so nothing is lost when the app saves again.
 */
export function loadStateChecked(storage, todayIso) {
  let text = null;
  try { text = storage.getItem(STORAGE_KEY); } catch { /* storage blocked */ }
  if (!text) return { state: emptyState(todayIso), problem: null, lost: null, hadHalf: false };
  let raw = null;
  let state = null;
  try { raw = JSON.parse(text); state = validateState(raw, todayIso); } catch { /* unreadable */ }
  let problem = state ? null : 'unreadable';
  let lost = null;
  if (state && state.phase === 'ready' && isObj(raw.household)) {
    lost = {
      members: Math.max(0, countOf(raw.household.members) - state.household.members.length),
      chores: Math.max(0, countOf(raw.household.chores) - state.household.chores.length),
      tasks: Math.max(0, countOf(raw.week && raw.week.tasks) - state.week.tasks.length),
    };
    if (lost.members || lost.chores || lost.tasks) problem = 'partial';
    else lost = null;
  }
  if (problem) {
    try { if (storage.getItem(ORIGINAL_KEY) == null) storage.setItem(ORIGINAL_KEY, text); } catch { /* best effort */ }
  }
  return { state: state || emptyState(todayIso), problem, lost, hadHalf: !!state && state.phase === 'ready' && hadHalfShare(raw) };
}
/** True when saved data (state, backup state or draft) had a v15 Half share (0.5), now loaded as equal. */
export function hadHalfShare(raw) {
  const ms = raw && isObj(raw.household) && Array.isArray(raw.household.members) ? raw.household.members : raw && Array.isArray(raw.members) ? raw.members : [];
  return ms.some((m) => isObj(m) && m.share === 0.5);
}
export function loadState(storage, todayIso) {
  return loadStateChecked(storage, todayIso).state;
}
export function readOriginal(storage) {
  try { return storage.getItem(ORIGINAL_KEY); } catch { return null; }
}
export function saveState(storage, state) {
  const { undo, ...rest } = state;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(rest));
    return true;
  } catch {
    return false;
  }
}
export function clearState(storage) {
  storage.removeItem(STORAGE_KEY);
  storage.removeItem(ORIGINAL_KEY);
  clearDraft(storage);
}

// ---------- setup draft (before "Start my week") ----------
/** Setup in progress lives under its own key, never in the household save, so it can't overwrite a household. */
export const DRAFT_KEY = STORAGE_KEY + ':draft';
const DRAFT_SCREENS = ['setup1', 'library', 'setup3'];
export function saveDraft(storage, draft, screen) {
  const data = {
    v: 1, screen: DRAFT_SCREENS.includes(screen) ? screen : 'setup1',
    name: draft.name, members: draft.members, chores: [...draft.selected.values()],
    pins: draft.pins || {}, owners: draft.owners || {}, fromShare: !!draft.fromShare,
  };
  try { storage.setItem(DRAFT_KEY, JSON.stringify(data)); return true; } catch { return false; }
}
export function clearDraft(storage) {
  try { storage.removeItem(DRAFT_KEY); } catch { /* storage blocked */ }
}
/** The saved setup draft, validated, as { draft, screen }, or null. Names may still be empty mid-setup. */
export function loadDraft(storage) {
  let raw = null;
  try { raw = JSON.parse(storage.getItem(DRAFT_KEY) || 'null'); } catch { return null; }
  if (!isObj(raw) || raw.v !== 1 || !Array.isArray(raw.members)) return null;
  const members = raw.members.slice(0, MAX_MEMBERS).filter((m) => isObj(m) && isId(m.id) && (m.share === 1 || m.share === 0.5))
    .map((m) => ({ id: m.id, name: typeof m.name === 'string' ? clipText(m.name.replace(/[\u0000-\u001f\u007f<>]/g, ''), NAME_MAX) : '', share: 1 }));
  const ids = new Set(members.map((m) => m.id));
  if (members.length < MIN_MEMBERS || ids.size !== members.length) return null;
  const chores = dedupeById((Array.isArray(raw.chores) ? raw.chores : []).map((c) => validChore({ ...c, assigneeId: null, pinned: false }, ids)).filter(Boolean)).slice(0, MAX_CHORES);
  const choreIds = new Set(chores.map((c) => c.id));
  const picks = (o) => Object.fromEntries(Object.entries(isObj(o) ? o : {}).filter(([k, v]) => choreIds.has(k) && ids.has(v)));
  let screen = DRAFT_SCREENS.includes(raw.screen) ? raw.screen : 'setup1';
  if (screen === 'setup3' && !chores.length) screen = 'library';
  return {
    screen,
    draft: { name: cleanText(raw.name, 30), members, selected: new Map(chores.map((c) => [c.id, c])), pins: picks(raw.pins), owners: picks(raw.owners), fromShare: !!raw.fromShare },
  };
}

// ---------- backup ----------
export function backupText(state) {
  const { undo, ...rest } = state;
  return JSON.stringify({ app: APP_NAME, kind: 'backup', savedAt: new Date().toISOString(), state: rest }, null, 1);
}
export function parseBackup(text, todayIso) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { error: 'That file isn\u2019t a backup we can read.' };
  }
  let state = null;
  try {
    state = validateState(data && data.kind === 'backup' ? data.state : data, todayIso);
  } catch {
    return { error: 'That file isn\u2019t a backup we can read.' };
  }
  if (!state || state.phase !== 'ready') return { error: 'That file doesn\u2019t contain a household.' };
  return { state };
}

// ---------- share link (setup only, in the URL fragment) ----------
function toB64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64Url(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function setupPayload(state) {
  const { members, chores, name } = state.household;
  const idx = new Map(members.map((m, i) => [m.id, i]));
  return {
    v: 1,
    n: name,
    m: members.map((m) => [m.name, m.share]),
    // [id, name, room, icon, minutes, timesPerWeek, pinnedTo (-1 if not pinned), owner] so the copy matches the sender's split.
    c: chores.map((c) => [c.id, c.name, c.room, iconFor(c.id), c.minutes, c.timesPerWeek, c.pinned ? idx.get(c.assigneeId) : -1, idx.has(c.assigneeId) ? idx.get(c.assigneeId) : -1]),
  };
}

export function shareLink(state, baseUrl) {
  const url = new URL(baseUrl);
  url.search = '';
  url.hash = SHARE_PARAM + '=' + toB64Url(JSON.stringify(setupPayload(state)));
  return url.toString();
}

/** Accepts a full link, a bare fragment, or the encoded part. Returns { setup } or { error }. */
export function parseShare(input) {
  if (typeof input !== 'string' || input.length > 20000) return { error: 'That link is too long.' };
  const m = input.trim().match(new RegExp('(?:^|[#&])' + SHARE_PARAM + '=([A-Za-z0-9_-]+)'));
  const code = m ? m[1] : /^[A-Za-z0-9_-]{8,}$/.test(input.trim()) ? input.trim() : null;
  if (!code) return { error: 'That doesn\u2019t look like a share link.' };
  let p;
  try {
    p = JSON.parse(fromB64Url(code));
  } catch {
    return { error: 'That share link is damaged or incomplete.' };
  }
  if (!p || p.v !== 1 || !Array.isArray(p.m) || !Array.isArray(p.c)) return { error: 'That share link is damaged or incomplete.' };
  const members = p.m.slice(0, MAX_MEMBERS).map((x, i) => validMember({ id: 'm' + (i + 1), name: Array.isArray(x) ? x[0] : '', share: Array.isArray(x) ? x[1] : 0 }));
  if (!members.length || members.some((x) => !x)) return { error: 'That share link has no valid people.' };
  const ids = new Set(members.map((x) => x.id));
  const seen = new Set();
  const chores = [];
  for (const x of p.c.slice(0, MAX_CHORES)) {
    if (!Array.isArray(x)) continue;
    const [id, name, room, icon, minutes, timesPerWeek, pin, owner] = x;
    const idxOk = (n) => Number.isInteger(n) && n >= 0 && n < members.length;
    const pinned = idxOk(pin);
    const assigneeId = pinned ? members[pin].id : idxOk(owner) ? members[owner].id : null;
    const c = validChore({ id, name, room, icon, minutes, timesPerWeek, assigneeId, pinned }, ids);
    if (c && !seen.has(c.id)) {
      seen.add(c.id);
      chores.push(c);
    }
  }
  return { setup: { name: cleanText(p.n, 30), members, chores } };
}
