// Queue tab (#queue). Desktop: the phone drawer's panels in Mode 3, rendered by js/queue-panel.js (GM.queuePage.mountDesk):
// stats, album art and genres in the left column, Up next in the right one. The player is the standard floating bar.
// No page header: the tab bar already says where you are.
// Phone: there is no Queue page. The queue is the drawer above the mini player (GM.queueTray); landing here (a reload on
// #queue, an old link) goes back to the last view and opens the player drawer over it.
const { ui } = window.GM;
const phoneMQ = window.matchMedia('(max-width: 700px)');
let pageMounted = false;

function leaveForPhone() {
  setTimeout(() => {
    if (!window.GM.router.navigateLastView()) window.GM.router.navigateTo('albums');
    window.GM.queueTray.open();
  }, 0);
}

// The window narrowed to phone width while the Queue tab was open: the phone drawer takes over, the page goes away.
function onPhoneChange(e) {
  if (e.matches && pageMounted) leaveForPhone();
}

export function mount(root) {
  if (phoneMQ.matches) { leaveForPhone(); return; }
  const page = ui.page(root, {});
  const grid = document.createElement('div');
  grid.className = 'queue-desk';
  const left = document.createElement('div');
  left.className = 'queue-desk-left';
  const right = document.createElement('div');
  right.className = 'queue-desk-right';
  grid.append(left, right);
  page.body.append(grid);
  window.GM.queuePage.mountDesk(left, right);
  pageMounted = true;
  phoneMQ.addEventListener('change', onPhoneChange);
}

export function unmount() {
  if (!pageMounted) return;
  pageMounted = false;
  phoneMQ.removeEventListener('change', onPhoneChange);
  window.GM.queuePage.unmount();
}
