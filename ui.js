// Chorely UI: renders screens into #app and wires events by delegation.
import { APP_NAME, TAGLINE, COPY, SHARE_PARAM, STORAGE_KEY } from './config.js?v=17';
import * as C from './core.js?v=17';
import * as S from './store.js?v=17';
import { CHORES as LIBRARY, PACKS, ROOMS, DEFAULT_PACK_ID } from './library.js?v=17';

// ---------- helpers ----------
const $app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const params = new URLSearchParams(location.search);
// Test hook: ?today=YYYY-MM-DD pins the calendar day (used by the browser test for rollover).
const todayIso = () => (/^\d{4}-\d{2}-\d{2}$/.test(params.get('today') || '') ? params.get('today') : C.toIso(new Date()));
const uid = (p) => p + Math.random().toString(36).slice(2, 9);
const FREQS = [[7, 'Daily'], [5, '5× a week'], [4, '4× a week'], [3, '3× a week'], [2, '2× a week'], [1, 'Weekly'], [0.5, 'Every 2 weeks'], [0.25, 'Monthly']];
const freqLabel = (t) => (t === 7 ? 'Daily' : t === 1 ? 'Weekly' : t === 0.5 ? 'Every 2 wks' : t === 0.25 ? 'Monthly' : t + '×/wk');
const fmtMin = (n) => Math.round(n);
// Chore icons: relative path, id resolved only from the generated known list (S.iconFor).
const choreIcon = (c, cls = '') => '<img class="cimg ' + cls + '" src="chore-icons/' + S.iconFor(c.id) + '.svg" alt="" width="48" height="48" decoding="async">';
const DAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const fmtDate = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

// ---------- state ----------
const loaded = S.loadStateChecked(localStorage, todayIso());
let state = loaded.state;
// The saved text this tab last read or wrote. If storage no longer matches, another tab saved since.
const readStored = () => { try { return localStorage.getItem(STORAGE_KEY); } catch { return null; } };
let lastText = readStored();
const ui = {
  screen: 'splash', introIdx: 0, tab: 'today', sheet: null, toast: null,
  draft: null, lib: null, person: 'all', shareNotice: false, equalNote: false,
};
if (loaded.hadHalf) { ui.equalNote = true; if (S.saveState(localStorage, state)) lastText = readStored(); }
const memberName = (id) => state.household.members.find((m) => m.id === id)?.name || state.week.formerNames?.[id] || 'Former housemate';
const choreOf = (id) => state.household.chores.find((c) => c.id === id);

// Save. force skips the other-tab check (explicit replace actions: Start my week, restore).
function commit(next, { toast, force = false } = {}) {
  if (next === state) return;
  if (!force && readStored() !== lastText) return syncFromStorage('Another tab changed this household, so that tap wasn\u2019t saved. This is the latest.');
  state = next;
  if (!persist()) saveFailed();
  else if (toast) ui.toast = toast;
  render();
}
function persist() {
  const ok = S.saveState(localStorage, state);
  if (ok) lastText = readStored();
  return ok;
}
// First failure in a session opens a sheet offering a backup file; later ones are a toast.
function saveFailed() {
  if (saveFailed.shown) { ui.toast = { text: 'Couldn\u2019t save on this device. Storage may be full.' }; return; }
  saveFailed.shown = true;
  ui.sheet = { kind: 'info', title: 'Couldn\u2019t save on this device', html: '<p>Storage may be full or blocked. Your last change shows here but may be gone when the app closes. Save a backup file to keep your household safe.</p><div class="stack"><button class="btn primary" data-action="backup">Save a backup file</button></div>' };
}
// Another tab saved: adopt its state instead of writing over it.
function syncFromStorage(msg) {
  lastText = readStored();
  state = C.rollover(S.loadState(localStorage, todayIso()), todayIso());
  if (ui.sheet && ui.sheet.kind !== 'info') ui.sheet = null;
  if (state.phase === 'ready' && ['splash', 'intro', 'welcome'].includes(ui.screen)) ui.screen = 'home';
  if (state.phase !== 'ready' && ui.screen === 'home') ui.screen = 'welcome';
  ui.toast = { text: msg };
  render();
}
window.addEventListener('storage', (e) => {
  if ((e.key === STORAGE_KEY || e.key === null) && readStored() !== lastText) syncFromStorage('Updated from another tab.');
});
// Ask the browser to keep this site's storage (best effort; Safari may decide on its own).
function askPersist() {
  try {
    if (askPersist.done || !navigator.storage || !navigator.storage.persist) return;
    askPersist.done = true;
    navigator.storage.persisted().then((p) => (p ? true : navigator.storage.persist())).catch(() => {});
  } catch { /* not supported */ }
}
// How long toasts stay in total, including the fade at the end: check-off/uncheck 1.5 s,
// other Undo toasts 4 s, plain messages 3.5 s. TOAST_FADE_MS matches .toast.fading in styles.css.
export const TOAST_MS = { check: 1500, undo: 4000, plain: 3500 };
export const TOAST_FADE_MS = 250;
function commitWithUndo(next) {
  const label = C.lastUndoLabel(next);
  const ms = label === 'Checked off' || label === 'Marked not done' ? TOAST_MS.check : TOAST_MS.undo;
  const text = label === 'Checked off' ? 'Done' : label === 'Marked not done' ? 'Not done' : label;
  commit(next, { toast: label && next !== state ? { text, undo: true, ms } : null });
}

// ---------- drafts ----------
function newDraft() {
  const pack = PACKS.find((p) => p.id === DEFAULT_PACK_ID);
  return {
    name: '',
    members: [{ id: 'm1', name: '', share: 1 }, { id: 'm2', name: '', share: 1 }],
    selected: new Map((pack ? pack.choreIds : []).map((id) => [id, libChore(id)])),
    pack: pack ? pack.id : null,
    pins: {},
    fromShare: false,
  };
}
const libChore = (id) => ({ ...LIBRARY.find((c) => c.id === id), assigneeId: null, pinned: false });
function libState(selected, mode) {
  return { selected, mode, q: '', room: 'All', pack: mode === 'setup' ? ui.draft?.pack ?? null : null };
}
// Chores taken out in the library this session, with any edited minutes and frequency, so adding them back restores the edits.
let stash = new Map();
const libAdd = (id) => stash.get(id) || libChore(id);
function libRemove(id) { const c = ui.lib.selected.get(id); if (c) stash.set(id, c); ui.lib.selected.delete(id); }
// A pack-removal Undo restores the whole earlier selection, so it goes stale once the selection changes again.
function dropPackUndo() { if (ui.toast && ui.toast.packUndo) ui.toast = null; }
function setPack(id) { ui.lib.pack = id; if (ui.lib.mode === 'setup' && ui.draft) ui.draft.pack = id; }

// ---------- components ----------
// Avatar text: the name's initial; a default "Person N" member shows their number. Unnamed rows show nothing yet.
const avatarText = (m) => {
  const n = (m.name || '').trim();
  const d = /^Person (\d+)$/.exec(n);
  return d ? d[1] : n ? n.charAt(0).toUpperCase() : '';
};
const peopleNow = () => (ui.draft && ui.screen !== 'home' && ui.screen !== 'people' ? ui.draft.members : state.household.members);
// When two people share an initial, show first names instead (critique 8).
// Shortest label that no one else in the household shares: "S", then two-letter initials ("SL" for Sam Lee,
// "Sa" for Sasha), then the first name, then the full name. Two people never end up with the same badge.
const labelCandidates = (m) => {
  const n = (m.name || '').trim();
  const one = avatarText(m);
  if (!n || /^Person \d+$/.test(n)) return [one];
  const w = n.split(/\s+/);
  const two = w.length > 1 ? w[0].charAt(0).toUpperCase() + w[w.length - 1].charAt(0).toUpperCase() : n.charAt(0).toUpperCase() + (n.charAt(1) || '').toLowerCase();
  return [one, two, w[0], n];
};
export function avatarLabel(m, people) {
  const others = people.filter((x) => x.id !== m.id && (x.name || '').trim());
  const cands = labelCandidates(m);
  for (const c of cands) if (c && !others.some((x) => labelCandidates(x).slice(0, cands.indexOf(c) + 1).includes(c))) return c;
  return cands[cands.length - 1];
}
// One neutral style for everyone (v16): a light warm-gray circle with ink initials; longer labels become a pill.
const avatar = (m, size = '') => {
  const t = size === 'edit' ? avatarText(m) : avatarLabel(m, peopleNow());
  return '<span class="av ' + (t.length > 2 ? 'name ' : t.length === 2 ? 'two ' : '') + size + '" aria-hidden="true">' + esc(t) + '</span>';
};
const backBtn = (action) => '<button class="icon-btn" data-action="' + action + '" aria-label="Back"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg></button>';
function stepHeader(n, back) {
  return '<div class="step-head">' + backBtn(back) + '<div class="bars" role="img" aria-label="Step ' + n + ' of 3">' + [1, 2, 3].map((i) => '<i class="' + (i <= n ? 'on' : '') + '"></i>').join('') + '</div></div>';
}
const logo = (cls = '') => '<span class="logo ' + cls + '" aria-hidden="true"><svg viewBox="0 0 64 64" width="60%" height="60%"><path d="M10 30 32 12l22 18" fill="none" stroke="#FF6B6B" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 28v22a4 4 0 0 0 4 4h24a4 4 0 0 0 4-4V28" fill="#FFFFFF" stroke="#FF6B6B" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="M23 39.5l6.5 6.5L42 33" fill="none" stroke="#3B2A2F" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
const chev = '<span class="chev" aria-hidden="true">\u203a</span>';
const BUILD = new URL(import.meta.url).searchParams.get('v') || '';
const minLine = (minutes, tpw) => fmtMin(minutes) + ' min \u00b7 ' + freqLabel(tpw);
// One-time hints, kept apart from the household (never in backups or share links).
const HINT_KEY = 'chorely:hints';
function hintOnce(id, text) {
  ui.hints = ui.hints || {};
  if (ui.hints[id] === undefined) {
    let seen = {};
    try { seen = JSON.parse(localStorage.getItem(HINT_KEY) || '{}') || {}; } catch { /* blocked */ }
    ui.hints[id] = !seen[id];
    if (!seen[id]) { seen[id] = 1; try { localStorage.setItem(HINT_KEY, JSON.stringify(seen)); } catch { /* blocked */ } }
  }
  return ui.hints[id] ? '<div class="hint" role="note" data-testid="hint"><span class="hint-tag">Tip</span><span class="hint-tx">' + esc(text) + '</span><button class="hint-x" data-action="hint-dismiss" data-id="' + esc(id) + '" aria-label="Dismiss tip">\u00d7</button></div>' : '';
}

// One scale for every row on a screen, so equal minutes draw equal bars.
/** A short key above the bars, so they say what they measure. */
const barKey = (week) => '<p class="bar-key" aria-hidden="true">' + (week ? '<span><i class="k load"></i>Chores this week</span><span><i class="k done-part"></i>Done</span>' : '<span><i class="k load"></i>Minutes a week</span>') + '</p>';
const barScale = (st, members) => Math.max(1, ...members.map((m) => Math.max(st.targets[m.id], st.loads[m.id]))) * 1.15;
/** One person: neutral initial, name, minutes, a thin neutral bar. No share, no target. */
function personRow(m, minutes, scale, { chips = '', action = '', open = false, extra = '', label = '', done = null } = {}) {
  const w = Math.min(100, (minutes / scale) * 100);
  const dw = done == null ? 0 : Math.min(w, (done / scale) * 100);
  const top = avatar(m) + '<span class="nm"><b>' + esc(m.name) + '</b></span><span class="mins">' + fmtMin(minutes) + ' min</span>';
  return '<div class="pc" data-member="' + esc(m.id) + '"><div class="pc-top">' + top + '</div>' +
    '<div class="bar' + (done == null ? '' : ' has-done') + '" role="img" aria-label="' + esc(m.name) + ': ' + fmtMin(minutes) + ' minutes' + (done == null ? ' a week' : ', ' + fmtMin(done) + ' done') + '"><i class="load" style="width:' + w + '%"></i>' + (done == null ? '' : '<i class="done-part" style="width:' + dw + '%"></i>') + '</div>' + extra +
    (action ? '<button class="more-chores" data-action="' + action + '" data-id="' + esc(m.id) + '" aria-expanded="' + open + '">' + esc(label) + ' ' + (open ? '\u2304' : '\u203a') + '</button>' : '') +
    (!action || open ? chips : '') + '</div>';
}
/** The one status line: even, or who has more (2 people: "Sam has 20 min more"; more: "… than Alex"). */
function verdict(st, members, evenText) {
  if (st.balanced || members.length < 2) return evenText;
  const sorted = [...members].sort((a, b) => st.loads[b.id] - st.loads[a.id]);
  const hi = sorted[0];
  const lo = sorted[sorted.length - 1];
  const diff = fmtMin(st.loads[hi.id] - st.loads[lo.id]);
  return diff <= 0 ? evenText : COPY.hasMore(hi.name, diff, members.length > 2 ? lo.name : '');
}

// ---------- screens ----------
function splash() {
  return '<section class="screen splash" aria-label="' + esc(APP_NAME) + '"><div class="splash-center">' + logo('big') + '<h1 class="brand">' + esc(APP_NAME) + '</h1></div></section>';
}

