// Chorely UI: renders screens into #app and wires events by delegation.
import { APP_NAME, TAGLINE, COPY, SHARE_PARAM, STORAGE_KEY } from './config.js?v=15';
import * as C from './core.js?v=15';
import * as S from './store.js?v=15';
import { CHORES as LIBRARY, PACKS, ROOMS, DEFAULT_PACK_ID } from './library.js?v=15';

// ---------- helpers ----------
const $app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const params = new URLSearchParams(location.search);
// Test hook: ?today=YYYY-MM-DD pins the calendar day (used by the browser test for rollover).
const todayIso = () => (/^\d{4}-\d{2}-\d{2}$/.test(params.get('today') || '') ? params.get('today') : C.toIso(new Date()));
const uid = (p) => p + Math.random().toString(36).slice(2, 9);
const COLORS = ['#A65A3B', '#2E7458', '#6B55C4', '#2F6690', '#99466F', '#6E6420', '#2D6F73', '#8A4F2A'];
const ROOM_ICON = { Kitchen: '🍳', Bathroom: '🛁', Living: '🛋️', Bedroom: '🛏️', Laundry: '🧺', Household: '🏠', Outdoor: '🌳', Pets: '🐾' };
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
  draft: null, lib: null, person: 'all', shareNotice: false,
};
const colorOf = (id) => {
  const i = state.household.members.findIndex((m) => m.id === id);
  const j = i >= 0 ? i : (ui.draft?.members || []).findIndex((m) => m.id === id);
  return COLORS[(j >= 0 ? j : 0) % COLORS.length];
};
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
  commit(next, { toast: label && next !== state ? { text: label, undo: true, ms } : null });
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
// Avatar text: the name's initial; an unnamed or default "Person N" member shows their number, so defaults never look alike.
const memberNo = (id) => {
  const i = state.household.members.findIndex((m) => m.id === id);
  return (i >= 0 ? i : (ui.draft?.members || []).findIndex((m) => m.id === id)) + 1 || 1;
};
const avatarText = (m) => {
  const n = (m.name || '').trim();
  const d = /^Person (\d+)$/.exec(n);
  return d ? d[1] : n ? n.charAt(0).toUpperCase() : String(memberNo(m.id));
};
const avatar = (m, size = '') => '<span class="av ' + size + '" style="background:' + colorOf(m.id) + '" aria-hidden="true">' + esc(avatarText(m)) + '</span>';
const backBtn = (action) => '<button class="icon-btn" data-action="' + action + '" aria-label="Back"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg></button>';
function stepHeader(n, back) {
  return '<div class="step-head">' + backBtn(back) + '<div class="bars" aria-hidden="true">' + [1, 2, 3].map((i) => '<i class="' + (i <= n ? 'on' : '') + '"></i>').join('') + '</div><span class="stepn">' + n + ' of 3</span></div>';
}
const logo = (cls = '') => '<span class="logo ' + cls + '" aria-hidden="true"><svg viewBox="0 0 64 64" width="60%" height="60%"><path d="M10 30 32 12l22 18" fill="none" stroke="#FF7A5C" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 28v22a4 4 0 0 0 4 4h24a4 4 0 0 0 4-4V28" fill="#FFF1E8" stroke="#FF7A5C" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="M23 39.5l6.5 6.5L42 33" fill="none" stroke="#2FA37C" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';

// One scale for every card on a screen (opts.scale), so equal minutes draw equal bars.
const barScale = (st, members) => Math.max(1, ...members.map((m) => Math.max(st.targets[m.id], st.loads[m.id]))) * 1.15;
function fairCard(m, assigned, target, shareTotal, opts = {}) {
  const scale = opts.scale || Math.max(target, assigned, 1) * 1.15;
  const w = Math.min(100, (assigned / scale) * 100);
  const mark = Math.min(100, (target / scale) * 100);
  const doneW = opts.done != null ? Math.min(100, (opts.done / scale) * 100) : null;
  const shareWord = m.share === 1 ? 'Full share' : 'Half share';
  return '<div class="pc">' +
    '<div class="pc-top">' + avatar(m) + '<div class="nm"><b>' + esc(m.name) + '</b><small>' + shareWord + ' · target ' + fmtMin(target) + ' min</small></div>' +
    '<div class="mins">' + fmtMin(assigned) + '<small>' + (opts.done != null ? ' min' : ' min/wk') + '</small><small class="mins-lbl">assigned</small></div></div>' +
    '<div class="bar" role="img" aria-label="' + esc(m.name) + ': ' + fmtMin(assigned) + ' minutes assigned, target ' + fmtMin(target) + '">' +
    '<i class="load" style="width:' + w + '%;background:' + colorOf(m.id) + '33"></i>' +
    (doneW != null ? '<i class="done" style="width:' + doneW + '%;background:' + colorOf(m.id) + '"></i>' : '<i class="done" style="width:' + w + '%;background:' + colorOf(m.id) + '"></i>') +
    '<b class="mark" style="left:' + mark + '%"></b></div>' +
    (opts.done != null ? '<p class="pc-line">' + fmtMin(opts.done) + ' min done</p>' : '') +
    (opts.chips || '') + '</div>';
}
// One line of move/trade math: the receiver's new total against their target.
const totalLine = (total, target, when, lower = false) => (lower ? 'would have ' : 'Would have ') + fmtMin(total) + ' min ' + when + ' · target ' + fmtMin(target);
function statusCard(st, when = 'a week', members = []) {
  const off = C.targetGaps(members, st).map((g) => COPY.offTarget(members.find((m) => m.id === g.memberId).name, g.diff)).join(' · ');
  return '<div class="status ' + (st.balanced ? 'ok' : 'close') + '" role="status"><span class="st-ic" aria-hidden="true">⚖️</span><div><b>' +
    (st.balanced || !off ? COPY.balanced : esc(off)) + '</b><small>' + fmtMin(st.total) + ' min ' + when + ' · the dark mark is each person\u2019s target</small></div></div>';
}

// ---------- screens ----------
function splash() {
  return '<section class="screen splash" aria-label="' + esc(APP_NAME) + '">' +
    '<div class="splash-center">' + logo('big') + '<h1 class="brand">' + esc(APP_NAME) + '</h1><p class="tag">' + esc(TAGLINE) + '</p></div>' +
    '<div class="splash-bottom"><div class="track"><i class="fill"></i></div><p>' + esc(COPY.splashStatus) + '</p></div></section>';
}

