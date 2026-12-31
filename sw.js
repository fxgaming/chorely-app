// Offline cache for the app shell. CACHE comes from package.json chorelyBuild (npm run set-version).
// Every request this worker makes skips the browser's HTTP cache (cache: 'reload'). With GitHub Pages' max-age=600,
// an HTTP-cached copy of the previous release could otherwise land next to new files and mix two releases.
// BEGIN GENERATED CHORE ICONS (scripts/import-chore-icons.mjs)
const CHORE_ICONS = ["./chore-icons/bins-to-curb.svg","./chore-icons/brush-pets.svg","./chore-icons/change-sheets.svg","./chore-icons/clean-baseboards.svg","./chore-icons/clean-bathroom-sink.svg","./chore-icons/clean-microwave.svg","./chore-icons/clean-mirror.svg","./chore-icons/clean-oven.svg","./chore-icons/clean-sink.svg","./chore-icons/clean-washer.svg","./chore-icons/clean-windows.svg","./chore-icons/clear-fridge.svg","./chore-icons/cook-dinner.svg","./chore-icons/custom-chore.svg","./chore-icons/declutter-closet.svg","./chore-icons/dust-surfaces.svg","./chore-icons/feed-pets.svg","./chore-icons/grocery-shopping.svg","./chore-icons/iron-clothes.svg","./chore-icons/laundry-fold.svg","./chore-icons/make-bed.svg","./chore-icons/meal-prep.svg","./chore-icons/mop-bathroom.svg","./chore-icons/mop-floors.svg","./chore-icons/mow-lawn.svg","./chore-icons/pay-bills.svg","./chore-icons/pull-weeds.svg","./chore-icons/put-away-laundry.svg","./chore-icons/rake-leaves.svg","./chore-icons/replace-air-filter.svg","./chore-icons/restock-bathroom.svg","./chore-icons/scoop-litter.svg","./chore-icons/scrub-shower.svg","./chore-icons/scrub-toilet.svg","./chore-icons/set-table.svg","./chore-icons/sort-mail.svg","./chore-icons/swap-towels.svg","./chore-icons/sweep-porch.svg","./chore-icons/take-out-recycling.svg","./chore-icons/take-out-trash.svg","./chore-icons/tidy-bedroom.svg","./chore-icons/tidy-entryway.svg","./chore-icons/tidy-living-room.svg","./chore-icons/unload-dishwasher.svg","./chore-icons/vacuum-floors.svg","./chore-icons/walk-dog.svg","./chore-icons/wash-bedding.svg","./chore-icons/wash-dishes.svg","./chore-icons/wash-pet-bowls.svg","./chore-icons/water-garden.svg","./chore-icons/water-plants.svg","./chore-icons/weekly-reset.svg","./chore-icons/wipe-counters.svg","./chore-icons/wipe-fridge.svg","./chore-icons/wipe-stovetop.svg","./chore-icons/wipe-switches.svg"];
// END GENERATED CHORE ICONS
// BEGIN GENERATED INTRO ART (scripts/import-intro-art.mjs)
const INTRO_ART = ["./intro/intro-split.svg","./intro/intro-library.svg","./intro/intro-checkoff.svg"];
// END GENERATED INTRO ART
const PREFIX = 'chorely-';
const CACHE = PREFIX + 'v17';
const FILES = ['./', './index.html', './styles.css', './ui.js', './core.js', './store.js', './library.js', './config.js', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png', './icons/maskable-512.png', './chore-icon-ids.js', ...CHORE_ICONS, ...INTRO_ART];
const scope = () => self.registration.scope;
const OWN = () => new Set(FILES.map((f) => new URL(f, scope()).href));

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
// Only remove this app's old caches; other apps on the same origin keep theirs.
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Network first, cache as the offline fallback. Only this app's own files are handled or cached;
// every other request (other paths on the origin, other origins, non-GET) goes straight to the network.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  url.search = '';
  url.hash = '';
  if (!OWN().has(url.href)) return;
  e.respondWith(
    fetch(req.url, { cache: 'reload', credentials: 'same-origin' }).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(url.href, copy)); }
      return res;
    }).catch(() => caches.match(url.href).then((r) => r || (req.mode === 'navigate' ? caches.match(new URL('./index.html', scope()).href) : undefined)).then((r) => r || Response.error()))
  );
});