// Intro art, in COPY.intro order (split, library). Files come from scripts/import-intro-art.mjs.
export const INTRO_ART = ['intro/intro-split.svg', 'intro/intro-library.svg'];
function intro() {
  const slides = COPY.intro;
  return '<section class="screen intro">' +
    '<div class="top-row"><span></span><span class="top-actions"><button class="link skip" data-action="to-welcome">Skip</button></span></div>' +
    '<div class="intro-track" id="intro-track" tabindex="0" role="region" aria-roledescription="carousel" aria-label="Introduction, use arrow keys or swipe">' +
      slides.map((s, j) => '<div class="intro-slide" role="group" aria-roledescription="slide" aria-label="' + (j + 1) + ' of ' + slides.length + '" data-i="' + j + '">' +
        '<div class="intro-art"><img src="' + INTRO_ART[j] + '" alt="" width="300" height="300" decoding="async"></div>' +
        '<div class="intro-copy"><h2>' + esc(s.title) + '</h2></div></div>').join('') +
    '</div>' +
    '<div class="dots" aria-label="Intro slides">' + slides.map((_, j) => '<button class="dot" data-action="intro-go" data-i="' + j + '" aria-label="Slide ' + (j + 1) + '"></button>').join('') + '</div>' +
    '<div class="bottom"><button class="btn primary" id="intro-next" data-action="intro-next">Next</button></div></section>';
}
function introChrome() {
  const i = ui.introIdx;
  const last = i === COPY.intro.length - 1;
  $app.querySelectorAll('.intro .dot').forEach((d, j) => { d.classList.toggle('on', j === i); d.toggleAttribute('aria-current', j === i); });
  $app.querySelectorAll('.intro-slide').forEach((s, j) => { s.toggleAttribute('inert', j !== i); s.setAttribute('aria-hidden', j === i ? 'false' : 'true'); });
  const show = (el, on) => { if (el) { el.classList.toggle('gone', !on); el.toggleAttribute('inert', !on); el.setAttribute('aria-hidden', on ? 'false' : 'true'); } };
  show($app.querySelector('.intro .skip'), !last);
  const next = document.getElementById('intro-next');
  if (next) next.textContent = last ? 'Get Started' : 'Next';
}
// While a Next/dot/arrow scroll animates, ignore the cards it passes on the way (introGo.target).
function introGo(i, smooth = true) {
  const track = document.getElementById('intro-track');
  ui.introIdx = Math.max(0, Math.min(COPY.intro.length - 1, i));
  introGo.target = ui.introIdx;
  clearTimeout(introGo.t);
  introGo.t = setTimeout(() => { introGo.target = null; }, 1200);
  introChrome();
  if (!track) return;
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  track.scrollTo({ left: ui.introIdx * track.clientWidth, behavior: smooth && !reduce ? 'smooth' : 'auto' });
}
// After a full render, restore the track to the current card and listen for swipes.
function introMount() {
  const track = document.getElementById('intro-track');
  if (!track) return;
  track.scrollLeft = ui.introIdx * track.clientWidth;
  introChrome();
  let target = null;
  track.addEventListener('scroll', () => {
    cancelAnimationFrame(target);
    target = requestAnimationFrame(() => {
      const w = track.clientWidth || 1;
      const i = Math.round(track.scrollLeft / w);
      if (introGo.target != null) { if (i === introGo.target && Math.abs(track.scrollLeft - i * w) < 2) introGo.target = null; return; }
      // Only adopt the swiped-to card once the track has settled near it, so a Next tap mid-animation wins.
      if (i !== ui.introIdx && Math.abs(track.scrollLeft - i * w) < w * 0.1) { ui.introIdx = i; introChrome(); }
    });
  }, { passive: true });
  // A finger on the track takes over from any button-driven scroll.
  track.addEventListener('touchstart', () => { introGo.target = null; }, { passive: true });
  track.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); introGo(ui.introIdx + 1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); introGo(ui.introIdx - 1); }
  });
  // If an illustration is missing, hide the broken-image box rather than showing it.
  track.querySelectorAll('img').forEach((img) => img.addEventListener('error', () => img.classList.add('missing'), { once: true }));
}

function welcome() {
  return '<section class="screen welcome"><div class="hero">' + logo('mid') + '<h1>' + esc(COPY.welcomeTitle) + '</h1><p>' + esc(COPY.welcomeBody) + '</p></div>' +
    '<div class="stack">' +
    '<button class="btn primary" data-action="start-setup">' + esc(COPY.welcomeCta) + '</button>' +
    '<button class="link quiet" data-action="welcome-more">' + esc(COPY.welcomeMore) + '</button>' +
    '<p class="fine">Use first names or nicknames. Nothing leaves this phone unless you share a link or save a backup.</p>' +
    '</div></section>';
}
const xBtn = (i, name) => '<button class="icon-btn sm rm" data-action="remove-person" data-i="' + i + '" aria-label="Remove ' + esc(name || 'person') + '">\u2715</button>';
const namedCount = (ms) => ms.filter((m) => S.cleanText(m.name, 24)).length;
function setup1() {
  const d = ui.draft;
  return '<section class="screen setup">' + stepHeader(1, d.replacing ? 'cancel-share' : 'to-welcome') +
    '<div class="head"><h1>Who lives here?</h1>' + headSub() + '</div>' +
    (d.fromShare ? '<p class="note">Copied from a share link. Your own copy; it won\u2019t sync.' + (d.replacing ? ' Your household stays saved until you tap \u201cStart my week\u201d.' : '') + '</p>' : '') +
    (d.replacing ? '<button class="link quiet" data-action="cancel-share">Cancel and keep my household</button>' : '') +
    '<label class="lbl small" for="home-name">Home name</label>' +
    '<div class="field"><input id="home-name" data-field="home-name" maxlength="30" placeholder="Our home" value="' + esc(d.name) + '" autocomplete="off"></div>' +
    '<div class="people-list">' + d.members.map((m, i) =>
      '<div class="person' + (m.name.trim() ? ' has-text' : '') + '">' + avatar(m) + '<label class="sr" for="pn-' + i + '">Name of person ' + (i + 1) + '</label><input id="pn-' + i + '" class="pname" data-field="member-name" data-i="' + i + '" maxlength="24" placeholder="' + (i === 0 ? 'Add your name' : 'Add name') + '" value="' + esc(m.name) + '" autocomplete="off">' +
      (d.members.length > C.MIN_MEMBERS ? xBtn(i, m.name) : '') + '</div>').join('') + '</div>' +
    (d.members.length < C.MAX_MEMBERS ? '<button class="link add-person" data-action="people-plus">+ Add person</button>' : '') +
    '<div class="bottom sticky"><button class="btn primary" id="setup-next1" data-action="setup-next1"' + (namedCount(d.members) >= C.MIN_MEMBERS ? '' : ' disabled') + '>Continue</button></div></section>';
}

function libraryGrid() {
  const L = ui.lib;
  const q = L.q.trim().toLowerCase();
  const custom = [...L.selected.values()].filter((c) => !LIBRARY.some((x) => x.id === c.id));
  const all = [...custom, ...LIBRARY.map((c) => L.selected.get(c.id) || c)];
  const list = all.filter((c) => (L.room === 'All' || c.room === L.room) && (!q || c.name.toLowerCase().includes(q) || c.room.toLowerCase().includes(q)));
  const tiles = list.map((c) => {
    const on = L.selected.has(c.id);
    // One check on a selected tile. Minutes and how often: one quiet gray line; on a selected tile it opens the edit sheet.
    return '<div class="tile ' + (on ? 'on' : '') + '"><button class="tile-main" data-action="toggle-chore" data-id="' + esc(c.id) + '" aria-pressed="' + on + '">' +
      '<span class="tic" aria-hidden="true">' + choreIcon(c) + '</span><span class="tx"><b>' + esc(c.name) + '</b>' + (on ? '' : '<span class="meta">' + minLine(c.minutes, c.timesPerWeek) + '</span>') + '</span>' + (on ? '<span class="tick" aria-hidden="true"></span>' : '') + '</button>' +
      (on ? '<button class="edit meta" data-action="edit-chore" data-id="' + esc(c.id) + '" aria-label="Edit minutes for ' + esc(c.name) + '">' + minLine(c.minutes, c.timesPerWeek) + '</button>' : '') + '</div>';
  }).join('');
  return tiles + '<button class="tile add" data-action="add-custom"><span class="tic" aria-hidden="true">+</span><span class="tx"><b>Add your own</b></span></button>' +
    (list.length ? '' : '<p class="empty">No chores match. Try another word, or add your own.</p>');
}
function libraryTotals() {
  const chosen = [...ui.lib.selected.values()];
  return fmtMin(C.totalWeeklyMinutes(chosen)) + ' min a week';
}
function libraryButton() {
  const L = ui.lib;
  const n = L.selected.size;
  return L.mode === 'setup' ? 'Next \u00b7 ' + n + ' chore' + (n === 1 ? '' : 's') : 'Done';
}
function library() {
  const L = ui.lib;
  const setup = L.mode === 'setup';
  const packs = PACKS.map((p) => {
    const on = L.pack === p.id;
    return '<button class="pack ' + (on ? 'on' : '') + '" data-action="toggle-pack" data-id="' + esc(p.id) + '" aria-pressed="' + on + '">' + esc(p.name) + '</button>';
  }).join('');
  return '<section class="screen library">' + (setup ? stepHeader(2, 'back-setup1') : '<div class="step-head">' + backBtn('leave-library') + '</div>') +
    '<div class="head"><h1>' + (setup ? 'Pick your chores' : 'Your chores') + '</h1>' + headSub() + '</div>' +
    '<div class="search"><label class="sr" for="lib-q">Search chores</label><input id="lib-q" type="search" data-field="lib-q" placeholder="Search chores" value="' + esc(L.q) + '" autocomplete="off"></div>' +
    '<div class="chips" role="group" aria-label="Filter by room">' + ['All', ...ROOMS].map((r) => '<button class="chip ' + (L.room === r ? 'on' : '') + '" data-action="room" data-room="' + esc(r) + '" aria-pressed="' + (L.room === r) + '">' + esc(r) + '</button>').join('') + '</div>' +
    '<div class="packs" role="group" aria-label="Starter packs">' + packs + '</div>' +
    '<div class="grid" id="lib-grid">' + libraryGrid() + '</div>' +
    '<div class="bottom sticky"><div class="next-bar"><small class="tot" id="lib-tot" aria-live="polite">' + libraryTotals() + '</small><button class="btn primary" id="lib-next" data-action="' + (setup ? 'setup-next2' : 'leave-library') + '"' + (L.selected.size ? '' : ' disabled') + '>' + libraryButton() + '</button></div></div></section>';
}

// Draft chores carry manual picks (pins) and, for a share-link copy, the sender's owners.
function draftChores() {
  const d = ui.draft;
  const owners = d.owners || {};
  return [...d.selected.values()].map((c) => ({ ...c, assigneeId: d.pins[c.id] || owners[c.id] || null, pinned: !!d.pins[c.id] }));
}
function draftSplit() {
  return C.splitChores(ui.draft.members, draftChores(), { keepAssigned: true });
}
function chipsFor(chores, memberId, action) {
  return '<div class="cchips">' + chores.filter((c) => c.assigneeId === memberId).sort((a, b) => C.weeklyMinutes(b) - C.weeklyMinutes(a))
    .map((c) => '<button class="cchip" data-action="' + action + '" data-id="' + esc(c.id) + '">' + esc(c.name) + '</button>').join('') + '</div>';
}
function setup3() {
  const d = ui.draft;
  const chores = draftSplit();
  const st = C.balanceStatus(d.members, chores);
  const scale = barScale(st, d.members);
  const moved = Object.keys(d.pins).length || Object.keys(d.owners || {}).length;
  return '<section class="screen split">' + stepHeader(3, 'back-setup2') +
    '<div class="head"><h1>Your split</h1>' + headSub() + '<p class="status" role="status">' + esc(verdict(st, d.members, COPY.evenSplit(fmtMin(st.total / (d.members.length || 1))))) + '</p>' +
    (moved && !st.balanced ? '<button class="link quiet" data-action="draft-balance">Balance the week</button>' : '') + '</div>' +
    hintOnce('split-preview', 'Tap a chore to move it.') + barKey(false) +
    '<div class="people-rows">' + d.members.map((m) => personRow(m, st.loads[m.id], scale, { chips: chipsFor(chores, m.id, 'draft-move') })).join('') + '</div>' +
    '<div class="bottom sticky"><button class="btn primary" data-action="start-week">Start my week</button></div></section>';
}

