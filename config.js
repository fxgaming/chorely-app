// One place for the app's name and copy. Change APP_NAME here, then run
//   npm run sync-name
// to rewrite the static spots (index.html <title>, apple-mobile-web-app-title, manifest).
export const APP_NAME = 'Chorely';
export const SHORT_NAME = APP_NAME;
export const TAGLINE = 'Chores, shared fairly.';
export const PITCH = 'Split the week\u2019s chores fairly in plain minutes, with no sign-up and no scoreboard.';
export const STORAGE_KEY = 'chorely:v1';
export const SHARE_PARAM = 'share';

export const COPY = {
  splashStatus: 'Setting up your home\u2026',
  intro: [
    { title: 'Split chores fairly, by the minute', body: 'Chores are shared by how long they take and each person\u2019s share.' },
    { title: 'Tap to add your chores', body: 'Pick from the library or starter packs, or add your own.' },
    { title: 'Check off as you go', body: 'See Today and Week, swap chores, and undo a tap anytime.' },
  ],
  welcomeTitle: 'Welcome to ' + APP_NAME,
  welcomeBody: 'No account needed. Your household is saved on this device.',
  welcomeCta: 'Set up my household',
  welcomeShare: 'Have a share link? Paste it to copy a setup.',
  balanced: 'Everyone\u2019s load is balanced',
  // Not balanced: one neutral line naming each person's distance from target.
  offTarget: (name, diff) => name + ': ' + Math.abs(diff) + ' min ' + (diff < 0 ? 'under' : 'over') + ' target',
  freshWeek: 'Fresh week!',
  guideTitle: 'How to share or get a chore list',
  guideGetLink: 'Got a chore list from someone? How to get it',
  shareWarning: 'Anyone with this link can see your household name, first names, and chores. It copies the setup once. It does not sync.',
};