// Intro art, in COPY.intro order (split, library, check-off). Files come from scripts/import-intro-art.mjs.
export const INTRO_ART = ['intro/intro-split.svg', 'intro/intro-library.svg', 'intro/intro-checkoff.svg'];
// Slides live in a horizontal scroll-snap track (native swipe). Top row, dots and button sit outside the
// track, so they never move between cards. Changing cards updates only that chrome (introChrome), not the track.
function intro() {
  const slides = COPY.intro;
  const i = ui.introIdx;
  return '<section class="screen intro">' +
    '<div class="top-row"><span class="mini">' + logo('small') + esc(APP_NAME) + '</span><span class="top-actions">' +
      '<button class="link now" data-action="start-setup">Get started now</button>' +
      '<button class="link skip" data-action="to-welcome">Skip</button></span></div>' +
    '<div class="intro-track" id="intro-track" tabindex="0" role="region" aria-roledescription="carousel" aria-label="Introduction, use arrow keys or swipe">' +
      slides.map((s, j) => '<div class="intro-slide" role="group" aria-roledescription="slide" aria-label="' + (j + 1) + ' of ' + slides.length + '" data-i="' + j + '">' +
        '<div class="intro-art"><img src="' + INTRO_ART[j] + '" alt="" width="300" height="300" decoding="async"></div>' +
        '<div class="intro-copy"><h2>' + esc(s.title) + '</h2><p>' + esc(s.body) + '</p></div></div>').join('') +
    '</div>' +
    '<div class="dots" aria-label="Intro slides">' + slides.map((_, j) => '<button class="dot" data-action="intro-go" data-i="' + j + '" aria-label="Slide ' + (j + 1) + '"></button>').join('') + '</div>' +
    '<div class="bottom"><button class="btn primary" id="intro-next" data-action="intro-next">Next</button></div></section>';
}
// Sync everything that depends on the current card, without touching the track's scroll position.
function introChrome() {
  const i = ui.introIdx;
  const last = i === COPY.intro.length - 1;
  $app.querySelectorAll('.intro .dot').forEach((d, j) => { d.classList.toggle('on', j === i); d.toggleAttribute('aria-current', j === i); });
  $app.querySelectorAll('.intro-slide').forEach((s, j) => { s.toggleAttribute('inert', j !== i); s.setAttribute('aria-hidden', j === i ? 'false' : 'true'); });
  // Hidden top-row buttons keep their space (visibility) and leave the tab order and accessibility tree (inert).
  const show = (el, on) => { if (el) { el.classList.toggle('gone', !on); el.toggleAttribute('inert', !on); el.setAttribute('aria-hidden', on ? 'false' : 'true'); } };
  show($app.querySelector('.intro .now'), i === 0);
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
    '<button class="btn ghost wrap" data-action="paste-share">' + esc(COPY.welcomeShare) + '</button>' +
    '<button class="link guide-link" data-action="open-guide" data-part="get">' + esc(COPY.guideGetLink) + '</button>' +
    '<button class="btn ghost" data-action="restore">Restore from a backup file</button>' +
    '<p class="fine">Use first names or nicknames. Nothing leaves this phone unless you share a link or save a backup.</p>' +
    '<p class="fine note-home">On iPhone, Safari and a Home Screen app keep separate data. To move a household, save a backup file in More, then restore it in the other.</p>' +
    '</div></section>';
}

// "Who's doing chores": heading with a "?" that explains Full and Half, used in setup and in More.
function shareHead(count = '') {
  return '<div class="share-head"><h2 class="lbl">Who\u2019s doing chores</h2>' +
    '<button class="help-btn" data-action="share-help" aria-label="How Full and Half work"><span aria-hidden="true">?</span></button>' +
    (count ? '<span class="share-count">' + esc(count) + '</span>' : '') + '</div>' +
    '<p class="share-hint">Pick Half for anyone who should do less, like a kid or someone who\u2019s often away.</p>';
}
// Each person's part of the chores, from the shares (Full = 1, Half = 0.5).
function pctLine(members, m) {
  const total = members.reduce((sum, x) => sum + x.share, 0) || 1;
  return '<small class="pct" data-testid="pct">' + Math.round((m.share / total) * 100) + '% of the chores</small>';
}
function setup1() {
  const d = ui.draft;
  return '<section class="screen setup">' + stepHeader(1, d.replacing ? 'cancel-share' : 'to-welcome') +
    '<div class="head"><h1>Set up your household</h1>' + headSub('Tell us who shares the chores.') + '</div>' +
    (d.fromShare ? '<p class="note">Copied from a share link. This is your own copy; it won\u2019t sync.' + (d.replacing ? ' Your current household stays saved until you tap \u201cStart my week\u201d.' : '') + '</p>' : '') +
    (d.replacing ? '<button class="btn ghost" data-action="cancel-share">Cancel and keep my household</button>' : '') +
    '<label class="lbl" for="home-name">Home name</label>' +
    '<div class="field"><span aria-hidden="true">🏠</span><input id="home-name" data-field="home-name" maxlength="30" placeholder="Our home" value="' + esc(d.name) + '" autocomplete="off"></div>' +
    '<div class="count-card"><div><b>How many people split chores?</b><small class="q">You can change this later</small></div>' +
    '<div class="stepper"><button class="sq" data-action="people-minus" aria-label="Fewer people"' + (d.members.length <= C.MIN_MEMBERS ? ' disabled' : '') + '>−</button>' +
    '<span class="n" aria-live="polite" data-testid="people-count">' + d.members.length + '</span>' +
    '<button class="sq plus" data-action="people-plus" aria-label="More people"' + (d.members.length >= C.MAX_MEMBERS ? ' disabled' : '') + '>+</button></div></div>' +
    shareHead() +
    '<div class="people-list">' + d.members.map((m, i) =>
      '<div class="person">' + avatar(m) + '<label class="sr" for="pn-' + i + '">Name of person ' + (i + 1) + '</label><span class="pcol"><input id="pn-' + i + '" class="pname" data-field="member-name" data-i="' + i + '" maxlength="24" placeholder="' + (i === 0 ? 'Add your name' : 'Add name') + '" value="' + esc(m.name) + '" autocomplete="off">' + pctLine(d.members, m) + '</span>' +
      seg('share-' + i, m.share, i) + '</div>').join('') + '</div>' +
    '<div class="bottom sticky"><button class="btn primary" data-action="setup-next1">Continue</button></div></section>';
}
const seg = (name, share, i) => '<div class="seg" role="radiogroup" aria-label="Share">' +
  '<button role="radio" aria-checked="' + (share === 1) + '" class="' + (share === 1 ? 'on' : '') + '" data-action="set-share" data-i="' + i + '" data-share="1">Full</button>' +
  '<button role="radio" aria-checked="' + (share === 0.5) + '" class="' + (share === 0.5 ? 'on' : '') + '" data-action="set-share" data-i="' + i + '" data-share="0.5">Half</button></div>';