// ---------- home tabs ----------
const letGoLink = (ids, label) => '<button class="link letgo-btn" data-action="let-go" data-ids="' + esc(ids.join(' ')) + '" aria-label="' + esc(label) + '">Let go</button>';
// Screen-reader route to the hold preview ("More options"), visually hidden.
const moreBtn = (id, group = '') => '<button class="sr more-btn" data-action="task-peek" data-id="' + esc(id) + '"' + (group ? ' data-group="' + esc(group) + '"' : '') + ' aria-haspopup="dialog">More options</button>';
// One-time quiet hint until the first preview opens (kept apart from the household, like other hints).
const HOLD_HINT_KEY = 'chorely:hold-hint';
function holdHintDone() {
  if (ui.holdHintDone) return true;
  try { return localStorage.getItem(HOLD_HINT_KEY) === '1'; } catch { return false; }
}
function holdHintHtml() {
  return holdHintDone() ? '' : '<p class="hold-hint" data-testid="hold-hint">Hold a chore for more</p>';
}
function markHoldHintDone() {
  ui.holdHintDone = true;
  try { localStorage.setItem(HOLD_HINT_KEY, '1'); } catch { /* blocked */ }
}
const checkSvg = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
/** A chore row: check circle, (icon), name, one quiet gray line, neutral initial. */
function taskRow(t, { icon = true, line = '', letGo = false, missed = false, hideOwner = false } = {}) {
  const c = choreOf(t.choreId);
  if (!c) return '';
  const m = { id: t.assigneeId, name: memberName(t.assigneeId) };
  const sub = line || (t.minutes + ' min');
  return '<li class="task ' + (t.done ? 'done' : t.letGo ? 'letgo' : '') + (missed ? ' missed' : '') + '">' +
    '<button class="check" data-action="toggle-task" data-id="' + esc(t.id) + '" role="checkbox" aria-checked="' + t.done + '" aria-label="' + esc(c.name) + ', ' + esc(m.name) + '">' + checkSvg + '</button>' +
    '<button class="task-main" data-action="task-sheet" data-hold="1" aria-haspopup="dialog" data-id="' + esc(t.id) + '">' + (icon ? '<span class="tic" aria-hidden="true">' + choreIcon(c) + '</span>' : '') + '<span class="tx"><b>' + esc(c.name) + '</b><small>' + esc(sub) + '</small></span>' + (hideOwner ? '' : avatar(m, 'sm')) + '</button>' +
    (letGo ? letGoLink([t.id], 'Let go of ' + c.name + ' (' + DAY_LONG[t.day] + ')') : '') + moreBtn(t.id) + '</li>';
}
/** Missed chores: repeats of the same chore for the same person are one row, let go together. */
function missedRows(tasks, hideOwner = false) {
  const groups = new Map();
  for (const t of tasks) {
    const k = t.choreId + '|' + t.assigneeId;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  return [...groups.values()].map((g) => {
    if (g.length === 1) return taskRow(g[0], { line: 'Missed ' + DAY_LONG[g[0].day] + ' \u00b7 ' + g[0].minutes + ' min', letGo: true, missed: true, hideOwner });
    const c = choreOf(g[0].choreId);
    if (!c) return '';
    const m = { id: g[0].assigneeId, name: memberName(g[0].assigneeId) };
    return '<li class="task group missed" data-testid="missed-group">' +
      '<button class="task-main" data-action="task-sheet" data-hold="1" aria-haspopup="dialog" data-id="' + esc(g[0].id) + '" data-group="' + esc(g.map((t) => t.id).join(' ')) + '"><span class="tic" aria-hidden="true">' + choreIcon(c) + '</span><span class="tx"><b>' + esc(c.name) + '</b><small>Missed ' + g.map((t) => C.DAY_NAMES[t.day]).join(', ') + '</small></span>' + (hideOwner ? '' : avatar(m, 'sm')) + '</button>' +
      letGoLink(g.map((t) => t.id), 'Let go of all ' + g.length + ' ' + c.name) + moreBtn(g[0].id, g.map((t) => t.id).join(' ')) + '</li>';
  });
}
// Monday recap, opened from one line on Today: what got done, one plain streak line, then what can be carried over.
function recapBody() {
  const r = C.recapFor(state);
  if (!r) return '';
  // Preview: the daily streak is the only streak shown. Quiet, and it names a rest day if last week used one.
  const ds = C.dailyStreak(state, todayIso());
  const streak = (ds.current >= 2 ? ds.current + '-day streak.' : ds.current === 1 ? 'Daily streak: 1 day.' : 'A new daily streak starts with the next finished day.') +
    (C.restDayUsedIn(state, todayIso(), r.weekStart) ? ' Rest day used.' : '');
  const items = r.missed.map((x) => ({ x, c: choreOf(x.choreId), st: C.carryStatus(state, x) })).filter((i) => i.c && i.st !== 'gone');
  const carry = items.filter((i) => i.st === 'open' || i.st === 'carried');
  const back = items.filter((i) => i.st === 'due');
  const row = ({ x, c, st }) => '<li><span class="tx"><b>' + esc(c.name) + '</b><small>' + esc(memberName(x.assigneeId)) + ' \u00b7 ' + x.minutes + ' min</small></span>' +
    (st === 'open' ? '<button class="btn small" data-action="recap-carry" data-id="' + esc(c.id) + '" aria-label="Carry ' + esc(c.name) + ' over to today">Carry over</button>' : '<em class="tag">Added to today</em>') + '</li>';
  const open = carry.some((i) => i.st === 'open');
  return '<section class="recap" data-testid="recap"><h2 id="sheet-title">' + (r.skipped ? 'Week of ' + fmtDate(r.weekStart) : 'Last week') + '</h2>' +
    '<p class="recap-done"><b>' + r.tasksDone + ' of ' + r.tasksTotal + ' chores done</b> \u00b7 ' + fmtMin(r.minutesDone) + ' min together</p>' +
    '<p class="recap-streak">' + streak + '</p>' +
    (carry.length ? '<p class="lbl small">Not finished</p><ul class="recap-list">' + carry.slice(0, 5).map(row).join('') + '</ul>' +
      (carry.length > 5 ? '<details class="recap-more"><summary>And ' + (carry.length - 5) + ' more</summary><ul class="recap-list">' + carry.slice(5).map(row).join('') + '</ul></details>' : '') : '') +
    (back.length ? '<details class="recap-more recap-back" data-testid="recap-back"><summary>' + back.length + ' unfinished chore' + (back.length === 1 ? ' is' : 's are') + ' back this week on ' + (back.length === 1 ? 'its' : 'their') + ' own</summary><p class="fine">' + back.map((i) => esc(i.c.name)).join(', ') + '</p></details>' : '') +
    (r.more ? '<p class="fine">And ' + r.more + ' more not listed.</p>' : '') +
    '<div class="stack"><button class="btn primary" data-action="recap-dismiss">' + (open ? 'Let the rest go' : 'Got it') + '</button></div></section>';
}
function recapLine() {
  const r = C.recapFor(state);
  if (!r) return '';
  const canCarry = r.missed.some((x) => choreOf(x.choreId) && C.carryStatus(state, x) === 'open');
  return '<button class="link line recap-line" data-action="open-recap" data-testid="recap-line">Last week: ' + r.tasksDone + ' of ' + r.tasksTotal + ' done' + (canCarry ? ' \u00b7 Carry over' : '') + ' \u203a</button>';
}
const DAY_NAMES_SAFE = (d) => C.DAY_NAMES[d];
function personChips() {
  if (state.household.members.length < 2) return '';
  return '<div class="chips quiet" role="group" aria-label="Show chores for">' + [{ id: 'all', name: 'Everyone' }, ...state.household.members].map((m) =>
    '<button class="chip ' + (ui.person === m.id ? 'on' : '') + '" data-action="person" data-id="' + esc(m.id) + '" aria-pressed="' + (ui.person === m.id) + '">' + esc(m.name) + '</button>').join('') + '</div>';
}
const forPerson = (tasks) => (ui.person === 'all' ? tasks : tasks.filter((t) => t.assigneeId === ui.person));
function weekCounts() {
  const tasks = state.week.tasks;
  return { done: tasks.filter((t) => t.done).length, total: tasks.length, letGo: tasks.filter((t) => t.letGo).length };
}
/** The week's progress as one labeled line with a hairline bar; a tap opens the count and the streak goal. */
function weekLine() {
  const w = weekCounts();
  const pct = w.total ? Math.round((w.done / w.total) * 100) : 0;
  return '<button class="week-line" data-action="week-info" data-testid="week-line"><span>This week \u00b7 ' + w.done + ' of ' + w.total + ' done \u203a</span><span class="hair"><i style="width:' + pct + '%"></i></span></button>';
}
function weekInfoHtml() {
  const w = weekCounts();
  // Preview: one streak only, the daily one. The weekly count stays as plain progress.
  const ds = C.dailyStreak(state, todayIso());
  return '<p class="big-line">' + w.done + ' of ' + w.total + ' done' + (w.letGo ? ' \u00b7 ' + w.letGo + ' let go' : '') + '</p>' +
    '<p>' + (!w.total ? 'Nothing due before Monday. Your first full week starts then.' : 'A day counts toward the daily streak when every chore that day is done. One missed day a week is a rest day.') + '</p>' +
    '<p class="fine">' + (ds.current > 0 ? ds.current + '-day streak.' : 'No daily streak yet.') + ' Best: ' + ds.best + ' day' + (ds.best === 1 ? '' : 's') + '.</p>';
}
const EARLIER_SHOW = 3;
// Preview: done chores sink below open ones only when Today is next opened (tab switch, filter
// change or reload), never right after a tap, so a row never jumps under the finger.
let todayOrder = null;
function orderToday(today, d) {
  const key = state.week.start + '|' + d + '|' + ui.person;
  if (!todayOrder || todayOrder.key !== key) {
    const ids = [...today.filter((t) => !t.done), ...today.filter((t) => t.done)].map((t) => t.id);
    todayOrder = { key, ids };
  }
  const rank = new Map(todayOrder.ids.map((id, i) => [id, i]));
  for (const t of today) if (!rank.has(t.id)) { todayOrder.ids.push(t.id); rank.set(t.id, rank.size); }
  return [...today].sort((a, b) => rank.get(a.id) - rank.get(b.id));
}
function todayTab() {
  const d = C.todayIndex(state, todayIso());
  const today = forPerson(C.tasksForDay(state, d));
  const earlier = forPerson(C.openEarlier(state, todayIso()));
  const open = today.filter((t) => !t.done).length;
  const done = today.length - open;
  // Preview: owner badges hide when a person chip is picked, or when every chore on screen
  // (today and missed earlier) belongs to one person. On Everyone that one owner is named once.
  const owners = new Set([...today, ...earlier].map((t) => t.assigneeId));
  const oneOwner = owners.size === 1 && state.household.members.length > 1;
  const hideOwner = ui.person !== 'all' || oneOwner;
  const onceId = ui.person === 'all' && oneOwner ? [...owners][0] : null;
  const rows = orderToday(today, d);
  const groups = missedRows(earlier, hideOwner);
  const showAll = groups.length <= EARLIER_SHOW || ui.earlierOpen;
  // Preview: small, calm daily streak under the header line. Hidden below 2 days.
  const dsNow = C.dailyStreak(state, todayIso());
  const streakLine = dsNow.current >= 2 ? '<p class="day-streak" data-testid="day-streak">' + dsNow.current + '-day streak</p>' : '';
  const head = !today.length ? 'Nothing due today.'
    : open ? done + ' of ' + today.length + ' done today'
    : earlier.length ? 'Today\u2019s chores done' : 'All done today';
  const chips = personChips();
  const chipRow = onceId && chips
    ? '<div class="chips-row">' + chips + '<span class="owner-once" data-testid="owner-once">' + esc(memberName(onceId)) + '\u2019s chores</span></div>'
    : chips;
  return '<div class="tab-body today-body"><div class="today-head"><p class="hh hname">' + esc(state.household.name || 'Our home') + '</p><h1>' + DAY_LONG[d] + '</h1><p>' + head + '</p>' + streakLine + recapLine() + '</div>' +
    equalNote() + chipRow +
    '<ul class="tasks" aria-label="Today\u2019s chores">' + rows.map((t) => taskRow(t, { hideOwner })).join('') + '</ul>' +
    (groups.length ? (showAll ? '<h2 class="sec">Missed earlier</h2><ul class="tasks">' + groups.join('') + '</ul>' + (groups.length > EARLIER_SHOW ? '<button class="link quiet" data-action="earlier-toggle">Show fewer</button>' : '')
      : '<button class="link line sec-link" data-action="earlier-toggle" data-testid="earlier-line">' + groups.length + ' missed earlier \u203a</button>') : '') +
    holdHintHtml() + weekLine() + '</div>';
}
// Former Half households, first open: one note, with "Even it out" only when the split is uneven (critique 4).
function equalNote() {
  if (!ui.equalNote) return '';
  const uneven = !C.balanceStatus(state.household.members, state.household.chores).balanced;
  return '<div class="equal-note" role="status" data-testid="equal-note"><p>Everyone now has an equal share. Move chores to even it out.</p><div class="row-links">' +
    (uneven ? '<button class="btn small primary" data-action="even-out">Even it out</button>' : '') + '<button class="link quiet" data-action="equal-ok">OK</button></div></div>';
}
function weekTab() {
  const d = C.todayIndex(state, todayIso());
  const w = weekCounts();
  const pct = w.total ? Math.round((w.done / w.total) * 100) : 0;
  let html = '<div class="tab-body"><div class="today-head"><h1>This week</h1><p>' + fmtDate(state.week.start) + ' \u2013 ' + fmtDate(C.addDays(state.week.start, 6)) + '</p>' +
    '<button class="week-line top" data-action="week-info" data-testid="week-line"><span>' + w.done + ' of ' + w.total + ' done \u203a</span><span class="hair"><i style="width:' + pct + '%"></i></span></button></div>' + personChips();
  for (let i = 0; i < 7; i++) {
    const tasks = forPerson(C.tasksForDay(state, i)).filter((t) => !t.letGo);
    html += '<section class="day ' + (i === d ? 'is-today' : '') + (tasks.length ? '' : ' empty-day') + '"><h2 class="sec">' + DAY_LONG[i] + (i === d ? ' \u00b7 today' : '') + '</h2>' +
      (tasks.length ? '<ul class="tasks compact">' + tasks.map((t) => taskRow(t, { icon: false, missed: i < d && !t.done, line: (i < d && !t.done ? 'Missed \u00b7 ' : '') + t.minutes + ' min' })).join('') + '</ul>' : '') + '</section>';
  }
  return html + holdHintHtml() + '</div>';
}
// This week's chores per person, from this week's tasks (so a hand-over shows on the new owner). Name-only chips.
function weekChips(memberId) {
  const groups = new Map();
  for (const t of state.week.tasks) if (t.assigneeId === memberId && !t.letGo) (groups.get(t.choreId) || groups.set(t.choreId, []).get(t.choreId)).push(t);
  return '<div class="cchips">' + [...groups.values()].sort((a, b) => b.reduce((s, t) => s + t.minutes, 0) - a.reduce((s, t) => s + t.minutes, 0)).map((g) => {
    const c = choreOf(g[0].choreId);
    if (!c) return '';
    const open = g.find((t) => !t.done) || g[0];
    const allDone = g.every((t) => t.done);
    return '<button class="cchip' + (allDone ? ' done' : '') + '" data-action="task-sheet" data-id="' + esc(open.id) + '">' + (allDone ? '<span class="ck" aria-hidden="true">' + checkSvg + '</span><span class="sr">Done: </span>' : '') + esc(c.name) + '</button>';
  }).join('') + '</div>';
}
const choreCount = (n) => n + ' chore' + (n === 1 ? '' : 's');
function splitTab() {
  const { members, chores } = state.household;
  const plan = ui.splitView === 'plan';
  // Critique 1: chips stay visible for 2-3 people; at 4+ each row collapses behind "8 chores ›".
  const collapse = members.length >= 4;
  const toggle = '<div class="seg split-view quiet" role="group" aria-label="Show">' +
    [['week', 'This week'], ['plan', 'Every week']].map(([v, l]) => '<button class="' + ((plan ? 'plan' : 'week') === v ? 'on' : '') + '" data-action="split-view" data-view="' + v + '" aria-pressed="' + ((plan ? 'plan' : 'week') === v) + '">' + l + '</button>').join('') + '</div>';
  const opened = ui.splitOpen || {};
  const st = plan ? C.balanceStatus(members, chores) : C.weekBalance(state);
  const scale = barScale(st, members);
  const rows = members.map((m) => {
    const n = plan ? chores.filter((c) => c.assigneeId === m.id).length : new Set(state.week.tasks.filter((t) => t.assigneeId === m.id && !t.letGo).map((t) => t.choreId)).size;
    return personRow(m, st.loads[m.id], scale, {
      chips: plan ? chipsFor(chores, m.id, 'chore-move') : weekChips(m.id),
      action: collapse ? 'split-open' : '', open: !!opened[m.id], label: choreCount(n), done: plan ? null : ((st.done && st.done[m.id]) || 0),
      extra: !plan && (!collapse || opened[m.id]) && st.done && st.done[m.id] ? '<p class="pc-line">' + fmtMin(st.done[m.id]) + ' min done</p>' : '',
    });
  }).join('');
  return '<div class="tab-body"><div class="today-head"><h1>Fair split</h1><p class="status" role="status">' + esc(verdict(st, members, plan ? 'Even every week' : COPY.evenWeek)) + '</p></div>' + toggle +
    hintOnce('fair-split', plan ? 'Tap a chore to move it.' : 'Tap a chore to hand it over.') +
    barKey(!plan) + '<div class="people-rows">' + rows + '</div>' +
    (plan ? '<div class="stack"><button class="btn ghost" data-action="balance">Rebalance every-week plan</button></div>' : '') + '</div>';
}
function moreTab() {
  const item = (action, label, attrs = '') => '<li><button class="more-item" data-action="' + action + '"' + attrs + '><b>' + label + '</b>' + chev + '</button></li>';
  return '<div class="tab-body"><div class="today-head"><h1>More</h1></div><ul class="more">' +
    item('open-people', 'Household &amp; people') +
    item('open-library', 'Chores') +
    (state.history.length ? item('open-history', 'Past weeks') : '') +
    item('share-menu', 'Share') +
    item('backup-menu', 'Backup') +
    '</ul><div class="more-foot"><button class="link quiet" data-action="about">About &amp; privacy</button><p class="fine">Version ' + esc(BUILD) + '</p></div></div>';
}
// Thin monochrome line icons for the tab bar.
const TAB_ICON = {
  today: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>',
  week: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  split: '<path d="M12 4v16M6 20h12M5 8h14"/><path d="M5 8l-2.5 6h5zM19 8l-2.5 6h5z"/>',
  more: '<circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/>',
};
function home() {
  const tabs = [['today', 'Today'], ['week', 'Week'], ['split', 'Fair split'], ['more', 'More']];
  const body = { today: todayTab, week: weekTab, split: splitTab, more: moreTab }[ui.tab]();
  return '<section class="screen home"><main id="main">' + body + '</main>' +
    '<nav class="tabbar" aria-label="Main">' + tabs.map(([id, label]) => '<button data-action="tab" data-tab="' + id + '" class="' + (ui.tab === id ? 'on' : '') + '"' + (ui.tab === id ? ' aria-current="page"' : '') + '><svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + TAB_ICON[id] + '</svg>' + label + '</button>').join('') + '</nav></section>';
}

function people() {
  const ms = state.household.members;
  return '<section class="screen setup"><div class="step-head">' + backBtn('close-sub') + '</div>' +
    '<div class="head"><h1>Household &amp; people</h1><p>First names or nicknames only.</p></div>' +
    '<label class="lbl small" for="hh-name">Home name</label><div class="field"><input id="hh-name" data-field="hh-name" maxlength="30" value="' + esc(state.household.name) + '" placeholder="Our home"></div>' +
    '<div class="people-list">' +
    ms.map((m, i) => '<div class="person has-text">' + avatar(m) + '<label class="sr" for="mn-' + i + '">Name</label><input id="mn-' + i + '" class="pname" placeholder="Add name" data-field="live-member-name" data-id="' + esc(m.id) + '" maxlength="24" value="' + esc(m.name) + '">' +
      (ms.length > 1 ? '<button class="icon-btn sm" data-action="remove-member" data-id="' + esc(m.id) + '" aria-label="Remove ' + esc(m.name) + '">\u2715</button>' : '') + '</div>').join('') + '</div>' +
    (ms.length < C.MAX_MEMBERS ? '<button class="link add-person" data-action="add-member">+ Add person</button>' : '') + '</section>';
}
function historyScreen() {
  const h = state.history;
  return '<section class="screen setup"><div class="step-head">' + backBtn('close-sub') + '</div>' +
    '<div class="head"><h1>Past weeks</h1><p>Best daily streak: ' + C.dailyStreak(state, todayIso()).best + ' day' + (C.dailyStreak(state, todayIso()).best === 1 ? '' : 's') + '.</p></div>' +
    (h.length ? h.map((e) => '<details class="hist"><summary><b>Week of ' + fmtDate(e.weekStart) + '</b><span>' + e.tasksDone + ' of ' + e.tasksTotal + ' done</span></summary><ul>' +
      e.members.map((m) => '<li><span>' + esc(m.name) + '</span><span>' + fmtMin(m.done) + ' of ' + fmtMin(m.assigned) + ' min</span></li>').join('') + '</ul></details>').join('')
      : '<p class="empty">Your first week will show up here after it ends.</p>') + '</section>';
}


// ---------- how to share or get a chore list ----------
// Apple's current Safari steps (checked Dec 29, 2026): https://support.apple.com/guide/iphone/turn-a-website-into-an-app-iphea86e5236/ios
export const APPLE_HOME_SCREEN_URL = 'https://support.apple.com/guide/iphone/turn-a-website-into-an-app-iphea86e5236/ios';
/** The app's own address, with no share fragment or query (so it never carries a household). */
export const appLink = () => location.origin + location.pathname;
const q = (label) => '\u201c' + esc(label) + '\u201d';
function guide() {
  const ready = state.phase === 'ready';
  const steps = (list) => '<ol class="guide-steps">' + list.map((s) => '<li>' + s + '</li>').join('') + '</ol>';
  const rows = {
    app: ['Share ' + esc(APP_NAME), '',
      steps(['Send them a link to ' + esc(APP_NAME) + '. They start fresh with an empty list.', 'They open it, tap ' + q(COPY.welcomeCta) + ' and pick their own chores.']) +
      '<p class="ok" id="app-link-msg" role="status"></p><div class="stack"><button class="btn primary" data-action="share-app">Share ' + esc(APP_NAME) + '</button></div>'],
    send: ['Send a copy of my list', '',
      steps(['In More, tap ' + q('Share') + ', then ' + q('Share a copy of this setup') + '.', 'Tap ' + q('Copy link') + ', then paste it in a message.', 'They get your home name, first names and chores, as their own copy.']) +
      (ready ? '<div class="stack"><button class="btn ghost" data-action="share">Share a copy of this setup</button></div>' : '<p class="fine">Set up your household first, then come back here.</p>')],
    get: ['Get a list someone sent', '',
      steps(['Press and hold the link they sent and tap ' + q('Copy Link') + '. Don\u2019t open it, or it opens in Safari.',
        'Open ' + esc(APP_NAME) + ' from your Home Screen. If the intro shows, tap ' + q('Skip') + '.',
        'Tap ' + q(COPY.welcomeMore) + ', then ' + q('Paste a share link') + '. Already have a household? Go to More \u203a Share instead.',
        'Paste the link and tap ' + q('Use this setup') + '. If you already have a household, tap ' + q('Use the copy') + '.',
        'Review it: tap ' + q('Continue') + ', ' + q('Next') + ', then ' + q('Start my week') + '.']) +
      '<details class="guide-alt"><summary>Using Safari instead?</summary>' +
      steps(['Tap the link they sent. ' + esc(APP_NAME) + ' opens in Safari with their setup. If you already have a household there, tap ' + q('Use the copy') + '.']) + '</details>' +
      '<p class="fine">A copy replaces the household on that phone only when you tap ' + q('Start my week') + '. Save a backup first if you want to keep it.</p>' +
      '<div class="stack"><button class="btn ghost" data-action="paste-share">Paste a share link</button></div>'],
    home: ['Add to Home Screen', 'A household set up in Safari stays in Safari.',
      '<p class="fine"><b>Do this first, before you set up.</b></p>' +
      steps(['Open ' + esc(APP_NAME) + ' in Safari.', 'Tap the \u2022\u2022\u2022 button, then tap ' + q('Share') + '. (With the Bottom or Top tab layout, tap the Share button.)',
        'Scroll down and tap ' + q('Add to Home Screen') + '. Not there? Tap ' + q('Edit Actions') + ' at the bottom and add it.',
        'Turn on ' + q('Open as Web App') + ', then tap ' + q('Add') + '.', 'Open ' + esc(APP_NAME) + ' from its new Home Screen icon.']) +
      '<p class="fine"><a href="' + APPLE_HOME_SCREEN_URL + '" target="_blank" rel="noopener">Apple\u2019s steps for adding a website to the Home Screen</a> (needs internet).</p>'],
  };
  // From Welcome the reader has a list to get, so that row comes first, already open.
  const order = ui.guideGetFirst ? ['get', 'app', 'send', 'home'] : ['app', 'send', 'get', 'home'];
  return '<section class="screen setup guide"><div class="step-head">' + backBtn('guide-back') + '</div>' +
    '<div class="head"><h1>' + esc(COPY.guideTitle) + '</h1><p data-testid="no-sync">' + esc(COPY.noSync) + '</p></div>' +
    '<div class="guide-rows">' + order.map((id) => '<details class="guide-sec" id="guide-' + id + '"' + (ui.guideGetFirst && id === 'get' ? ' open' : '') + '><summary><span><b>' + rows[id][0] + '</b>' + (rows[id][1] ? '<small>' + esc(rows[id][1]) + '</small>' : '') + '</span>' + chev + '</summary><div class="guide-body">' + rows[id][2] + '</div></details>').join('') + '</div>' +
    '</section>';
}

// ---------- hold-to-preview (iOS context menu) ----------
// Line icons on the right of each row, iOS style.
const PEEK_ICONS = {
  done: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  undo: '<path d="M9 14.5L4.5 10 9 5.5"/><path d="M4.5 10h10a5 5 0 0 1 0 10H11"/>',
  hand: '<circle cx="9" cy="8" r="3.4"/><path d="M3 20c0-3.3 2.7-6 6-6 1.2 0 2.3.3 3.2.9"/><path d="M14.5 17.5h6.5M18.5 15l2.5 2.5-2.5 2.5"/>',
  trade: '<path d="M7.5 3.5L4 7l3.5 3.5"/><path d="M4 7h13"/><path d="M16.5 13.5L20 17l-3.5 3.5"/><path d="M20 17H7"/>',
  person: '<circle cx="12" cy="8" r="3.4"/><path d="M5.2 20c0-3.6 3-6.4 6.8-6.4s6.8 2.8 6.8 6.4"/>',
  letgo: '<circle cx="12" cy="12" r="8.5"/><path d="M9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6"/>',
  once: '<circle cx="12" cy="12" r="8.5"/><path d="M8.4 12.3l2.5 2.5 4.8-5"/>',
  chev: '<path d="M9.5 5.5L16 12l-6.5 6.5"/>',
  back: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
};
const peekIcon = (k) => '<svg class="pi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + PEEK_ICONS[k] + '</svg>';
const peekRow = (action, label, icon, attrs = '', cls = '') => '<button class="peek-act' + cls + '" data-action="' + action + '"' + attrs + '><span class="pl">' + label + '</span>' + peekIcon(icon) + '</button>';
function peekInner(s) {
  const t = state.week.tasks.find((x) => x.id === s.taskId);
  const c = t && choreOf(t.choreId);
  if (!t || !c) return '';
  const isMember = state.household.members.some((m) => m.id === t.assigneeId);
  const group = (s.group || []).map((id) => state.week.tasks.find((x) => x.id === id)).filter((x) => x && !x.done && !x.letGo);
  const grouped = group.length > 1 && group[0].id === t.id;
  const others = isMember && !t.done ? state.household.members.filter((m) => m.id !== t.assigneeId) : [];
  const ho = others.length ? C.handOverOptions(state, t.id) : [];
  const trade = t.done ? [] : C.tradeOptions(state, t.id);
  const mOf = (id) => state.household.members.find((m) => m.id === id);
  const earlierDay = !t.done && !t.letGo && t.day < C.todayIndex(state, todayIso());
  const owner = { id: t.assigneeId, name: memberName(t.assigneeId) };
  const status = t.done ? 'Done' : t.letGo ? 'Let go' : grouped ? 'Missed ' + group.map((x) => C.DAY_NAMES[x.day]).join(', ') : earlierDay ? 'Missed ' + C.DAY_NAMES[t.day] : '';
  const showOwner = !s.from || s.from.owner;
  // The same chore card, lifted: check circle, icon, name, one gray line, owner badge only if the card has one.
  const card = '<div class="peek-card task' + (t.done ? ' done' : t.letGo ? ' letgo' : '') + (earlierDay || grouped ? ' missed' : '') + '"><span class="peek-glow" aria-hidden="true"></span>' +
    '<span class="check" aria-hidden="true">' + checkSvg + '</span>' +
    '<div class="task-main"><span class="tic" aria-hidden="true">' + choreIcon(c) + '</span><span class="tx"><b id="sheet-title" role="heading" aria-level="2">' + esc(c.name) + '</b><small>' + t.minutes + ' min \u00b7 ' + esc(freqLabel(c.timesPerWeek)) + (status ? ' \u00b7 ' + status : '') + '</small>' +
    (t.letGo ? '<small class="peek-note">Doesn\u2019t count as done</small>' : '') + '</span>' + (showOwner ? avatar(owner, 'sm') : '') + '</div></div>';
  const check = peekRow('toggle-task', t.done ? 'Mark not done' : earlierDay || grouped ? 'Check off ' + DAY_LONG[t.day] : 'Check off', t.done ? 'undo' : 'done', ' data-id="' + esc(t.id) + '" data-close="1"') +
    (grouped ? peekRow('did-once', 'Did it once, let the rest go', 'once', ' data-ids="' + esc(group.map((x) => x.id).join(' ')) + '"') : '');
  const people = ho.map((o) => peekRow('hand-over', 'Hand over to ' + esc(mOf(o.memberId).name), 'hand', ' data-id="' + esc(o.memberId) + '"')).join('');
  // Trade is an iOS-style submenu: it swaps the menu for a back row and the four fairest swaps (never the same chore).
  const swaps = trade.filter((o) => { const x = state.week.tasks.find((y) => y.id === o.taskId); return x && x.choreId !== t.choreId; });
  const move = t.done ? '' : peekRow('chore-move', 'Change who does it', 'person', ' data-id="' + esc(c.id) + '"');
  // Destructive last, after a thicker gap, like iOS.
  const danger = earlierDay && !grouped ? '<div class="peek-sep" aria-hidden="true"></div>' + peekRow('let-go', 'Let it go', 'letgo', ' data-ids="' + esc(t.id) + '" data-close="1"', ' danger') : '';
  let menu;
  if (s.sub === 'trade' && swaps.length) {
    const shown = s.subAll ? swaps : swaps.slice(0, 4);
    menu = '<button class="peek-act peek-back" data-action="peek-back" aria-label="Back to actions">' + peekIcon('back') + '<span class="pl">' + (() => { const who = [...new Set(swaps.map((o) => o.memberId))]; return who.length === 1 ? 'Trade with ' + esc(memberName(who[0])) : 'Trade'; })() + '</span></button>' + shown.map((o) => {
      const x = state.week.tasks.find((y) => y.id === o.taskId);
      return '<button class="peek-act sub" data-action="trade" data-id="' + esc(x.id) + '"><span class="pl">' + esc(choreOf(x.choreId).name) + '<small>' + C.DAY_NAMES[x.day] + ' \u00b7 ' + esc(memberName(x.assigneeId)) + ' \u00b7 ' + x.minutes + ' min</small></span></button>';
    }).join('') + (shown.length < swaps.length ? peekRow('peek-all', 'Show all ' + swaps.length, 'chev') : '');
  } else {
    menu = check + people + (swaps.length ? peekRow('peek-sub', 'Trade instead', 'chev', ' aria-haspopup="menu"', ' has-sub') : '') + move + danger;
  }
  return card + '<div class="peek-menu' + (s.sub === 'trade' ? ' in-sub' : '') + '" role="group" aria-label="Actions">' + menu + '</div>';
}
// The card's real spot and size, undoing the press-down scale it may have right now.
function peekFrom(el) {
  const card = el && (el.closest('.task') || el);
  if (!card) return null;
  const r = card.getBoundingClientRect();
  let k = 1;
  try { const tf = getComputedStyle(card).transform; if (tf && tf !== 'none') k = new DOMMatrix(tf).a || 1; } catch { /* old engine */ }
  const w = r.width / k, h = r.height / k;
  return { left: r.left + (r.width - w) / 2, top: r.top + (r.height - h) / 2, width: w, height: h, k, owner: !!card.querySelector('.task-main .av') };
}
// Swaps the menu for the Trade submenu (or back) in place, with a short cross-fade.
function peekSub(sub) {
  if (!ui.sheet || !ui.sheet.peek) return;
  ui.sheet.sub = sub; ui.sheet.subAll = false;
  render();
  const m = $app.querySelector('.peek-menu');
  if (!m) return;
  const first = m.querySelector('.peek-act'); if (first) first.focus({ preventScroll: true });
  if (m.animate && !reduceMotion()) m.animate([{ opacity: .3, transform: 'scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: MENU_SPRING });
}
function openPeek(id, group, fromEl) {
  const from = peekFrom(fromEl);
  markHoldHintDone();
  ui.sheet = { kind: 'task', peek: true, taskId: id, group: group || null, from };
  render();
}
const PEEK_GAP = 10;
const PEEK_SCALE = 1.03;
let peekLast = null;
// Places the lifted card where it was (moved up only as far as needed) and the menu right under it,
// or above it near the bottom. Measured once per open; later renders reuse the spot so nothing jumps.
function layoutPeek(fresh = false) {
  const s = ui.sheet;
  const peek = $app.querySelector('.peek');
  if (!s || !s.peek || !peek) return;
  const card = peek.querySelector('.peek-card');
  const menu = peek.querySelector('.peek-menu');
  if (!card || !menu) return;
  const src = $app.querySelector('.task-main[data-hold][data-id="' + CSS.escape(s.taskId) + '"]');
  if (src) src.closest('.task').classList.add('peek-src');
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const ps = getComputedStyle(peek);
  const topM = parseFloat(ps.paddingTop) || 12, botM = vh - (parseFloat(ps.paddingBottom) || 12);
  const f = s.from || { left: 16, top: vh * 0.3, width: Math.min(vw - 32, 420), height: 64, k: 1, owner: true };
  card.style.left = f.left + 'px';
  card.style.width = f.width + 'px';
  if (fresh || !s.lay) {
    card.style.top = '0px';
    menu.style.maxHeight = 'none';
    const ch = card.offsetHeight, mh = menu.offsetHeight, mw = menu.offsetWidth;
    const sc = reduceMotion() ? 1 : PEEK_SCALE; // reduced motion: no lift scale
    const grow = ch * (sc - 1) / 2;
    const gap = PEEK_GAP + grow;
    let top = Math.max(f.top, topM + grow);
    let below = true;
    if (top + ch + gap + mh <= botM) below = true;
    else if (top - gap - mh >= topM) below = false;
    else top = Math.max(topM + grow, botM - mh - gap - ch);
    // Menu lines up with the lifted card's visible left edge (the card is scaled 1.03 about its center).
    const left = Math.max(12, Math.min(f.left - f.width * (sc - 1) / 2, vw - 12 - mw));
    s.lay = { top, below, left, ch, gap, dy: f.top - top, topM, botM, vh };
  }
  const L = s.lay;
  card.style.top = L.top + 'px';
  menu.style.left = L.left + 'px';
  if (L.below) {
    const mt = L.top + L.ch + L.gap;
    menu.style.top = mt + 'px'; menu.style.bottom = 'auto';
    menu.style.maxHeight = Math.max(132, L.botM - mt) + 'px';
    menu.style.transformOrigin = 'top left';
  } else {
    menu.style.top = 'auto'; menu.style.bottom = (L.vh - (L.top - L.gap)) + 'px';
    menu.style.maxHeight = Math.max(132, L.top - L.gap - L.topM) + 'px';
    menu.style.transformOrigin = 'bottom left';
  }
  peekLast = { taskId: s.taskId, lay: L };
}
const reduceMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const PEEK_SPRING = 'cubic-bezier(.2,.9,.25,1.15)';
const MENU_SPRING = 'cubic-bezier(.2,.9,.25,1.1)';
const MENU_FROM = 0.6;
const BLUR_ON = 'blur(16px) saturate(1.3)';
// Open: transform and opacity only. The card springs from its pressed size in place to 1.03,
// the menu grows out of its corner, and the blur fades in under them.
function animatePeek() {
  const s = ui.sheet;
  if (!s || !s.peek || s.animated) return;
  s.animated = true;
  const peek = $app.querySelector('.peek');
  const scrim = $app.querySelector('.peek-scrim');
  if (!peek) return;
  if (reduceMotion() || !peek.animate) { peek.classList.add('peek-fade'); if (scrim) scrim.classList.add('peek-fade'); if (peek.animate) peekBlur(true, 200); return; }
  const card = peek.querySelector('.peek-card');
  const menu = peek.querySelector('.peek-menu');
  const glow = peek.querySelector('.peek-glow');
  const k = s.from ? s.from.k : 1;
  const dy = s.lay ? s.lay.dy : 0;
  if (s.from) card.animate([{ transform: 'translateY(' + dy + 'px) scale(' + k + ')' }, { transform: 'scale(' + PEEK_SCALE + ')' }], { duration: 350, easing: PEEK_SPRING });
  else card.animate([{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'scale(' + PEEK_SCALE + ')' }], { duration: 300, easing: PEEK_SPRING });
  if (glow) glow.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: 'ease-out' });
  // Backdrop first (0-120 ms), then the menu grows out of the card's corner from 0.6 and is opaque by 180 ms,
  // so it is never full size and see-through over a sharp list.
  if (scrim) scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: 'ease-out' });
  peekBlur(true, 120);
  menu.animate([{ transform: 'scale(' + MENU_FROM + ')' }, { transform: 'none' }], { duration: 300, delay: 60, easing: MENU_SPRING, fill: 'backwards' });
  menu.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, delay: 60, easing: 'ease-out', fill: 'backwards' });
}
// Fades the blur of the screen behind in or out.
function peekBlur(on, ms) {
  const k = [{ filter: 'blur(0px) saturate(1)' }, { filter: BLUR_ON }];
  $app.querySelectorAll(':scope > .screen > *').forEach((el) => { if (el.animate) el.animate(on ? k : k.slice().reverse(), { duration: ms, easing: 'ease-out' }); });
}
// Close: the old preview stays on screen (outside the app, not clickable) and settles back into the
// card's spot while the blur fades out, then goes away.
function peekGhost(peek, scrim, last) {
  peek.className = 'peek-ghost';
  peek.removeAttribute('role'); peek.removeAttribute('aria-modal'); peek.setAttribute('aria-hidden', 'true'); peek.inert = true;
  const t = peek.querySelector('#sheet-title'); if (t) t.removeAttribute('id');
  if (scrim) { scrim.className = 'peek-scrim-ghost'; scrim.removeAttribute('data-action'); }
  if (!peek.animate) return;
  document.body.append(...(scrim ? [scrim] : []), peek);
  const done = () => { peek.remove(); if (scrim) scrim.remove(); };
  const ease = { duration: 200, easing: 'cubic-bezier(.3,.7,.4,1)', fill: 'forwards' };
  if (scrim) scrim.animate([{ opacity: 1 }, { opacity: 0 }], ease);
  peekBlur(false, 200);
  const card = peek.querySelector('.peek-card');
  const menu = peek.querySelector('.peek-menu');
  const back = last && $app.querySelector('.task-main[data-hold][data-id="' + CSS.escape(last.taskId) + '"]');
  if (back && (!document.activeElement || document.activeElement === document.body)) back.focus({ preventScroll: true });
  let a;
  if (reduceMotion() || !card) a = peek.animate([{ opacity: 1 }, { opacity: 0 }], { ...ease, duration: 160 });
  else {
    menu.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(' + MENU_FROM + ')' }], { ...ease, duration: 160 });
    const src = last && $app.querySelector('.task-main[data-hold][data-id="' + CSS.escape(last.taskId) + '"]');
    const task = src && src.closest('.task');
    let to = 'scale(.98)';
    if (task) { const r = task.getBoundingClientRect(); to = 'translate(' + (r.left - card.offsetLeft) + 'px,' + (r.top - card.offsetTop) + 'px) scale(1)'; }
    const glow = peek.querySelector('.peek-glow');
    if (glow) glow.animate([{ opacity: 1 }, { opacity: 0 }], ease);
    a = card.animate([{ transform: 'scale(' + PEEK_SCALE + ')', opacity: 1 }, { transform: to, opacity: 1, offset: 0.8 }, { transform: to, opacity: 0 }], { ...ease, duration: 240 });
  }
  a.onfinish = done;
  setTimeout(done, 400);
}

