// Hash-based client-side router.
//
// - The "genres" view is the existing, already-in-DOM genre manager
//   (#view-genres). It is shown/hidden rather than mounted/unmounted, so
//   its state (filters, table, selection) survives switching away to
//   another view and back.
// - Every other view is a small ES module under /assets/views/, loaded
//   with a dynamic import() the first time its route is visited, and
//   given a mount(root)/unmount() contract so it can clean up timers,
//   listeners, or (later) things like a Cytoscape instance when the
//   user navigates away.
// - Routing never touches the server: FastAPI keeps serving one
//   index.html at "/", and the hash is purely client-side state.

const VIEWS = {
  genres: { kind: "static" },
  foryou: { kind: "module", path: "/assets/views/foryou.js" },
  discover: { kind: "module", path: "/assets/views/discover.js" },
  downloads: { kind: "module", path: "/assets/views/downloads.js" },
  // Optional: only exists while the server found AudioMuse-AI (see app/audiomuse). Otherwise it is as if the view were not here.
  audiomuse: { kind: "module", path: "/assets/views/audiomuse.js", requires: "audiomuse" },
  // Help pages of the AudioMuse tools (the "?" button); `tab` keeps their parent tab highlighted.
  "help-text-search": { kind: "module", path: "/assets/views/help-text-search.js", requires: "audiomuse", tab: "audiomuse" },
  "help-instant-playlist": { kind: "module", path: "/assets/views/help-instant-playlist.js", requires: "audiomuse", tab: "audiomuse" },
  "help-fingerprint": { kind: "module", path: "/assets/views/help-fingerprint.js", requires: "audiomuse", tab: "audiomuse" },
  "help-similar-songs": { kind: "module", path: "/assets/views/help-similar-songs.js", requires: "audiomuse", tab: "audiomuse" },
  "help-song-path": { kind: "module", path: "/assets/views/help-song-path.js", requires: "audiomuse", tab: "audiomuse" },
  "help-similar-artists": { kind: "module", path: "/assets/views/help-similar-artists.js", requires: "audiomuse", tab: "audiomuse" },
  "help-song-alchemy": { kind: "module", path: "/assets/views/help-song-alchemy.js", requires: "audiomuse", tab: "audiomuse" },
  playlists: { kind: "module", path: "/assets/views/playlists.js" },
  albums: { kind: "module", path: "/assets/views/albums.js" },
  artists: { kind: "module", path: "/assets/views/artists.js" },
  queue: { kind: "module", path: "/assets/views/queue.js" },
  // Developer reference: every shared component rendered live. Not in the nav — open #styleguide.
  styleguide: { kind: "module", path: "/assets/views/styleguide.js" },
};

// The three main tabs and their sections, in menu order. A main tab leads to the section last visited in it.
const GROUPS = {
  library: { label: "Library", views: [["genres", "Tracks", "note"], ["artists", "Artists", "person"], ["albums", "Albums", "disc"]] },
  explore: { label: "Explore", views: [["foryou", "For you", "sparkle"], ["discover", "Discover", "radar"], ["downloads", "Download", "download"]] },
  playlists: { label: "Playlists", views: [["playlists", "My Playlists", "playlist"], ["audiomuse", "AudioMuse AI", "waves"]] },
};
const SECTIONS_KEY = "gm.navSections";
let lastSection = {};
try { lastSection = JSON.parse(localStorage.getItem(SECTIONS_KEY)) || {}; } catch (_) { /* storage unavailable or unreadable */ }

const groupOf = (view) => Object.keys(GROUPS).find((g) => GROUPS[g].views.some(([v]) => v === view)) || null;
const available = (view) => !VIEWS[view].requires || !!window.GM?.capabilities?.has(VIEWS[view].requires);
const sectionsOf = (group) => GROUPS[group].views.filter(([v]) => available(v));
function targetOf(group) {
  const sections = sectionsOf(group);
  return (sections.find(([v]) => v === lastSection[group]) || sections[0])[0];
}

const genresSection = document.getElementById("view-genres");
const viewRoot = document.getElementById("view-root");
const navTray = document.getElementById("navTray");
const navBackdrop = document.getElementById("navBackdrop");
const navTrayToggle = document.getElementById("navTrayToggle");