function libraryGrid() {
  const L = ui.lib;
  const q = L.q.trim().toLowerCase();
  const custom = [...L.selected.values()].filter((c) => !LIBRARY.some((x) => x.id === c.id));
  const all = [...custom, ...LIBRARY.map((c) => L.selected.get(c.id) || c)];
  const list = all.filter((c) => (L.room === 'All' || c.room === L.room) && (!q || c.name.toLowerCase().includes(q) || c.room.toLowerCase().includes(q)));
  const tiles = list.map((c) => {
    const on = L.selected.has(c.id);
    return '<div class="tile ' + (on ? 'on' : '') + '"><button class="tile-main" data-action="toggle-chore" data-id="' + esc(c.id) + '" aria-pressed="' + on + '">' +
      '<span class="tic" aria-hidden="true">' + choreIcon(c) + '</span><span class="tx"><b>' + esc(c.name) + '</b><span class="meta"><span class="pill">' + fmtMin(c.minutes) + ' min</span><span class="pill f">' + freqLabel(c.timesPerWeek) + '</span></span></span></button>' +
      (on ? '<button class="edit" data-action="edit-chore" data-id="' + esc(c.id) + '" aria-label="Edit minutes for ' + esc(c.name) + '">✎</button>' : '') + '</div>';
  }).join('');
  return tiles + '<button class="tile add" data-action="add-custom"><span class="tic" aria-hidden="true">+</span><span class="tx"><b>Add your own</b><span class="meta small">Name · min · how often</span></span></button>' +
    (list.length ? '' : '<p class="empty">No chores match. Try another word, or add your own.</p>');
}
function libraryTotals() {
  const chosen = [...ui.lib.selected.values()];
  const total = C.totalWeeklyMinutes(chosen);
  const people = ui.lib.mode === 'setup' ? ui.draft.members : state.household.members;
  const shares = people.reduce((s, m) => s + m.share, 0) || 1;
  return '<b>' + chosen.length + ' chore' + (chosen.length === 1 ? '' : 's') + ' selected</b><small>' + fmtMin(total) + ' min a week<span class="per-share"> · about ' + fmtMin(total / shares) + ' per full share</span></small>';
}
function library() {
  const L = ui.lib;
  const setup = L.mode === 'setup';
  const packs = PACKS.map((p) => {
    const on = L.pack === p.id;
    return '<button class="pack ' + (on ? 'on' : '') + '" data-action="toggle-pack" data-id="' + esc(p.id) + '" aria-pressed="' + on + '"><b>' + esc(p.name) + '</b><small>' + p.choreIds.length + ' chores</small></button>';
  }).join('');
  return '<section class="screen library">' + (setup ? stepHeader(2, 'back-setup1') : '<div class="step-head">' + backBtn('leave-library') + '<span class="stepn">Chores</span></div>') +
    '<div class="head"><h1>' + (setup ? 'Pick your chores' : 'Your chores') + '</h1>' + headSub('Tap to add from the library, or start with a pack.') + '</div>' +
    '<div class="search"><span aria-hidden="true">🔍</span><label class="sr" for="lib-q">Search chores</label><input id="lib-q" type="search" data-field="lib-q" placeholder="Search chores" value="' + esc(L.q) + '" autocomplete="off"></div>' +
    '<div class="chips" role="group" aria-label="Filter by room">' + ['All', ...ROOMS].map((r) => '<button class="chip ' + (L.room === r ? 'on' : '') + '" data-action="room" data-room="' + esc(r) + '" aria-pressed="' + (L.room === r) + '">' + (r === 'All' ? '' : (ROOM_ICON[r] || '') + ' ') + esc(r) + '</button>').join('') + '</div>' +
    '<p class="lbl">Starter packs</p><div class="packs">' + packs + '</div>' +
    '<div class="grid" id="lib-grid">' + libraryGrid() + '</div>' +
    '<div class="bottom sticky"><div class="next-bar"><div class="tot" id="lib-tot" aria-live="polite">' + libraryTotals() + '</div><button class="btn small" data-action="' + (setup ? 'setup-next2' : 'leave-library') + '"' + (L.selected.size ? '' : ' disabled') + '>' + (setup ? 'Next →' : 'Done') + '</button></div></div></section>';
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
    .map((c) => '<button class="cchip" data-action="' + action + '" data-id="' + esc(c.id) + '">' + choreIcon(c, 'inline') + esc(c.name) + ' · ' + freqLabel(c.timesPerWeek).toLowerCase() + (c.pinned ? ' 📌' : '') + '</button>').join('') + '</div>';
}
function setup3() {
  const d = ui.draft;
  const chores = draftSplit();
  const st = C.balanceStatus(d.members, chores);
  return '<section class="screen split">' + stepHeader(3, 'back-setup2') +
    '<div class="head"><h1>Here\u2019s your fair split</h1>' + headSub('Balanced by minutes and each person\u2019s share. Tap a chore to move it.') + '</div>' +
    statusCard(st, 'a week', d.members) +
    d.members.map((m) => fairCard(m, st.loads[m.id], st.targets[m.id], st.total, { scale: barScale(st, d.members), chips: chipsFor(chores, m.id, 'draft-move') })).join('') +
    (Object.keys(d.pins).length || Object.keys(d.owners || {}).length ? '<button class="btn ghost" data-action="draft-balance">Balance the week</button>' : '') +
    '<p class="fine">Weeks start on Monday.</p>' +
    '<div class="bottom sticky"><button class="btn primary" data-action="start-week">Start my week</button></div></section>';
}