// ---------- sheets ----------
const closeLink = (label = 'Close') => '<button class="link close" data-action="close-sheet">' + label + '</button>';
const sheetRow = (action, label, attrs = '') => '<button class="sheet-row" data-action="' + action + '"' + attrs + '><span>' + label + '</span>' + chev + '</button>';
function sheetHtml() {
  const s = ui.sheet;
  if (!s) return '';
  let inner = '';
  if (s.kind === 'confirm') {
    inner = '<h2 id="sheet-title">' + esc(s.title) + '</h2><p>' + esc(s.body) + '</p><div class="stack"><button class="btn ' + (s.danger ? 'danger' : 'primary') + '" data-action="confirm-yes">' + esc(s.yes) + '</button>' + closeLink('Cancel') + '</div>';
  } else if (s.kind === 'info') {
    inner = '<h2 id="sheet-title">' + esc(s.title) + '</h2>' + s.html + '<div class="stack">' + closeLink() + '</div>';
  } else if (s.kind === 'week-info') {
    inner = '<h2 id="sheet-title">This week</h2>' + weekInfoHtml() + '<div class="stack">' + closeLink() + '</div>';
  } else if (s.kind === 'recap') {
    inner = recapBody() + '<div class="stack">' + closeLink() + '</div>';
  } else if (s.kind === 'welcome-more') {
    inner = '<h2 id="sheet-title">' + esc(COPY.welcomeMore) + '</h2><div class="sheet-rows">' +
      sheetRow('paste-share', 'Paste a share link') + sheetRow('open-guide', esc(COPY.guideGetLink), ' data-part="get"') + sheetRow('restore', 'Restore from a backup file') + '</div>' +
      '<p class="fine note-home">On iPhone, Safari and a Home Screen app keep separate data. To move a household, save a backup file in More, then restore it in the other.</p><div class="stack">' + closeLink() + '</div>';
  } else if (s.kind === 'share-menu') {
    inner = '<h2 id="sheet-title">Share</h2><p class="fine">' + esc(COPY.noSync) + '</p><div class="sheet-rows">' +
      sheetRow('share', 'Share a copy of this setup') + sheetRow('paste-share', 'Paste a share link') + sheetRow('open-guide', esc(COPY.guideTitle)) + '</div><div class="stack">' + closeLink() + '</div>';
  } else if (s.kind === 'backup-menu') {
    inner = '<h2 id="sheet-title">Backup</h2><div class="sheet-rows">' + sheetRow('backup', 'Save a backup file') + sheetRow('restore', 'Restore from a backup file') + '</div><div class="stack">' + closeLink() + '</div>';
  } else if (s.kind === 'chore') {
    const c = s.chore;
    inner = '<h2 id="sheet-title">' + (s.isNew ? 'Add your own chore' : 'Edit ' + esc(c.name)) + '</h2>' +
      (s.isNew ? '<label class="lbl small" for="cf-name">Name</label><input id="cf-name" class="input" maxlength="40" value="' + esc(c.name) + '" placeholder="e.g. Water plants">' +
        '<label class="lbl small" for="cf-room">Room</label><select id="cf-room" class="input">' + ROOMS.map((r) => '<option' + (r === c.room ? ' selected' : '') + '>' + esc(r) + '</option>').join('') + '</select>' : '') +
      '<label class="lbl small" for="cf-min">Minutes each time</label><input id="cf-min" class="input" type="number" inputmode="numeric" min="1" max="600" value="' + c.minutes + '">' +
      '<label class="lbl small" for="cf-freq">How often</label><select id="cf-freq" class="input">' + FREQS.map(([v, l]) => '<option value="' + v + '"' + (v === c.timesPerWeek ? ' selected' : '') + '>' + l + '</option>').join('') +
      (FREQS.some(([v]) => v === c.timesPerWeek) ? '' : '<option value="' + c.timesPerWeek + '" selected>' + freqLabel(c.timesPerWeek) + '</option>') + '</select>' +
      '<p class="err" id="cf-err" role="alert"></p><div class="stack"><button class="btn primary" data-action="save-chore">' + (s.isNew ? 'Add chore' : 'Save') + '</button>' + closeLink('Cancel') + '</div>';
  } else if (s.kind === 'move') {
    const members = s.scope === 'draft' ? ui.draft.members : state.household.members;
    const chores = s.scope === 'draft' ? draftSplit() : state.household.chores;
    const c = chores.find((x) => x.id === s.choreId);
    const byId = new Map(members.map((m) => [m.id, m]));
    // The fairest first, the current owner last and muted. One line each: their weekly minutes after the move.
    const opts = C.moveOptions(members, chores, c.id);
    const sorted = [...opts.filter((o) => !o.current), ...opts.filter((o) => o.current)];
    inner = '<h2 id="sheet-title" class="with-icon">' + choreIcon(c, 'head') + '<span>Move ' + esc(c.name) + '</span></h2><p>' + minLine(c.minutes, c.timesPerWeek) + ' \u00b7 every week</p><div class="choices">' +
      sorted.map((o) => {
        const m = byId.get(o.memberId);
        return '<button class="choice ' + (o.current ? 'on muted' : '') + '" data-action="move-to" data-id="' + esc(m.id) + '">' + avatar(m, 'sm') + '<b>' + esc(m.name) + '</b><span>' + (o.current ? 'Has it now \u00b7 ' : '') + fmtMin(o.total) + ' min a week</span></button>';
      }).join('') + '</div><div class="stack">' + closeLink('Cancel') + '</div>';
  } else if (s.kind === 'task' && s.peek) {
    inner = peekInner(s);
    if (!inner) { ui.sheet = null; return ''; }
    return '<div class="scrim peek-scrim" data-action="close-sheet"></div><div class="peek" role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabindex="-1">' + inner + '</div>';
  } else if (s.kind === 'task') {
    const t = state.week.tasks.find((x) => x.id === s.taskId);
    const c = t && choreOf(t.choreId);
    if (!t || !c) { ui.sheet = null; return ''; }
    const isMember = state.household.members.some((m) => m.id === t.assigneeId);
    const group = (s.group || []).map((id) => state.week.tasks.find((x) => x.id === id)).filter((x) => x && !x.done && !x.letGo);
    const grouped = group.length > 1 && group[0].id === t.id;
    const others = isMember && !t.done ? state.household.members.filter((m) => m.id !== t.assigneeId) : [];
    const ho = others.length ? C.handOverOptions(state, t.id) : [];
    const trade = t.done ? [] : C.tradeOptions(state, t.id);
    const mOf = (id) => state.household.members.find((m) => m.id === id);
    const earlierDay = !t.done && !t.letGo && t.day < C.todayIndex(state, todayIso());
    inner = '<h2 id="sheet-title" class="with-icon">' + choreIcon(c, 'head') + '<span>' + esc(c.name) + '</span></h2><p>' + DAY_LONG[t.day] + (grouped ? ', 1 of ' + group.length + ' missed' : '') + ' \u00b7 ' + t.minutes + ' min \u00b7 ' + esc(memberName(t.assigneeId)) + '</p>' +
      (t.letGo ? '<p class="note">Let go. It doesn\u2019t count as done. Check it off if it got done after all.</p>' : '') +
      '<div class="stack"><button class="btn ' + (t.done ? 'ghost' : 'primary') + '" data-action="toggle-task" data-id="' + esc(t.id) + '" data-close="1">' + (t.done ? 'Mark not done' : earlierDay || grouped ? 'Check off ' + DAY_LONG[t.day] : 'Check off') + '</button>' +
      (grouped ? '<button class="link quiet" data-action="did-once" data-ids="' + esc(group.map((x) => x.id).join(' ')) + '">Did it once, let the rest go</button>'
        : earlierDay ? '<button class="link quiet" data-action="let-go" data-ids="' + esc(t.id) + '" data-close="1">Let it go</button>' : '') + '</div>' +
      (others.length ? '<div class="choices">' + ho.map((o) => { const m = mOf(o.memberId);
        return '<button class="choice" data-action="hand-over" data-id="' + esc(m.id) + '">' + avatar(m, 'sm') + '<b>Hand over to ' + esc(m.name) + '</b></button>'; }).join('') + '</div>' : '') +
      (trade.length ? '<details class="trade"><summary>Trade instead \u203a</summary><div class="choices">' + trade.slice(0, 40).map((o) => {
        const x = state.week.tasks.find((y) => y.id === o.taskId);
        const xc = choreOf(x.choreId);
        return '<button class="choice" data-action="trade" data-id="' + esc(x.id) + '"><b>' + esc(xc.name) + '</b><span>' + C.DAY_NAMES[x.day] + ' \u00b7 ' + esc(memberName(x.assigneeId)) + ' \u00b7 ' + x.minutes + ' min</span></button>';
      }).join('') + '</div></details>' : '') +
      (t.done ? '' : '<details class="more-opts"><summary>More options</summary><div class="stack"><button class="btn ghost" data-action="chore-move" data-id="' + esc(c.id) + '">Move this chore for every week</button></div></details>') +
      '<div class="stack">' + closeLink() + '</div>';
  } else if (s.kind === 'share') {
    inner = '<h2 id="sheet-title">Share a copy of this setup</h2><p class="warn">' + esc(COPY.shareWarning) + '</p>' +
      '<label class="lbl small" for="share-link">Link</label><textarea id="share-link" class="input" rows="3" readonly>' + esc(s.link) + '</textarea>' +
      '<p class="ok" id="share-msg" role="status"></p><div class="stack"><button class="btn primary" data-action="copy-share">Copy link</button>' + closeLink() + '</div>';
  } else if (s.kind === 'paste') {
    inner = '<h2 id="sheet-title">Paste a share link</h2><p>This makes your own copy of someone\u2019s setup: home name, first names and chores. It doesn\u2019t sync.</p>' +
      '<label class="lbl small" for="paste-in">Share link</label><textarea id="paste-in" class="input" rows="3" placeholder="https://\u2026#share=\u2026"></textarea><p class="err" id="paste-err" role="alert"></p>' +
      '<div class="stack"><button class="btn primary" data-action="use-share">Use this setup</button>' + closeLink('Cancel') + '</div>';
  }
  return '<div class="scrim" data-action="close-sheet"></div><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title"><span class="grabber" aria-hidden="true"></span>' + inner + '</div>';
}