let currentViewName = null;
let currentModule = null;
// Navigation intentionally keeps only one previous view. Navigating to it swaps
// the two names, so Alt+S toggles between the two most recently opened views.
// Kept in sessionStorage so a page reload doesn't leave the shortcut with nothing to go back to
// (it used to do nothing until a second view had been opened in the current page load).
const LAST_VIEW_KEY = "gm.lastView";
let lastViewName = null;
try {
  const stored = sessionStorage.getItem(LAST_VIEW_KEY);
  if (stored && Object.prototype.hasOwnProperty.call(VIEWS, stored)) lastViewName = stored;
} catch (_) { /* storage unavailable: start with no previous view */ }
let suppressNextHistoryRecord = false;

function validViewName(name) {
  if (!Object.prototype.hasOwnProperty.call(VIEWS, name)) return "genres";
  const need = VIEWS[name].requires;
  return need && !window.GM?.capabilities?.has(need) ? "genres" : name;
}

function currentHashView() {
  return validViewName((location.hash || "").replace(/^#/, ""));
}

function markActive(el, on) {
  el.classList.toggle("active", on);
  if (on) el.setAttribute("aria-current", "page"); else el.removeAttribute("aria-current");
}

function updateNavActive(view) {
  const name = VIEWS[view]?.tab || view;
  const group = groupOf(name);
  if (group && lastSection[group] !== name) {
    lastSection[group] = name;
    try { localStorage.setItem(SECTIONS_KEY, JSON.stringify(lastSection)); } catch (_) {}
  }
  document.querySelectorAll(".nav-item, .desktop-tab[data-view]").forEach((el) => markActive(el, el.dataset.view === name));

  // Desktop: the current main tab unfolds its sections. With only one section there is nothing to unfold.
  document.querySelectorAll(".desktop-group").forEach((box) => {
    const g = box.dataset.group;
    const current = g === group;
    const unfold = current && sectionsOf(g).length > 1;
    const main = box.querySelector(".desktop-main");
    box.classList.toggle("is-open", unfold);
    main.classList.toggle("is-current", unfold);
    markActive(main, current && !unfold);
    main.setAttribute("href", "#" + targetOf(g));
  });

  // Phone: the current main tab is named after the section on screen (there is no page header to say it).
  document.querySelectorAll(".bottom-tab").forEach((el) => {
    const g = el.dataset.group;
    const current = g === group;
    markActive(el, current);
    el.setAttribute("href", "#" + targetOf(g));
    const section = current && GROUPS[g].views.find(([v]) => v === name);
    el.querySelector(".bottom-tab-label").textContent = section ? section[1] : GROUPS[g].label;
  });
}

async function showView(rawName, { recordHistory = true } = {}) {
  // A view that needs an optional integration waits for the capabilities answer, so a reload on its tab does not bounce away.
  if (VIEWS[rawName]?.requires) await window.GM.capabilities.ready;
  const name = validViewName(rawName);
  // Tabs and the Queue page are mutually exclusive with overlay details and the phone Queue drawer.
  // Do this before the same-view early return too: tapping the active tab dismisses overlays.
  if (window.GM?.detail) window.GM.detail.closeAll();
  if (window.GM?.queueTray?.isOpen?.()) window.GM.queueTray.close();
  closeSectionMenus();
  if (name === currentViewName) {
    updateNavActive(name);
    return;
  }

  // A multi-selection belongs to its tab: the Library's is cleared on leaving (Albums and Artists clear theirs in unmount).
  if (currentViewName === "genres" && typeof window.clearLibrarySelection === "function") window.clearLibrarySelection();

  if (recordHistory && currentViewName !== null) {
    lastViewName = currentViewName;
    try { sessionStorage.setItem(LAST_VIEW_KEY, lastViewName); } catch (_) {}
  }

  if (currentModule && typeof currentModule.unmount === "function") {
    try {
      currentModule.unmount();
    } catch (err) {
      console.error("View unmount failed for '" + currentViewName + "':", err);
    }
  }
  currentModule = null;
  viewRoot.innerHTML = "";

  const view = VIEWS[name];
  if (view.kind === "static") {
    genresSection.classList.remove("hidden");
    viewRoot.classList.add("hidden");
  } else {
    genresSection.classList.add("hidden");
    viewRoot.classList.remove("hidden");
    try {
      const mod = await import(window.GM.assetUrl(view.path));
      currentModule = mod;
      if (typeof mod.mount === "function") {
        mod.mount(viewRoot);
      }
    } catch (err) {
      console.error('Failed to load view "' + name + '":', err);
      viewRoot.innerHTML = window.GM.ui.emptyState("&#9888;", "Couldn't load this section. Check the console for details.");
    }
  }

  currentViewName = name;
  document.body.dataset.view = name; // lets CSS scope rules to one section (e.g. the Genre Manager's pending-changes bar)
  updateNavActive(name);
  closeTray();
}

function openTray() {
  navTray.classList.add("show");
  navBackdrop.classList.add("show");
  navTrayToggle.setAttribute("aria-expanded", "true");
}

function closeTray() {
  navTray.classList.remove("show");
  navBackdrop.classList.remove("show");
  navTrayToggle.setAttribute("aria-expanded", "false");
}

window.addEventListener("hashchange", () => {
  const recordHistory = !suppressNextHistoryRecord;
  suppressNextHistoryRecord = false;
  showView(currentHashView(), { recordHistory });
});

window.GM = window.GM || {};
window.GM.router = {
  getCurrentView: () => currentViewName,
  getLastView: () => lastViewName,
  navigateLastView: () => {
    if (!lastViewName || lastViewName === currentViewName) return false;
    location.hash = "#" + lastViewName;
    return true;
  },
  navigateTo: (name, { recordHistory = true } = {}) => {
    const target = validViewName(name);
    if (target === currentViewName) return false;
    // This is used by Now Playing to return to the exact view from which it
    // was opened. That return must not overwrite the two-view navigation buffer.
    location.hash = "#" + target;
    if (!recordHistory) {
      // showView normally records history on a hash change. Mark the target
      // so the hashchange handler can suppress that one history update.
      suppressNextHistoryRecord = true;
    }
    return true;
  },
};

// Phone: a main tab opens a menu of its sections above the bar. A group with one section goes straight to it,
// and tapping it again toggles the player drawer.
const sectionMenus = new Map();

function closeSectionMenus(except) {
  sectionMenus.forEach((menu) => { if (menu !== except) menu.close(); });
}

function sectionMenu(tab) {
  const group = tab.dataset.group;
  if (!sectionMenus.has(group)) {
    const menu = window.GM.ui.popover({ anchor: tab, toggle: false, align: "center" });
    menu.el.classList.add("nav-menu");
    menu.el.setAttribute("aria-label", GROUPS[group].label + " sections");
    menu.el.addEventListener("click", (e) => {
      const link = e.target.closest("a[data-view]");
      if (!link) return;
      menu.close();
      // Same section: no hashchange follows, but it still dismisses details screens and the drawer.
      if (link.dataset.view === currentViewName) { e.preventDefault(); showView(currentViewName); }
    });
    sectionMenus.set(group, menu);
  }
  return sectionMenus.get(group);
}

const bottomTabBar = document.getElementById("bottomTabBar");
if (bottomTabBar) bottomTabBar.addEventListener("click", (e) => {
  const tab = e.target.closest(".bottom-tab");
  if (!tab) return;
  e.preventDefault();
  const sections = sectionsOf(tab.dataset.group);
  if (sections.length === 1) {
    closeSectionMenus();
    if (sections[0][0] === currentViewName && window.GM?.queueTray) window.GM.queueTray.toggle();
    else location.hash = "#" + sections[0][0];
    return;
  }
  const menu = sectionMenu(tab);
  closeSectionMenus(menu);
  if (menu.isOpen()) { menu.close(); return; }
  menu.el.innerHTML = sections.map(([view, label, icon]) => {
    const on = view === currentViewName;
    return `<a class="view-menu-opt${on ? " is-active" : ""}" href="#${view}" data-view="${view}"${on ? ' aria-current="page"' : ""}>${window.GM.ui.icon(icon, 18)}<span>${label}</span></a>`;
  }).join("");
  menu.open();
});

navTrayToggle.addEventListener("click", () => {
  if (navTray.classList.contains("show")) {
    closeTray();
  } else {
    openTray();
  }
});
navBackdrop.addEventListener("click", closeTray);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeTray();
});

// An optional section (AudioMuse AI) appears once the server has answered.
window.GM.capabilities?.ready.then(() => { if (currentViewName) updateNavActive(currentViewName); });

// Boot into whatever the URL says, defaulting to the genre manager.
showView(currentHashView(), { recordHistory: false });
