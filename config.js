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
    { title: 'Split chores fairly, by the minute' },
    { title: 'Tap to add your chores' },
  ],
  welcomeTitle: 'Welcome to ' + APP_NAME,
  welcomeBody: 'No account needed. Saved on this device.',
  welcomeCta: 'Set up my household',
  welcomeMore: 'Have a link or backup?',
  equalNote: 'Shares are now equal',
  // One status line: even, or name who has more.
  evenWeek: 'Even this week',
  evenSplit: (each) => 'Even split \u00b7 about ' + each + ' min each a week',
  hasMore: (name, diff, other) => name + ' has ' + diff + ' min more' + (other ? ' than ' + other : ''),
  freshWeek: 'Fresh week!',
  guideTitle: 'How to share or get a chore list',
  guideGetLink: 'How to get a chore list',
  noSync: 'One-time copy. Doesn\u2019t sync.',
  shareWarning: 'Anyone with this link can see your household name, first names, and chores. It copies the setup once. It does not sync.',
};