// ---------- render ----------
// Scroll fade: chip rows get a soft right-edge fade only while more chips sit past the edge.
function updateFades(root = $app) {
  root.querySelectorAll('.chips, .packs').forEach((r) => r.classList.toggle('fade-r', r.scrollWidth - r.clientWidth - r.scrollLeft > 2));
}
document.addEventListener('scroll', (e) => { const t = e.target; if (t && t.classList && (t.classList.contains('chips') || t.classList.contains('packs'))) t.classList.toggle('fade-r', t.scrollWidth - t.clientWidth - t.scrollLeft > 2); }, true);
addEventListener('resize', () => updateFades());
function render() {
  const screens = { splash, intro, welcome, setup1, library, setup3, home, people, history: historyScreen, guide };
  const toast = ui.toast && (!ui.sheet || ui.sheet.kind === 'recap') ? '<div class="toast' + (ui.toast.fading ? ' fading' : '') + '" role="status"><span>' + esc(ui.toast.text) + '</span>' + (ui.toast.undo ? '<button data-action="undo">Undo</button>' : '') + '</div>' : '';
  const active = document.activeElement && document.activeElement.id;
  const prevPeek = $app.querySelector('.peek'), prevScrim = $app.querySelector('.peek-scrim');
  $app.innerHTML = screens[ui.screen]() + sheetHtml() + toast;
  if (prevPeek && !(ui.sheet && ui.sheet.peek)) peekGhost(prevPeek, prevScrim, peekLast);
  $app.classList.toggle('peek-open', !!(ui.sheet && ui.sheet.peek));
  if (ui.sheet && ui.sheet.peek) layoutPeek();
  saveDraftNow();
  document.title = APP_NAME;
  fitBottomBar();
  syncSheetHistory();
  if (ui.screen === 'intro') introMount();
  updateFades();
  if (ui.sheet && !ui.sheet.focused) {
    ui.sheet.focused = true;
    const f = ui.sheet.peek ? $app.querySelector('.peek') : $app.querySelector('.sheet input, .sheet textarea, .sheet button');
    if (f) f.focus({ preventScroll: true });
    if (ui.sheet && ui.sheet.peek) animatePeek();
  } else if (active) {
    const el = document.getElementById(active);
    if (el) el.focus();
  }
  if (ui.toast) {
    // Each new toast starts its own full timer; re-rendering the same toast doesn't extend it.
    const t = ui.toast;
    // A new toast clears the old timers (so it shows at full opacity). "fading" lives on the toast
    // object, so a re-render mid-fade draws it faded rather than bringing it back.
    if (render.toast !== t) {
      render.toast = t;
      clearTimeout(render.t);
      clearTimeout(render.fade);
      const total = t.ms || (t.undo ? TOAST_MS.undo : TOAST_MS.plain);
      render.fade = setTimeout(() => { if (ui.toast === t) { t.fading = true; $app.querySelector('.toast')?.classList.add('fading'); } }, total - TOAST_FADE_MS);
      render.t = setTimeout(() => { if (ui.toast === t) { ui.toast = null; $app.querySelector('.toast')?.remove(); } }, total);
    }
  }
}
// Fixed bottom bars (Continue/Next/Start bars, the tab bar) can grow with large text. Content reserves
// their real height through --bar-h; .big-text drops optional detail so the bar stays compact.
let barObserver = null;
function fitBottomBar() {
  const root = document.documentElement;
  root.classList.toggle('big-text', parseFloat(getComputedStyle(root).fontSize) >= 22);
  const bar = $app.querySelector('.bottom.sticky, .tabbar');
  const set = () => root.style.setProperty('--bar-h', (bar ? Math.ceil(bar.getBoundingClientRect().height) : 0) + 'px');
  set();
  if (barObserver) barObserver.disconnect();
  if (bar && window.ResizeObserver) { barObserver = new ResizeObserver(set); barObserver.observe(bar); }
}
window.addEventListener('resize', fitBottomBar);
// Setup in progress survives closing the app. Only before a household exists, so a draft (say, from a
// share link) never replaces a saved household; it lives under its own key (S.DRAFT_KEY).
function saveDraftNow() {
  if (state.phase === 'ready' || !ui.draft || !['setup1', 'library', 'setup3'].includes(ui.screen)) return;
  if (ui.screen === 'library' && ui.lib && ui.lib.mode !== 'setup') return;
  S.saveDraft(localStorage, ui.draft, ui.screen);
}
// After resuming, the note takes the subtitle's place, so the form doesn't move down under the fixed Continue bar.
const headSub = () => (ui.resumed && ui.resumed === ui.screen ? '<p class="resumed" role="status">Picked up where you left off. <button class="link inline" data-action="start-fresh">Start fresh</button></p>' : '');
const go = (screen) => { if (ui.resumed && screen !== ui.resumed) ui.resumed = null; if (ui.toast && ui.toast.undoFn && screen !== ui.screen) ui.toast = null; ui.screen = screen; ui.sheet = null; render(); window.scrollTo(0, 0); };