// ---------- home tabs ----------
// How a task got here this week: handed over (one way), swapped (a trade), moved (older saves can't tell), carried over.
const movedWord = (t) => (t.swapped ? (t.moved === 'handover' ? ' · handed over' : t.moved === 'trade' ? ' · swapped' : ' · moved') : '') + (t.carried ? ' · carried over' : '');
const letGoBtn = (ids, label) => '<button class="letgo-btn" data-action="let-go" data-ids="' + esc(ids.join(' ')) + '" aria-label="' + esc(label) + '">Let go</button>';
function taskRow(t, { showDay = false, letGo = false } = {}) {
  const c = choreOf(t.choreId);
  if (!c) return '';
  const m = { id: t.assigneeId, name: memberName(t.assigneeId) };
  return '<li class="task ' + (t.done ? 'done' : t.letGo ? 'letgo' : '') + '">' +
    '<button class="check" data-action="toggle-task" data-id="' + esc(t.id) + '" role="checkbox" aria-checked="' + t.done + '" aria-label="' + esc(c.name) + ', ' + esc(m.name) + '"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button>' +
    '<button class="task-main" data-action="task-sheet" data-id="' + esc(t.id) + '"><span class="tic" aria-hidden="true">' + choreIcon(c) + '</span><span class="tx"><b>' + esc(c.name) + '</b><small>' + (showDay ? DAY_NAMES_SAFE(t.day) + ' · ' : '') + t.minutes + ' min' + movedWord(t) + (t.letGo ? ' · let go' : '') + '</small></span>' + avatar(m, 'sm') + '</button>' +
    (letGo ? letGoBtn([t.id], 'Let go of ' + c.name + ' (' + DAY_LONG[t.day] + ')') : '') + '</li>';
}
/** Missed chores: repeats of the same chore for the same person are one row, let go together. */
function missedRows(tasks) {
  const groups = new Map();
  for (const t of tasks) {
    const k = t.choreId + '|' + t.assigneeId;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  return [...groups.values()].map((g) => {
    if (g.length === 1) return taskRow(g[0], { showDay: true, letGo: true });
    const c = choreOf(g[0].choreId);
    if (!c) return '';
    const m = { id: g[0].assigneeId, name: memberName(g[0].assigneeId) };
    const oldest = g[0];
    return '<li class="task group" data-testid="missed-group"><span class="count" aria-hidden="true">×' + g.length + '</span>' +
      '<button class="task-main" data-action="task-sheet" data-id="' + esc(oldest.id) + '" data-group="' + esc(g.map((t) => t.id).join(' ')) + '"><span class="tic" aria-hidden="true">' + choreIcon(c) + '</span><span class="tx"><b>' + esc(c.name) + '</b><small>Missed ' + g.length + ' times · ' + g.map((t) => C.DAY_NAMES[t.day]).join(', ') + '</small></span>' + avatar(m, 'sm') + '</button>' +
      letGoBtn(g.map((t) => t.id), 'Let go of all ' + g.length + ' ' + c.name) + '</li>';
  }).join('');
}
// Monday recap: what got done first, one plain streak line, then last week's unfinished non-daily chores.
function recapCard() {
  const r = C.recapFor(state);
  if (!r) return '';
  const weeks = (n) => n + ' week' + (n === 1 ? '' : 's');
  const streak = r.why === 'kept' ? '🔥 Streak kept: ' + weeks(r.streak) + ' in a row.'
    : r.why === 'reset' ? '🌱 Fewer than ' + Math.round(C.GOOD_WEEK_RATE * 10) + ' in 10 chores got done, so a new streak starts this week.'
    : r.why === 'skipped' ? '🌱 Chorely wasn\u2019t opened for ' + weeks(r.skipped) + ', so a new streak starts this week.'
    : (r.streak > 0 ? '🔥 Still a ' + weeks(r.streak) + ' streak. ' : '') + 'Your first week was only ' + r.days + ' day' + (r.days === 1 ? '' : 's') + ', so it didn\u2019t count toward the streak.';
  // Every chore that can be carried over comes first (the first few shown, the rest one tap away);
  // chores already back this week are one collapsed line.
  const items = r.missed.map((x) => ({ x, c: choreOf(x.choreId), st: C.carryStatus(state, x) })).filter((i) => i.c && i.st !== 'gone');
  const carry = items.filter((i) => i.st === 'open' || i.st === 'carried');
  const back = items.filter((i) => i.st === 'due');
  const row = ({ x, c, st }) => '<li><span class="tic sm" aria-hidden="true">' + choreIcon(c) + '</span><span class="tx"><b>' + esc(c.name) + '</b><small>' + esc(memberName(x.assigneeId)) + ' · ' + x.minutes + ' min</small></span>' +
    (st === 'open' ? '<button class="btn small" data-action="recap-carry" data-id="' + esc(c.id) + '" aria-label="Carry ' + esc(c.name) + ' over to today">Carry over</button>' : '<em class="tag">Added to today</em>') + '</li>';
  const SHOW = 5;
  const open = carry.some((i) => i.st === 'open');
  return '<section class="recap" aria-labelledby="recap-h" data-testid="recap"><h2 id="recap-h">' + (r.skipped ? 'Week of ' + fmtDate(r.weekStart) : 'Last week') + '</h2>' +
    '<p class="recap-done"><b>' + r.tasksDone + ' of ' + r.tasksTotal + ' chores done</b> · ' + fmtMin(r.minutesDone) + ' min together' + (r.tasksDone ? ' 👏' : '') + '</p>' +
    '<p class="recap-streak">' + streak + '</p>' +
    (carry.length ? '<p class="lbl">Not finished</p><p class="fine">Carry over anything that can\u2019t wait. The rest is let go.</p><ul class="recap-list">' + carry.slice(0, SHOW).map(row).join('') + '</ul>' +
      (carry.length > SHOW ? '<details class="recap-more"><summary>And ' + (carry.length - SHOW) + ' more</summary><ul class="recap-list">' + carry.slice(SHOW).map(row).join('') + '</ul></details>' : '') : '') +
    (back.length ? '<details class="recap-more recap-back" data-testid="recap-back"><summary>' + back.length + ' unfinished chore' + (back.length === 1 ? ' is' : 's are') + ' back this week on ' + (back.length === 1 ? 'its' : 'their') + ' own</summary><p class="fine">' + back.map((i) => esc(i.c.name)).join(', ') + '</p></details>' : '') +
    (r.more ? '<p class="fine">And ' + r.more + ' more not listed.</p>' : '') +
    '<button class="btn ' + (open ? 'ghost' : 'primary') + '" data-action="recap-dismiss">' + (open ? 'Let the rest go' : 'Got it') + '</button></section>';
}
const DAY_NAMES_SAFE = (d) => C.DAY_NAMES[d];
function personChips() {
  if (state.household.members.length < 2) return '';
  return '<div class="chips" role="group" aria-label="Show chores for">' + [{ id: 'all', name: 'Everyone' }, ...state.household.members].map((m) =>
    '<button class="chip ' + (ui.person === m.id ? 'on' : '') + '" data-action="person" data-id="' + esc(m.id) + '" aria-pressed="' + (ui.person === m.id) + '">' + esc(m.name) + '</button>').join('') + '</div>';
}
const forPerson = (tasks) => (ui.person === 'all' ? tasks : tasks.filter((t) => t.assigneeId === ui.person));
function streakPill() {
  const s = state.streak;
  return '<span class="streak" title="Household streak">' + (s.current > 0 ? '🔥 ' + s.current + '-week household streak' : '🌱 New streak this week') + '</span>';
}
function weekProgress() {
  const tasks = state.week.tasks;
  const done = tasks.filter((t) => t.done).length;
  const need = Math.ceil(tasks.length * C.GOOD_WEEK_RATE);
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  const lg = tasks.filter((t) => t.letGo).length;
  const short = 7 - (state.week.firstDay || 0) <= C.SHORT_WEEK_DAYS;
  return '<div class="progress-card"><div class="pg-top"><b>This week together</b><span>' + done + ' of ' + tasks.length + ' done' + (lg ? ' · ' + lg + ' let go' : '') + '</span></div>' +
    '<div class="bar"><i class="done" style="width:' + pct + '%;background:var(--sage)"></i></div>' +
    '<small>' + (!tasks.length ? 'Nothing due before Monday. Your first full week starts then.' : short ? 'A short first week doesn\u2019t count toward the streak. Your first full week starts Monday.' : done >= need ? 'Streak kept! Everything else is a bonus.' : 'Finish ' + need + ' together to keep the streak going.') + '</small></div>';
}
function todayTab() {
  const d = C.todayIndex(state, todayIso());
  const today = forPerson(C.tasksForDay(state, d));
  const earlier = forPerson(C.openEarlier(state, todayIso()));
  const open = today.filter((t) => !t.done).length;
  return '<div class="tab-body"><div class="today-head"><h1>' + DAY_LONG[d] + '</h1><p>' + (today.length ? (open ? open + ' left today · ' + today.filter((t) => !t.done).reduce((s, t) => s + t.minutes, 0) + ' min' : 'All done for today 🎉') : 'Nothing due today.') + '</p></div>' +
    recapCard() + personChips() +
    '<ul class="tasks" aria-label="Today\u2019s chores">' + today.map((t) => taskRow(t)).join('') + '</ul>' +
    (earlier.length ? '<h2 class="sec">Still open from earlier this week</h2><ul class="tasks">' + missedRows(earlier) + '</ul>' : '') +
    weekProgress() + '</div>';
}
function weekTab() {
  const d = C.todayIndex(state, todayIso());
  let html = '<div class="tab-body"><div class="today-head"><h1>This week</h1><p>' + fmtDate(state.week.start) + ' – ' + fmtDate(C.addDays(state.week.start, 6)) + '</p></div>' + personChips() + weekProgress();
  for (let i = 0; i < 7; i++) {
    const tasks = forPerson(C.tasksForDay(state, i));
    html += '<section class="day ' + (i === d ? 'is-today' : '') + '"><h2 class="sec">' + DAY_LONG[i] + (i === d ? ' · today' : '') + '<span>' + tasks.reduce((s, t) => s + t.minutes, 0) + ' min</span></h2>' +
      (tasks.length ? '<ul class="tasks compact">' + tasks.map((t) => taskRow(t)).join('') + '</ul>' : '<p class="empty">' + (i < (state.week.firstDay || 0) ? 'Before you started.' : 'Nothing planned.') + '</p>') + '</section>';
  }
  return html + '</div>';
}
// This week's chores per person, from this week's tasks (so a hand-over shows on the new owner).
function weekChips(memberId) {
  const groups = new Map();
  for (const t of state.week.tasks) if (t.assigneeId === memberId && !t.letGo) (groups.get(t.choreId) || groups.set(t.choreId, []).get(t.choreId)).push(t);
  return '<div class="cchips">' + [...groups.values()].sort((a, b) => b.reduce((s, t) => s + t.minutes, 0) - a.reduce((s, t) => s + t.minutes, 0)).map((g) => {
    const c = choreOf(g[0].choreId);
    if (!c) return '';
    const open = g.find((t) => !t.done) || g[0];
    const allDone = g.every((t) => t.done);
    const moved = g.some((t) => t.swapped) ? (g.some((t) => t.moved === 'handover') ? ' · handed over' : g.some((t) => t.moved === 'trade') ? ' · swapped' : ' · moved') : '';
    return '<button class="cchip' + (allDone ? ' done' : '') + '" data-action="task-sheet" data-id="' + esc(open.id) + '">' + (allDone ? '<span class="ck" aria-hidden="true">✓</span><span class="sr">Done: </span>' : '') + choreIcon(c, 'inline') + esc(c.name) + (g.length > 1 ? ' ×' + g.length : '') + moved + (g.some((t) => t.carried) ? ' · carried over' : '') + '</button>';
  }).join('') + '</div>';
}
function splitTab() {
  const { members, chores } = state.household;
  const plan = ui.splitView === 'plan';
  const toggle = '<div class="seg split-view" role="group" aria-label="Show">' +
    [['week', 'This week'], ['plan', 'Every week']].map(([v, l]) => '<button class="' + ((plan ? 'plan' : 'week') === v ? 'on' : '') + '" data-action="split-view" data-view="' + v + '" aria-pressed="' + ((plan ? 'plan' : 'week') === v) + '">' + l + '</button>').join('') + '</div>';
  if (plan) {
    const st = C.balanceStatus(members, chores);
    return '<div class="tab-body"><div class="today-head"><h1>Fair split</h1><p>The every-week plan: who usually does each chore.</p></div>' + toggle + statusCard(st, 'a week', members) +
      members.map((m) => fairCard(m, st.loads[m.id], st.targets[m.id], st.total, { scale: barScale(st, members), chips: chipsFor(chores, m.id, 'chore-move') })).join('') +
      '<div class="stack"><button class="btn ghost" data-action="balance">Rebalance every-week plan</button><button class="btn ghost" data-action="open-library">Edit chores</button></div>' +
      '<p class="fine">Tap a chore to move it to someone else for every week. To trade just once, tap it in Today or Week.</p></div>';
  }
  // This week, after hand-overs, trades, carry-overs and let-go chores. Banner, minutes and owners share one source.
  const wb = C.weekBalance(state);
  return '<div class="tab-body"><div class="today-head"><h1>Fair split</h1><p>This week\u2019s chores, after any hand-overs and trades.</p></div>' + toggle + statusCard(wb, 'this week', members) +
    members.map((m) => fairCard(m, wb.loads[m.id], wb.targets[m.id], wb.total, { scale: barScale(wb, members), done: wb.done[m.id], chips: weekChips(m.id) })).join('') +
    '<div class="row-btns"><button class="btn ghost" data-action="open-library">Edit chores</button></div>' +
    '<p class="fine">Tap a chore to hand it over or trade it this week. To change who does it every week, use Every week.</p></div>';
}
function moreTab() {
  const item = (action, ic, label, sub = '', cls = '') => '<li><button class="more-item ' + cls + '" data-action="' + action + '"><span aria-hidden="true">' + ic + '</span><span><b>' + label + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</span></button></li>';
  return '<div class="tab-body"><div class="today-head"><h1>More</h1></div><ul class="more">' +
    item('open-people', '👥', 'Household & people', 'Names, shares, add or remove') +
    item('open-library', '🧹', 'Chores', 'Add, remove or change minutes') +
    item('open-history', '📅', 'Past weeks', state.history.length + ' saved') +
    item('share', '🔗', 'Share a copy of this setup', 'A link that copies it once. Not live sync.') +
    item('paste-share', '📋', 'Paste a share link') +
    item('open-guide', '❓', esc(COPY.guideTitle), 'Pictures and steps. One-time copies, no sync.') +
    item('backup', '💾', 'Save a backup file') +
    item('restore', '📂', 'Restore from a backup file') +
    item('about', 'ℹ️', 'About & privacy') +
    item('delete-all', '🗑️', 'Delete all data', 'Removes everything from this device', 'danger') +
    '</ul></div>';
}
function home() {
  const tabs = [['today', 'Today', '☀️'], ['week', 'Week', '🗓️'], ['split', 'Fair split', '⚖️'], ['more', 'More', '⋯']];
  const body = { today: todayTab, week: weekTab, split: splitTab, more: moreTab }[ui.tab]();
  return '<section class="screen home"><header class="home-head"><span class="mini">' + logo('small') + '<span class="hname">' + esc(state.household.name || 'Our home') + '</span></span>' + streakPill() + '</header>' +
    '<main id="main">' + body + '</main>' +
    '<nav class="tabbar" aria-label="Main">' + tabs.map(([id, label, ic]) => '<button data-action="tab" data-tab="' + id + '" class="' + (ui.tab === id ? 'on' : '') + '"' + (ui.tab === id ? ' aria-current="page"' : '') + '><span aria-hidden="true">' + ic + '</span>' + label + '</button>').join('') + '</nav></section>';
}

function people() {
  const ms = state.household.members;
  return '<section class="screen setup"><div class="step-head">' + backBtn('close-sub') + '<span class="stepn">Household</span></div>' +
    '<div class="head"><h1>Household &amp; people</h1><p>First names or nicknames only.</p></div>' +
    '<label class="lbl" for="hh-name">Home name</label><div class="field"><span aria-hidden="true">🏠</span><input id="hh-name" data-field="hh-name" maxlength="30" value="' + esc(state.household.name) + '" placeholder="Our home"></div>' +
    shareHead(ms.length + ' of ' + C.MAX_MEMBERS) + '<div class="people-list">' +
    ms.map((m, i) => '<div class="person">' + avatar(m) + '<label class="sr" for="mn-' + i + '">Name</label><span class="pcol"><input id="mn-' + i + '" class="pname" placeholder="Add name" data-field="live-member-name" data-id="' + esc(m.id) + '" maxlength="24" value="' + esc(m.name) + '">' + pctLine(ms, m) + '</span>' +
      seg('ls-' + i, m.share, i).replace(/set-share/g, 'live-share') + (ms.length > 1 ? '<button class="icon-btn sm" data-action="remove-member" data-id="' + esc(m.id) + '" aria-label="Remove ' + esc(m.name) + '">✕</button>' : '') + '</div>').join('') + '</div>' +
    (ms.length < C.MAX_MEMBERS ? '<button class="btn ghost" data-action="add-member">+ Add a person</button>' : '') + '</section>';
}
function historyScreen() {
  const h = state.history;
  return '<section class="screen setup"><div class="step-head">' + backBtn('close-sub') + '</div>' +
    '<div class="head"><h1>Past weeks</h1><p>Best household streak: ' + state.streak.best + ' week' + (state.streak.best === 1 ? '' : 's') + '.</p></div>' +
    (h.length ? h.map((e) => '<details class="hist"><summary><b>Week of ' + fmtDate(e.weekStart) + '</b><span>' + e.tasksDone + ' of ' + e.tasksTotal + ' done</span></summary><ul>' +
      e.members.map((m) => '<li><span>' + esc(m.name) + '</span><span>' + fmtMin(m.done) + ' of ' + fmtMin(m.assigned) + ' min</span></li>').join('') + '</ul></details>').join('')
      : '<p class="empty">Your first week will show up here after it ends.</p>') + '</section>';
}


// ---------- how to share or get a chore list ----------
// Apple's current Safari steps (checked Dec 29, 2026): https://support.apple.com/guide/iphone/turn-a-website-into-an-app-iphea86e5236/ios
export const APPLE_HOME_SCREEN_URL = 'https://support.apple.com/guide/iphone/turn-a-website-into-an-app-iphea86e5236/ios';
/** The app's own address, with no share fragment or query (so it never carries a household). */
export const appLink = () => location.origin + location.pathname;
// Small drawings in the app's palette, decorative (the steps say everything).
const art = (body) => '<svg class="guide-art" viewBox="0 0 160 96" aria-hidden="true" focusable="false">' + body + '</svg>';
const phone = (x, fill = '#FFFFFF') => '<rect x="' + x + '" y="8" width="46" height="80" rx="9" fill="' + fill + '" stroke="#3B2A2F" stroke-width="3"/><rect x="' + (x + 17) + '" y="13" width="12" height="3" rx="1.5" fill="#3B2A2F"/>';
const ART = {
  app: art(phone(20) + '<rect x="31" y="30" width="24" height="24" rx="7" fill="#FF8A5B"/><path d="M37 42l4 4 8-9" stroke="#fff" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M76 48h28" stroke="#B8432F" stroke-width="4" stroke-linecap="round"/><path d="M98 40l8 8-8 8" stroke="#B8432F" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' +
    phone(112, '#FFF1D6') + '<rect x="123" y="30" width="24" height="24" rx="7" fill="#FF8A5B" opacity=".45"/><text x="135" y="72" font-size="9" font-weight="800" text-anchor="middle" fill="#6E5850">new</text>'),
  send: art(phone(20) + [30, 42, 54].map((y) => '<rect x="29" y="' + y + '" width="6" height="6" rx="2" fill="#2E7458"/><rect x="38" y="' + (y + 1) + '" width="20" height="4" rx="2" fill="#6E5850"/>').join('') +
    '<path d="M76 48h28" stroke="#B8432F" stroke-width="4" stroke-linecap="round" stroke-dasharray="1 8"/><path d="M98 40l8 8-8 8" stroke="#B8432F" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' +
    phone(112) + [30, 42, 54].map((y) => '<rect x="121" y="' + y + '" width="6" height="6" rx="2" fill="none" stroke="#2E7458" stroke-width="1.6"/><rect x="130" y="' + (y + 1) + '" width="20" height="4" rx="2" fill="#6E5850"/>').join('')),
  get: art(phone(20) + '<rect x="27" y="34" width="32" height="14" rx="4" fill="#E3F2EA"/><path d="M31 41h24" stroke="#2E7458" stroke-width="3" stroke-linecap="round"/>' +
    '<rect x="70" y="26" width="36" height="46" rx="6" fill="#FFF1D6" stroke="#3B2A2F" stroke-width="3"/><rect x="80" y="21" width="16" height="9" rx="3" fill="#3B2A2F"/><path d="M78 44h20M78 54h14" stroke="#6E5850" stroke-width="3" stroke-linecap="round"/>' +
    phone(112) + '<rect x="121" y="30" width="28" height="12" rx="4" fill="#FF8A5B"/><path d="M121 52h28M121 60h20" stroke="#6E5850" stroke-width="3" stroke-linecap="round"/>'),
  home: art(phone(56, '#FFF1D6') + [0, 1, 2].map((r) => [0, 1].map((c) => '<rect x="' + (64 + c * 16) + '" y="' + (24 + r * 16) + '" width="11" height="11" rx="3" fill="' + (r === 2 && c === 1 ? '#FF8A5B' : '#E3D3C6') + '"/>').join('')).join('') +
    '<path d="M112 70 C 128 64, 130 50, 108 63" stroke="#B8432F" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M104 58l4 6-7 2" stroke="#B8432F" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'),
};
const q = (label) => '\u201c' + esc(label) + '\u201d';
function guide() {
  const ready = state.phase === 'ready';
  const steps = (list) => '<ol class="guide-steps">' + list.map((s) => '<li>' + s + '</li>').join('') + '</ol>';
  // From the welcome screen the reader has a list to get, so that part comes first; numbers follow the order shown.
  const order = ui.guideGetFirst ? ['get', 'app', 'send', 'home'] : ['app', 'send', 'get', 'home'];
  const parts = {};
  const sec = (id, title, body) => { parts[id] = { title, body }; return ''; };
  const show = (id, n) => '<section class="guide-sec" id="guide-' + id + '" aria-labelledby="guide-' + id + '-h">' + ART[id] + '<h2 id="guide-' + id + '-h"><span class="guide-n" aria-hidden="true">' + n + '</span>' + parts[id].title + '</h2>' + parts[id].body + '</section>';
  return '<section class="screen setup guide"><div class="step-head">' + backBtn('guide-back') + '<span class="stepn">Help</span></div>' +
    '<div class="head"><h1>' + esc(COPY.guideTitle) + '</h1><p>' + esc(APP_NAME) + ' has no accounts. Each phone keeps its own list.</p></div>' +
    '<p class="note" data-testid="no-sync">A shared chore list is a one-time copy. Check-offs, swaps and later changes don\u2019t sync between phones.</p>' +
    (sec('app', 'Share the app for their own list',
      steps(['Send them this link. They start fresh with an empty list.', 'They open it, tap ' + q(COPY.welcomeCta) + ' and pick their own chores.']) +
      '<label class="lbl" for="app-link">Link to ' + esc(APP_NAME) + '</label><input id="app-link" class="input" readonly value="' + esc(appLink()) + '">' +
      '<p class="ok" id="app-link-msg" role="status"></p><div class="stack"><button class="btn primary" data-action="share-app">Share ' + esc(APP_NAME) + '</button></div>') +
    sec('send', 'Send a copy of your chore list',
      steps(['In More, tap ' + q('Share a copy of this setup') + '.', 'Tap ' + q('Copy link') + ', then paste it in a message.', 'They get your home name, first names and chores, as their own copy.']) +
      (ready ? '<div class="stack"><button class="btn ghost" data-action="share">Share a copy of this setup</button></div>'
        : '<p class="fine">Set up your household first, then come back here.</p>')) +
    sec('get', 'Get someone else\u2019s chore list',
      // Two paths, each numbered on its own. Labels match the app: intro Skip, welcome paste button, More item,
      // paste sheet, replace confirm (only with a household), then the three setup steps.
      '<h3 class="guide-path">In the Home Screen app</h3>' +
      steps(['Press and hold the link they sent and tap ' + q('Copy Link') + '. Don\u2019t open it, or it opens in Safari.',
        'Open ' + esc(APP_NAME) + ' from your Home Screen. If the intro shows, tap ' + q('Skip') + '.',
        'Tap ' + q(COPY.welcomeShare) + ' Already have a household? Go to More and tap ' + q('Paste a share link') + ' instead.',
        'Paste the link and tap ' + q('Use this setup') + '. If you already have a household, tap ' + q('Use the copy') + '.',
        'Review it: tap ' + q('Continue') + ', ' + q('Next →') + ', then ' + q('Start my week') + '.']) +
      '<h3 class="guide-path">In Safari</h3>' +
      steps(['Tap the link they sent. ' + esc(APP_NAME) + ' opens in Safari with their setup. If you already have a household there, tap ' + q('Use the copy') + '.',
        'Review it: tap ' + q('Continue') + ', ' + q('Next →') + ', then ' + q('Start my week') + '.']) +
      '<p class="fine">A copy replaces the household on that phone only when you tap ' + q('Start my week') + '. Save a backup first if you want to keep it.</p>' +
      '<div class="stack"><button class="btn ghost" data-action="paste-share">Paste a share link</button></div>') +
    sec('home', 'Add ' + esc(APP_NAME) + ' to your Home Screen',
      '<p class="fine"><b>Do this first, before you set up.</b> A household set up in Safari stays in Safari.</p>' +
      steps(['Open ' + esc(APP_NAME) + ' in Safari.', 'Tap the ••• button, then tap ' + q('Share') + '. (With the Bottom or Top tab layout, tap the Share button.)',
        'Scroll down and tap ' + q('Add to Home Screen') + '. Not there? Tap ' + q('Edit Actions') + ' at the bottom and add it.',
        'Turn on ' + q('Open as Web App') + ', then tap ' + q('Add') + '.', 'Open ' + esc(APP_NAME) + ' from its new Home Screen icon.']) +
      '<p class="fine"><a href="' + APPLE_HOME_SCREEN_URL + '" target="_blank" rel="noopener">Apple\u2019s steps for adding a website to the Home Screen</a> (needs internet).</p>')) +
    order.map((id, i) => show(id, i + 1)).join('') +
    '</section>';
}

// ---------- sheets ----------
function sheetHtml() {
  const s = ui.sheet;
  if (!s) return '';
  let inner = '';
  if (s.kind === 'confirm') {
    inner = '<h2 id="sheet-title">' + esc(s.title) + '</h2><p>' + esc(s.body) + '</p><div class="stack"><button class="btn ' + (s.danger ? 'danger' : 'primary') + '" data-action="confirm-yes">' + esc(s.yes) + '</button><button class="btn ghost" data-action="close-sheet">Cancel</button></div>';
  } else if (s.kind === 'info') {
    inner = '<h2 id="sheet-title">' + esc(s.title) + '</h2>' + s.html + '<div class="stack"><button class="btn ghost" data-action="close-sheet">Close</button></div>';
  } else if (s.kind === 'chore') {
    const c = s.chore;
    inner = '<h2 id="sheet-title">' + (s.isNew ? 'Add your own chore' : 'Edit ' + esc(c.name)) + '</h2>' +
      (s.isNew ? '<label class="lbl" for="cf-name">Name</label><input id="cf-name" class="input" maxlength="40" value="' + esc(c.name) + '" placeholder="e.g. Water plants">' +
        '<label class="lbl" for="cf-room">Room</label><select id="cf-room" class="input">' + ROOMS.map((r) => '<option' + (r === c.room ? ' selected' : '') + '>' + esc(r) + '</option>').join('') + '</select>' : '') +
      '<label class="lbl" for="cf-min">Minutes each time</label><input id="cf-min" class="input" type="number" inputmode="numeric" min="1" max="600" value="' + c.minutes + '">' +
      '<label class="lbl" for="cf-freq">How often</label><select id="cf-freq" class="input">' + FREQS.map(([v, l]) => '<option value="' + v + '"' + (v === c.timesPerWeek ? ' selected' : '') + '>' + l + '</option>').join('') +
      (FREQS.some(([v]) => v === c.timesPerWeek) ? '' : '<option value="' + c.timesPerWeek + '" selected>' + freqLabel(c.timesPerWeek) + '</option>') + '</select>' +
      '<p class="err" id="cf-err" role="alert"></p><div class="stack"><button class="btn primary" data-action="save-chore">' + (s.isNew ? 'Add chore' : 'Save') + '</button><button class="btn ghost" data-action="close-sheet">Cancel</button></div>';
  } else if (s.kind === 'move') {
    // s.choreId, s.scope: 'draft' | 'live'
    const members = s.scope === 'draft' ? ui.draft.members : state.household.members;
    const chores = s.scope === 'draft' ? draftSplit() : state.household.chores;
    const c = chores.find((x) => x.id === s.choreId);
    const byId = new Map(members.map((m) => [m.id, m]));
    const opts = C.moveOptions(members, chores, c.id);
    inner = '<h2 id="sheet-title" class="with-icon">' + choreIcon(c, 'head') + '<span>Move ' + esc(c.name) + '</span></h2><p>For every week. Fairest choice first.</p><div class="choices">' +
      opts.map((o, k) => {
        const m = byId.get(o.memberId);
        return '<button class="choice ' + (o.current ? 'on' : '') + '" data-action="move-to" data-id="' + esc(m.id) + '">' + avatar(m, 'sm') + '<b>' + esc(m.name) + (o.current ? ' <em class="tag">Has it now</em>' : k === 0 && o.fair ? ' <em class="tag best">Fairest</em>' : '') + '</b><span>' +
          totalLine(o.total, o.target, 'a week') + '</span></button>';
      }).join('') + '</div><div class="stack"><button class="btn ghost" data-action="close-sheet">Cancel</button></div>';
  } else if (s.kind === 'task') {
    const t = state.week.tasks.find((x) => x.id === s.taskId);
    const c = t && choreOf(t.choreId);
    if (!t || !c) { ui.sheet = null; return ''; }
    const isMember = state.household.members.some((m) => m.id === t.assigneeId);
    // A grouped missed row: this sheet is about the oldest open one, out of the group's open misses.
    const group = (s.group || []).map((id) => state.week.tasks.find((x) => x.id === id)).filter((x) => x && !x.done && !x.letGo);
    const grouped = group.length > 1 && group[0].id === t.id;
    // Done chores can't be handed over or traded.
    const others = isMember && !t.done ? state.household.members.filter((m) => m.id !== t.assigneeId) : [];
    const ho = others.length ? C.handOverOptions(state, t.id) : [];
    const trade = C.tradeOptions(state, t.id);
    const mOf = (id) => state.household.members.find((m) => m.id === id);
    inner = '<h2 id="sheet-title" class="with-icon">' + choreIcon(c, 'head') + '<span>' + esc(c.name) + '</span></h2><p>' + DAY_LONG[t.day] + (grouped ? ', 1 of ' + group.length + ' missed' : '') + ' · ' + t.minutes + ' min · ' + esc(memberName(t.assigneeId)) + '</p>' +
      (t.letGo ? '<p class="note">Let go. It doesn\u2019t count as done. Check it off if it got done after all.</p>' : '') +
      (grouped ? '<div class="stack"><button class="btn primary" data-action="toggle-task" data-id="' + esc(t.id) + '" data-close="1">Check off ' + DAY_LONG[t.day] + '</button>' +
        '<button class="btn ghost" data-action="did-once" data-ids="' + esc(group.map((x) => x.id).join(' ')) + '">Did it once, let the rest go</button></div>' :
      '<div class="stack"><button class="btn ' + (t.done ? 'ghost' : 'primary') + '" data-action="toggle-task" data-id="' + esc(t.id) + '" data-close="1">' + (t.done ? 'Mark not done' : 'Check off') + '</button>' +
      (!t.done && !t.letGo && t.day < C.todayIndex(state, todayIso()) ? '<button class="btn ghost" data-action="let-go" data-ids="' + esc(t.id) + '" data-close="1">Let it go</button>' : '') + '</div>') +
      (others.length ? '<p class="lbl">Hand it over this week · fairest first</p><div class="choices">' + ho.map((o, k) => { const m = mOf(o.memberId);
        return '<button class="choice" data-action="hand-over" data-id="' + esc(m.id) + '">' + avatar(m, 'sm') + '<b>' + esc(m.name) + (k === 0 ? ' <em class="tag best">Fairest</em>' : '') + '</b><span>' + totalLine(o.total, o.target, 'this week') + '</span></button>'; }).join('') + '</div>' : '') +
      (trade.length ? '<details class="trade"><summary>Or trade for one of theirs · fairest first</summary><div class="choices">' + trade.slice(0, 40).map((o, k) => {
        const x = state.week.tasks.find((y) => y.id === o.taskId);
        const xc = choreOf(x.choreId);
        return '<button class="choice" data-action="trade" data-id="' + esc(x.id) + '"><span class="tic sm" aria-hidden="true">' + choreIcon(xc) + '</span><b>' + esc(xc.name) + ' (' + C.DAY_NAMES[x.day] + ') · ' + esc(memberName(x.assigneeId)) + (k === 0 ? ' <em class="tag best">Fairest</em>' : '') + '</b><span>' + esc(memberName(x.assigneeId)) + ' ' + totalLine(o.total, o.target, 'this week', true) + '</span></button>';
      }).join('') + '</div></details>' : '') +
      '<div class="stack"><button class="btn ghost" data-action="chore-move" data-id="' + esc(c.id) + '">Move this chore for every week</button><button class="btn ghost" data-action="close-sheet">Close</button></div>';
  } else if (s.kind === 'share') {
    inner = '<h2 id="sheet-title">Share a copy of this setup</h2><p class="warn">' + esc(COPY.shareWarning) + '</p>' +
      '<label class="lbl" for="share-link">Link</label><textarea id="share-link" class="input" rows="3" readonly>' + esc(s.link) + '</textarea>' +
      '<p class="ok" id="share-msg" role="status"></p><div class="stack"><button class="btn primary" data-action="copy-share">Copy link</button><button class="btn ghost" data-action="close-sheet">Close</button></div>';
  } else if (s.kind === 'paste') {
    inner = '<h2 id="sheet-title">Paste a share link</h2><p>This makes your own copy of someone\u2019s setup: home name, first names and chores. It doesn\u2019t sync.</p>' +
      '<label class="lbl" for="paste-in">Share link</label><textarea id="paste-in" class="input" rows="3" placeholder="https://…#share=…"></textarea><p class="err" id="paste-err" role="alert"></p>' +
      '<div class="stack"><button class="btn primary" data-action="use-share">Use this setup</button><button class="btn ghost" data-action="close-sheet">Cancel</button></div>';
  }
  return '<div class="scrim" data-action="close-sheet"></div><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">' + inner + '</div>';
}

// ---------- render ----------
function render() {
  const screens = { splash, intro, welcome, setup1, library, setup3, home, people, history: historyScreen, guide };
  const toast = ui.toast && !ui.sheet ? '<div class="toast' + (ui.toast.fading ? ' fading' : '') + '" role="status"><span>' + esc(ui.toast.text) + '</span>' + (ui.toast.undo ? '<button data-action="undo">Undo</button>' : '') + '</div>' : '';
  const active = document.activeElement && document.activeElement.id;
  $app.innerHTML = screens[ui.screen]() + sheetHtml() + toast;
  saveDraftNow();
  document.title = APP_NAME;
  fitBottomBar();
  syncSheetHistory();
  if (ui.screen === 'intro') introMount();
  if (ui.sheet && !ui.sheet.focused) {
    ui.sheet.focused = true;
    const f = $app.querySelector('.sheet input, .sheet textarea, .sheet button');
    if (f) f.focus();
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
const headSub = (text) => (ui.resumed && ui.resumed === ui.screen ? '<p class="resumed" role="status">Picked up where you left off. <button class="link inline" data-action="start-fresh">Start fresh</button></p>' : '<p>' + text + '</p>');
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
  'people-minus': () => { unfreeze(ui.draft); if (ui.draft.members.length > C.MIN_MEMBERS) { const gone = ui.draft.members.pop(); for (const k in ui.draft.pins) if (ui.draft.pins[k] === gone.id) delete ui.draft.pins[k]; render(); } },
  'share-help': () => {
    ui.sheet = { kind: 'info', title: 'Full and Half', html: '<p>Chores are split by the minutes they take. Full does a full share. Half does half as much as a Full person, not half of all the chores.</p>' +
      '<p class="example"><b>Example:</b> 150 minutes of chores a week, one person on Full and one on Half. Full gets 100 minutes, Half gets 50.</p>' +
      '<p>You can change this anytime in More \u203a Household &amp; people.</p>' };
    render();
  },
  'set-share': (el) => { unfreeze(ui.draft); ui.draft.members[+el.dataset.i].share = +el.dataset.share; render(); },
  'setup-next1': () => {
    const d = ui.draft;
    d.members.forEach((m, i) => { m.name = S.cleanText(m.name, 24) || (i === 0 ? 'Me' : 'Person ' + (i + 1)); });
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
  tab: (el) => { ui.tab = el.dataset.tab; ui.toast = null; render(); window.scrollTo(0, 0); },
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
  'recap-dismiss': () => commit(C.dismissRecap(state)),
  'split-view': (el) => { ui.splitView = el.dataset.view; render(); },
  'start-fresh': () => { S.clearDraft(localStorage); stash = new Map(); ui.draft = newDraft(); ui.lib = null; ui.resumed = null; go('setup1'); },
  'task-sheet': (el) => { ui.sheet = { kind: 'task', taskId: el.dataset.id, group: el.dataset.group ? el.dataset.group.split(' ') : null }; render(); },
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
      document.getElementById('app-link').select();
      msg.textContent = 'Select the link above and copy it.';
    }
  },
  'close-sub': () => { ui.tab = 'more'; go('home'); },
  'live-share': (el) => {
    const m = state.household.members[+el.dataset.i];
    commitWithUndo(C.updateMembers(state, state.household.members.map((x) => (x.id === m.id ? { ...x, share: +el.dataset.share } : x)), 'Share changed'));
  },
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
    ui.sheet = { kind: 'info', title: 'About ' + APP_NAME, html: '<p>' + esc(COPY.welcomeBody) + '</p><p>Everything is free. There are no accounts, no tracking, and no servers: your household lives only on this device. Use first names or nicknames.</p><p>On iPhone, a Home Screen app keeps its data separate from Safari. To move a household, save a backup or share a link and open it in the other one.</p>' };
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
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  if (ui.screen === 'home' && checkRollover()) { e.preventDefault(); return; } // the app was open across midnight
  if (el.dataset.action !== 'toggle-task') lastToggle = { id: null, t: 0 }; // e.g. Undo in between: the next tap is deliberate
  const fn = actions[el.dataset.action];
  if (fn) { e.preventDefault(); fn(el); }
});
const liveAvatar = (input, m) => { const av = input.closest('.person')?.querySelector('.av'); if (av) av.textContent = avatarText(m); };
$app.addEventListener('input', (e) => {
  const el = e.target;
  switch (el.dataset.field) {
    case 'home-name': ui.draft.name = el.value; saveDraftNow(); break;
    case 'member-name': ui.draft.members[+el.dataset.i].name = el.value; saveDraftNow(); liveAvatar(el, ui.draft.members[+el.dataset.i]); break;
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
    const s = next.streak;
    // The recap card already says how the week went; a toast would only cover Monday's list.
    commit(next, { toast: C.recapFor(next) ? null : { text: s.current > 0 ? COPY.freshWeek + ' ' + s.current + '-week streak.' : COPY.freshWeek } });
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