let lastToggle = { id: null, t: 0 };
// Library edits as the household's chores, or null when nothing changed (same chores, minutes, frequency, names, rooms).
function libraryEdits() {
  if (!ui.lib || ui.lib.mode !== 'manage' || !ui.lib.selected.size) return null;
  const key = (c) => [c.id, c.name, c.room, c.minutes, c.timesPerWeek].join('|');
  const next = [...ui.lib.selected.values()];
  const now = state.household.chores;
  const same = next.length === now.length && next.map(key).sort().join('\n') === now.map(key).sort().join('\n');
  return same ? null : next;
}
// A move in the preview freezes everyone else's chores; changing the people re-splits them (a share-link copy keeps the sender's owners).
function unfreeze(d) { if (d && !d.fromShare) d.owners = {}; }
function leaveLibrary() {
  if (ui.screen !== 'library' || !ui.lib || ui.lib.mode !== 'manage') return;
  const chores = libraryEdits();
  ui.lib = null; ui.screen = 'home'; ui.sheet = null;
  if (chores) commitWithUndo(C.setChores(state, chores, 'Chores updated'));
  else render();
  window.scrollTo(0, 0);
}
// In More > Chores an open sheet (edit minutes, add your own) has its own history entry, so the first Back closes just the sheet.
let skipPop = false;
function syncSheetHistory() {
  const libSheet = ui.screen === 'library' && ui.lib && ui.lib.mode === 'manage' && !!ui.sheet;
  const st = history.state && history.state.chorely;
  try {
    if (libSheet && st !== 'sheet') history.pushState({ chorely: 'sheet' }, '');
    else if (!libSheet && st === 'sheet' && !skipPop) { skipPop = true; history.back(); }
  } catch { /* not allowed */ }
}
window.addEventListener('popstate', () => {
  if (skipPop) { skipPop = false; return; }
  if (ui.screen === 'library' && ui.sheet) { ui.sheet = null; render(); return; }
  leaveLibrary();
});
// ---------- actions ----------
const actions = {
  'intro-next': () => (ui.introIdx < COPY.intro.length - 1 ? introGo(ui.introIdx + 1) : go('welcome')),
  'intro-go': (el) => introGo(+el.dataset.i),
  'to-welcome': () => go('welcome'),
  'start-setup': () => { if (!ui.draft) { ui.draft = newDraft(); stash = new Map(); } go('setup1'); },
  'people-plus': () => { const d = ui.draft; unfreeze(d); if (d.members.length < C.MAX_MEMBERS) { const n = d.members.length + 1; d.members.push({ id: nextMemberId(d.members), name: '', share: 1 }); render(); } },
  'remove-person': (el) => {
    const d = ui.draft; const i = +el.dataset.i;
    if (d.members.length <= C.MIN_MEMBERS) return;
    unfreeze(d);
    const before = { members: d.members.map((m) => ({ ...m })), pins: { ...d.pins } };
    const gone = d.members.splice(i, 1)[0];
    for (const k in d.pins) if (d.pins[k] === gone.id) delete d.pins[k];
    ui.toast = { text: 'Removed ' + (S.cleanText(gone.name, 24) || 'person'), undo: true, undoFn: () => { d.members = before.members; d.pins = before.pins; } };
    render();
  },
  'setup-next1': () => {
    const d = ui.draft;
    // Continue needs two names; empty extra rows are dropped.
    if (namedCount(d.members) < C.MIN_MEMBERS) return;
    unfreeze(d);
    const gone = new Set(d.members.filter((m) => !S.cleanText(m.name, 24)).map((m) => m.id));
    d.members = d.members.filter((m) => !gone.has(m.id));
    d.members.forEach((m) => { m.name = S.cleanText(m.name, 24); });
    for (const k in d.pins) if (gone.has(d.pins[k])) delete d.pins[k];
    ui.lib = libState(d.selected, 'setup');
    go('library');
  },
  'back-setup1': () => go('setup1'),
  'back-setup2': () => { ui.lib = libState(ui.draft.selected, 'setup'); go('library'); },
  'toggle-chore': (el) => {
    const id = el.dataset.id;
    dropPackUndo();
    if (ui.lib.selected.has(id)) libRemove(id);
    else ui.lib.selected.set(id, libAdd(id));
    render();
  },
  // A pack adds its chores and becomes the outlined one. A second tap on it takes them out again, with Undo.
  'hint-dismiss': (el) => { ui.hints = ui.hints || {}; ui.hints[el.dataset.id] = false; render(); },
  'toggle-pack': (el) => {
    const p = PACKS.find((x) => x.id === el.dataset.id);
    const L = ui.lib;
    if (L.pack === p.id) {
      const before = new Map(L.selected);
      const stashBefore = new Map(stash);
      const n = p.choreIds.filter((id) => L.selected.has(id)).length;
      p.choreIds.forEach(libRemove);
      setPack(null);
      ui.toast = { text: 'Removed ' + p.name + ' pack (' + n + ' chore' + (n === 1 ? '' : 's') + ')', undo: true, packUndo: true, undoFn: () => { L.selected.clear(); before.forEach((v, k) => L.selected.set(k, v)); stash = stashBefore; setPack(p.id); } };
    } else {
      dropPackUndo();
      for (const id of p.choreIds) if (!L.selected.has(id)) L.selected.set(id, libAdd(id));
      setPack(p.id);
    }
    render();
  },
  room: (el) => { ui.lib.room = el.dataset.room; render(); },
  'edit-chore': (el) => { ui.sheet = { kind: 'chore', chore: { ...ui.lib.selected.get(el.dataset.id) } }; render(); },
  'add-custom': () => { ui.sheet = { kind: 'chore', isNew: true, chore: { id: '', name: S.cleanText(ui.lib.q, 40), room: ui.lib.room === 'All' ? 'Household' : ui.lib.room, icon: 'custom-chore', minutes: 10, timesPerWeek: 1 } }; render(); },
  'save-chore': () => {
    const s = ui.sheet;
    const minutes = Math.round(+document.getElementById('cf-min').value);
    const timesPerWeek = +document.getElementById('cf-freq').value;
    const err = document.getElementById('cf-err');
    let name = s.chore.name;
    if (s.isNew) name = S.cleanText(document.getElementById('cf-name').value, 40);
    if (!name) return (err.textContent = 'Give the chore a name.');
    if (!(minutes >= 1 && minutes <= 600)) return (err.textContent = 'Minutes must be between 1 and 600.');
    const room = s.isNew ? document.getElementById('cf-room').value : s.chore.room;
    const id = s.isNew ? uid('custom-') : s.chore.id;
    ui.lib.selected.set(id, { ...s.chore, id, name, room, minutes, timesPerWeek, assigneeId: s.chore.assigneeId ?? null, pinned: !!s.chore.pinned });
    ui.sheet = null;
    render();
  },
  'setup-next2': () => { if (ui.lib.selected.size) go('setup3'); },
  'draft-move': (el) => { ui.sheet = { kind: 'move', scope: 'draft', choreId: el.dataset.id }; render(); },
  'chore-move': (el) => { ui.sheet = { kind: 'move', scope: 'live', choreId: el.dataset.id }; render(); },
  'move-to': (el) => {
    const s = ui.sheet;
    ui.sheet = null;
    if (s.scope === 'draft') {
      // Move only this chore: everyone else keeps what they have now ("Balance the week" re-splits the rest).
      const d = ui.draft;
      const before = { pins: { ...d.pins }, owners: { ...(d.owners || {}) } };
      const after = C.moveChoreTo(draftSplit(), s.choreId, el.dataset.id);
      d.owners = Object.fromEntries(after.filter((c) => !c.pinned && c.assigneeId).map((c) => [c.id, c.assigneeId]));
      d.pins = { ...d.pins, [s.choreId]: el.dataset.id };
      const c = after.find((x) => x.id === s.choreId);
      const m = d.members.find((x) => x.id === el.dataset.id);
      ui.toast = { text: 'Moved ' + c.name + ' to ' + m.name, undo: true, undoFn: () => { d.pins = before.pins; d.owners = before.owners; } };
      render();
    } else commitWithUndo(C.reassignChore(state, s.choreId, el.dataset.id));
  },
  'draft-balance': () => { ui.draft.pins = {}; ui.draft.owners = {}; render(); },
  'cancel-share': () => { S.clearDraft(localStorage); ui.draft = null; ui.lib = null; ui.tab = 'today'; ui.toast = { text: 'Kept your household.' }; go('home'); },
  'start-week': () => {
    const d = ui.draft;
    const chores = draftChores();
    const next = C.startHousehold(C.emptyState(todayIso()), { name: S.cleanText(d.name, 30), members: d.members.map((m) => ({ ...m })), chores }, todayIso());
    ui.draft = null; ui.lib = null; ui.tab = 'today'; ui.screen = 'home'; ui.resumed = null;
    S.clearDraft(localStorage);
    commit(next, { toast: { text: COPY.freshWeek }, force: true });
    askPersist();
    window.scrollTo(0, 0);
  },
  tab: (el) => { todayOrder = null; ui.tab = el.dataset.tab; ui.toast = null; render(); window.scrollTo(0, 0); },
  person: (el) => { ui.person = el.dataset.id; render(); },
  'toggle-task': (el) => {
    // A second tap on the same check-off within 300 ms is a double tap, not an undo.
    const now = performance.now();
    if (lastToggle.id === el.dataset.id && now - lastToggle.t < 300) return;
    lastToggle = { id: el.dataset.id, t: now };
    if (el.dataset.close) ui.sheet = null;
    commitWithUndo(C.toggleTask(state, el.dataset.id));
  },
  'let-go': (el) => { if (el.dataset.close) ui.sheet = null; commitWithUndo(C.letGoTasks(state, el.dataset.ids.split(' '))); },
  'recap-carry': (el) => commitWithUndo(C.carryOver(state, el.dataset.id, todayIso())),
  'recap-dismiss': () => { ui.sheet = null; commit(C.dismissRecap(state)); },
  'open-recap': () => { ui.sheet = { kind: 'recap' }; render(); },
  'week-info': () => { ui.sheet = { kind: 'week-info' }; render(); },
  'earlier-toggle': () => { ui.earlierOpen = !ui.earlierOpen; render(); },
  'split-open': (el) => { ui.splitOpen = { ...(ui.splitOpen || {}), [el.dataset.id]: !(ui.splitOpen || {})[el.dataset.id] }; render(); },
  'even-out': () => { ui.equalNote = false; commitWithUndo(C.rebalance(state, { clearPins: true })); },
  'equal-ok': () => { ui.equalNote = false; render(); },
  'welcome-more': () => { ui.sheet = { kind: 'welcome-more' }; render(); },
  'share-menu': () => { ui.sheet = { kind: 'share-menu' }; render(); },
  'backup-menu': () => { ui.sheet = { kind: 'backup-menu' }; render(); },
  'split-view': (el) => { ui.splitView = el.dataset.view; render(); },
  'start-fresh': () => { S.clearDraft(localStorage); stash = new Map(); ui.draft = newDraft(); ui.lib = null; ui.resumed = null; go('setup1'); },
  'task-sheet': (el, e) => {
    // Hold cards: a tap (pointer click) does nothing; keyboard Enter/Space (detail 0) opens the preview.
    if (el.dataset.hold) { if (e && e.detail === 0) openPeek(el.dataset.id, el.dataset.group ? el.dataset.group.split(' ') : null, el); return; }
    ui.sheet = { kind: 'task', taskId: el.dataset.id, group: el.dataset.group ? el.dataset.group.split(' ') : null }; render();
  },
  'task-peek': (el) => { const row = el.closest('.task'); openPeek(el.dataset.id, el.dataset.group ? el.dataset.group.split(' ') : null, row && row.querySelector('.task-main')); },
  'peek-sub': () => peekSub('trade'),
  'peek-back': () => peekSub(null),
  'peek-all': () => { ui.sheet.subAll = true; render(); const m = $app.querySelector('.peek-menu'); if (m) m.querySelectorAll('.peek-act')[5]?.focus({ preventScroll: true }); },
  'hand-over': (el) => { const id = ui.sheet.taskId; ui.sheet = null; commitWithUndo(C.handOverTask(state, id, el.dataset.id)); },
  trade: (el) => { const id = ui.sheet.taskId; ui.sheet = null; commitWithUndo(C.swapTasks(state, id, el.dataset.id)); },
  undo: () => {
    const t = ui.toast;
    ui.toast = null;
    if (t && t.undoFn) { t.undoFn(); ui.toast = { text: 'Undone' }; render(); return; } // setup and library edits that aren't saved yet
    commit(C.undo(state), { toast: { text: 'Undone' } });
  },
  'did-once': (el) => { ui.sheet = null; commitWithUndo(C.didOnceLetRestGo(state, el.dataset.ids.split(' '))); },
  balance: () => commitWithUndo(C.rebalance(state, { clearPins: true })),
  // More > Chores saves on every way out (the arrow, Done, browser Back, closing the app); no prompt.
  'open-library': () => {
    stash = new Map();
    ui.lib = libState(new Map(state.household.chores.map((c) => [c.id, { ...c }])), 'manage');
    try { history.pushState({ chorely: 'library' }, ''); } catch { /* not allowed */ }
    go('library');
  },
  'leave-library': () => {
    leaveLibrary();
    if (history.state && history.state.chorely === 'library') history.back(); // drop our entry; popstate then finds home and does nothing
  },
  'open-people': () => go('people'),
  'open-history': () => go('history'),
  'open-guide': (el) => { ui.guideGetFirst = el.dataset.part === 'get'; go('guide'); },
  'guide-back': () => { if (state.phase === 'ready') { ui.tab = 'more'; go('home'); } else go('welcome'); },
  'share-app': async () => {
    const msg = document.getElementById('app-link-msg');
    const url = appLink();
    try {
      if (navigator.share) { await navigator.share({ title: APP_NAME, text: TAGLINE, url }); return; }
      await navigator.clipboard.writeText(url);
      msg.textContent = 'Link copied. Paste it in a message.';
    } catch (e) {
      if (e && e.name === 'AbortError') return; // closed the share sheet
      msg.textContent = 'Copy this link: ' + url;
    }
  },
  'close-sub': () => { ui.tab = 'more'; go('home'); },
  'add-member': () => {
    const ms = state.household.members;
    commitWithUndo(C.addMember(state, { id: nextMemberId(ms), name: 'Person ' + (ms.length + 1), share: 1 }));
  },
  'remove-member': (el) => {
    const m = state.household.members.find((x) => x.id === el.dataset.id);
    confirmSheet('Remove ' + m.name + '?', 'Their chores move to the others and the split is rebalanced. Past weeks keep their name.', 'Remove', () => commitWithUndo(C.removeMember(state, m.id)), true);
  },
  share: () => { ui.sheet = { kind: 'share', link: S.shareLink(state, location.href) }; render(); },
  'copy-share': async () => {
    const msg = document.getElementById('share-msg');
    const box = document.getElementById('share-link');
    try { await navigator.clipboard.writeText(ui.sheet.link); msg.textContent = 'Copied. Paste it in a message to your housemates.'; }
    catch { box.select(); msg.textContent = 'Select the link above and copy it.'; }
  },
  'paste-share': () => { ui.sheet = { kind: 'paste' }; render(); },
  'use-share': () => {
    const r = S.parseShare(document.getElementById('paste-in').value);
    if (r.error) return (document.getElementById('paste-err').textContent = r.error);
    applyShare(r.setup);
  },
  'save-original': () => {
    const text = S.readOriginal(localStorage);
    if (!text) { ui.toast = { text: 'There\u2019s no original copy on this device.' }; return render(); }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = APP_NAME.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-original-' + todayIso() + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    ui.sheet = null; ui.toast = { text: 'Original saved to your downloads.' }; render();
  },
  backup: () => {
    const blob = new Blob([S.backupText(state)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = APP_NAME.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-backup-' + todayIso() + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    ui.sheet = null; ui.toast = { text: 'Backup saved to your downloads.' }; render();
  },
  restore: () => document.getElementById('restore-file').click(),
  about: () => {
    ui.sheet = { kind: 'info', title: 'About ' + APP_NAME, html: '<p>' + esc(COPY.welcomeBody) + '</p><p>Everything is free. There are no accounts, no tracking, and no servers: your household lives only on this device. Use first names or nicknames.</p><p>On iPhone, a Home Screen app keeps its data separate from Safari. To move a household, save a backup or share a link and open it in the other one.</p><button class="link danger" data-action="delete-all">Delete all data</button>' };
    render();
  },
  'delete-all': () => confirmSheet('Delete all data?', 'This removes your household, chores and past weeks from this device. Save a backup first if you might want them back.', 'Delete everything', () => {
    S.clearState(localStorage);
    lastText = readStored();
    state = C.emptyState(todayIso());
    ui.draft = null; ui.tab = 'today';
    go('welcome');
  }, true),
  'confirm-yes': () => { const fn = ui.sheet.onYes; ui.sheet = null; fn(); render(); },
  'close-sheet': () => { ui.sheet = null; render(); },
};
function nextMemberId(ms) {
  // Never reuse a removed member's id: their finished tasks this week still point at it.
  const taken = new Set([...ms.map((m) => m.id), ...Object.keys(state.week.formerNames || {})]);
  let n = ms.length + 1;
  while (taken.has('m' + n)) n++;
  return 'm' + n;
}
function confirmSheet(title, body, yes, onYes, danger = false) {
  ui.sheet = { kind: 'confirm', title, body, yes, onYes, danger };
  render();
}
function applyShare(setup) {
  const doIt = () => {
    // The saved household is left alone; "Start my week" replaces it, and Cancel goes back to it.
    ui.draft = {
      name: setup.name, members: setup.members,
      selected: new Map(setup.chores.map((c) => [c.id, { ...c, assigneeId: null, pinned: false }])),
      pins: Object.fromEntries(setup.chores.filter((c) => c.pinned).map((c) => [c.id, c.assigneeId])),
      owners: Object.fromEntries(setup.chores.filter((c) => !c.pinned && c.assigneeId).map((c) => [c.id, c.assigneeId])),
      fromShare: true, replacing: state.phase === 'ready',
    };
    go('setup1');
  };
  ui.sheet = null;
  if (state.phase === 'ready') confirmSheet('Replace your household?', 'This share link has a different setup. You can review it first. Your household stays saved until you tap \u201cStart my week\u201d, which replaces its chores and past weeks on this device.', 'Use the copy', doIt);
  else doIt();
}

// ---------- events ----------
$app.addEventListener('click', (e) => {
  if (peekSuppress) { peekSuppress = false; e.preventDefault(); e.stopPropagation(); return; }
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  if (ui.screen === 'home' && checkRollover()) { e.preventDefault(); return; } // the app was open across midnight
  if (el.dataset.action !== 'toggle-task') lastToggle = { id: null, t: 0 }; // e.g. Undo in between: the next tap is deliberate
  const fn = actions[el.dataset.action];
  if (fn) { e.preventDefault(); fn(el, e); }
});
const liveAvatar = (input, m) => { const av = input.closest('.person')?.querySelector('.av'); if (av) av.textContent = avatarText(m); };
$app.addEventListener('input', (e) => {
  const el = e.target;
  switch (el.dataset.field) {
    case 'home-name': ui.draft.name = el.value; saveDraftNow(); break;
    case 'member-name': {
      ui.draft.members[+el.dataset.i].name = el.value; saveDraftNow(); liveAvatar(el, ui.draft.members[+el.dataset.i]);
      el.closest('.person')?.classList.toggle('has-text', !!el.value.trim());
      const next = document.getElementById('setup-next1');
      if (next) next.disabled = namedCount(ui.draft.members) < C.MIN_MEMBERS;
      break;
    }
    case 'live-member-name': { const m = state.household.members.find((x) => x.id === el.dataset.id); if (m) liveAvatar(el, { ...m, name: el.value }); break; }
    case 'lib-q':
      ui.lib.q = el.value;
      document.getElementById('lib-grid').innerHTML = libraryGrid();
      break;
  }
});
$app.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.field === 'hh-name') commit({ ...state, household: { ...state.household, name: S.cleanText(el.value, 30) } }, { toast: { text: 'Saved' } });
  if (el.dataset.field === 'live-member-name') {
    const name = S.cleanText(el.value, 24);
    if (!name) return render();
    commitWithUndo(C.updateMembers(state, state.household.members.map((m) => (m.id === el.dataset.id ? { ...m, name } : m)), 'Name changed'));
  }
});
let swipeY = null;
$app.addEventListener('touchstart', (e) => { const sh = e.target.closest('.sheet, .peek'); swipeY = sh && sh.scrollTop <= 0 ? e.touches[0].clientY : null; }, { passive: true });
$app.addEventListener('touchend', (e) => { if (swipeY != null && ui.sheet && e.changedTouches[0].clientY - swipeY > 90) { ui.sheet = null; render(); } swipeY = null; }, { passive: true });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && ui.sheet) { ui.sheet = null; render(); }
});

// Keyboard: --kb is how much of the layout viewport the keyboard covers; sheets sit above it.
if (window.visualViewport) {
  const vv = window.visualViewport;
  const kb = () => document.documentElement.style.setProperty('--kb', Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) + 'px');
  vv.addEventListener('resize', kb);
  vv.addEventListener('scroll', kb);
  kb();
}
// A focused field that ends up under the keyboard or a sticky bar is scrolled into view.
document.addEventListener('focusin', (e) => {
  const el = e.target;
  if (!el.matches || !el.matches('input, textarea, select')) return;
  setTimeout(() => {
    const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    const r = el.getBoundingClientRect();
    if (r.bottom > vh - 96 || r.top < 0) el.scrollIntoView({ block: 'center' });
  }, 350);
});

const fileInput = document.getElementById('restore-file');
fileInput.addEventListener('change', async () => {
  const f = fileInput.files[0];
  fileInput.value = '';
  if (!f) return;
  const r = S.parseBackup(await f.text(), todayIso());
  if (r.error) { ui.toast = { text: r.error }; return render(); }
  const doIt = () => { S.clearDraft(localStorage); ui.draft = null; ui.resumed = null; state = C.rollover(r.state, todayIso()); if (!persist()) saveFailed(); ui.tab = 'today'; ui.toast = { text: 'Backup restored.' }; go('home'); };
  if (state.phase === 'ready') confirmSheet('Restore this backup?', 'It replaces the household on this device.', 'Restore', doIt, true);
  else doIt();
});

// ---------- rollover on load and on return ----------
// Returns true when it changed what is on screen (new week, or a new day), so a tap that triggered it is dropped.
let shownDay = todayIso();
function checkRollover() {
  const day = todayIso();
  const dayChanged = day !== shownDay;
  shownDay = day;
  if (state.phase !== 'ready') return false;
  const next = C.rollover(state, day);
  if (next !== state) {
    // The recap card already says how the week went; a toast would only cover Monday's list.
    commit(next, { toast: C.recapFor(next) ? null : { text: COPY.freshWeek } });
    return true;
  }
  if (dayChanged && ui.screen === 'home') { render(); return true; }
  return false;
}
setInterval(() => { if (document.visibilityState !== 'hidden') checkRollover(); }, 30000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') checkRollover();
  else { const chores = libraryEdits(); if (chores) { state = C.setChores(state, chores, 'Chores updated'); persist(); ui.lib.selected = new Map(state.household.chores.map((c) => [c.id, { ...c }])); } }
});
window.addEventListener('pageshow', checkRollover);

// ---------- boot ----------
function damagedSheet() {
  if (!loaded.problem) return;
  const l = loaded.lost;
  const parts = l ? [l.members && l.members + (l.members === 1 ? ' person' : ' people'), l.chores && l.chores + (l.chores === 1 ? ' chore' : ' chores'), l.tasks && l.tasks + (l.tasks === 1 ? ' task' : ' tasks')].filter(Boolean).join(', ') : '';
  ui.sheet = { kind: 'info', title: loaded.problem === 'partial' ? 'Some saved data couldn\u2019t be read' : 'Saved data couldn\u2019t be read',
    html: '<p>' + (loaded.problem === 'partial' ? 'Part of your household couldn\u2019t be read and was left out (' + esc(parts) + ').' : 'Chorely couldn\u2019t read the household saved on this device, so it\u2019s starting fresh.') +
      ' The original is kept on this device until you delete all data.</p><div class="stack"><button class="btn primary" data-action="save-original">Save the original as a file</button></div>' };
}
function boot() {
  render();
  if (state.phase === 'ready') askPersist();
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  setTimeout(() => {
    checkRollover();
    const shareMatch = location.hash.match(new RegExp('[#&]' + SHARE_PARAM + '='));
    if (shareMatch) {
      const r = S.parseShare(location.hash);
      history.replaceState(null, '', location.pathname + location.search);
      ui.screen = state.phase === 'ready' ? 'home' : 'welcome';
      if (r.error) { ui.toast = { text: r.error }; render(); }
      else applyShare(r.setup);
      return;
    }
    ui.screen = state.phase === 'ready' ? 'home' : 'intro';
    if (state.phase === 'ready') S.clearDraft(localStorage);
    else {
      const saved = S.loadDraft(localStorage);
      if (saved) {
        ui.draft = saved.draft;
        if (saved.screen === 'library') ui.lib = libState(ui.draft.selected, 'setup');
        ui.screen = ui.resumed = saved.screen;
      }
    }
    damagedSheet();
    render(); window.scrollTo(0, 0);
  }, reduce ? 200 : 1100);
}
boot();

if ('serviceWorker' in navigator && location.protocol !== 'file:' && !params.has('nosw')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// ---------- hold gesture on chore cards ----------
// A short wait, then the card sinks a little (0.98) while the finger stays down; at 400 ms it lifts into the preview.
const HOLD_PRESS_MS = 80;
const HOLD_OPEN_MS = 400;
const HOLD_MOVE_PX = 10;
let holdPress = null;
let peekSuppress = false;
let suppressTimer = 0;
function armSuppress() {
  peekSuppress = true;
  clearTimeout(suppressTimer);
  suppressTimer = setTimeout(() => { peekSuppress = false; }, 700);
}
function endHold() {
  if (!holdPress) return;
  clearTimeout(holdPress.pressT);
  clearTimeout(holdPress.openT);
  if (!holdPress.opened) holdPress.card.classList.remove('hold-press');
  if (holdPress.opened) armSuppress();
  holdPress = null;
}
$app.addEventListener('pointerdown', (e) => {
  peekSuppress = false;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (ui.sheet) return;
  if (e.target.closest('.check, .letgo-btn, .more-btn')) return;
  const main = e.target.closest('.task .task-main[data-hold]');
  if (!main) return;
  endHold();
  const card = main.closest('.task');
  holdPress = { main, card, id: e.pointerId, x: e.clientX, y: e.clientY, opened: false };
  holdPress.pressT = setTimeout(() => { if (holdPress && !holdPress.opened) card.classList.add('hold-press'); }, HOLD_PRESS_MS);
  holdPress.openT = setTimeout(() => {
    if (!holdPress) return;
    holdPress.opened = true;
    try { if (navigator.vibrate) navigator.vibrate(8); } catch { /* unsupported */ }
    openPeek(main.dataset.id, main.dataset.group ? main.dataset.group.split(' ') : null, main);
    armSuppress();
  }, HOLD_OPEN_MS);
});
$app.addEventListener('pointermove', (e) => {
  if (!holdPress || holdPress.opened || e.pointerId !== holdPress.id) return;
  if (Math.hypot(e.clientX - holdPress.x, e.clientY - holdPress.y) > HOLD_MOVE_PX) endHold();
});
$app.addEventListener('pointerup', endHold);
$app.addEventListener('pointercancel', endHold);
window.addEventListener('scroll', () => { if (holdPress && !holdPress.opened) endHold(); }, { passive: true, capture: true });
window.addEventListener('resize', () => { if (ui.sheet && ui.sheet.peek) layoutPeek(true); });
$app.addEventListener('contextmenu', (e) => { if (e.target.closest('.task')) e.preventDefault(); });
