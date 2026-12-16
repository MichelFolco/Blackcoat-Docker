// ---------------- State ----------------
function escapeHtml(s){ return GM.escapeHtml(s); }

function ciIncludes(arr, val){
  return arr.some(g => g.toLowerCase() === val.toLowerCase());
}
function ciFind(arr, val){
  return arr.find(g => g.toLowerCase() === val.toLowerCase());
}

let tracks = []; // current page's tracks, as returned by the server
let totalMatching = 0;
let trackCache = new Map(); // id -> track data, populated from every fetch so staging works across pages

let selected = new Set();
let isolateSelected = false; // when true, the table shows only selected tracks (see table.js)

// Visual/session state — restored from localStorage on boot (see view-state.js).
// Falls back to literals if the store isn't available (first run, private mode,
// load-order surprise) so behaviour is identical to before this change.
const _vsGenres = (window.GM && window.GM.viewState) ? window.GM.viewState.get('genres') : {};
let sortKey = GM.libCriteria.SORT_KEYS.includes(_vsGenres.sortKey) ? _vsGenres.sortKey : "added";
let sortDir = _vsGenres.sortDir ?? -1;
let randomSeed = _vsGenres.randomSeed ?? "";
let groupAlbums = !!_vsGenres.groupAlbums;   // "Group by album": albums stay together (disc, track #) whatever the sort
// search = free text (substring over track/artist/album). pills = [{field, op, values, negate}] (criteria conditions),
// all must match (AND). Pills saved by older versions ({type, value}) are converted here (library-criteria.js).
let filters = {
  search: _vsGenres.search ?? "",
  pills:  GM.libCriteria.canonicalize(_vsGenres.pills),
};
let PAGE_SIZE = _vsGenres.pageSize ?? 100;
let currentPage = 1; // never restored — always starts at page 1 on boot
// trackId -> { add: Set<string>, remove: Set<string> }  — staged, not yet written to files
let pending = new Map();

function getPending(tid){
  if(!pending.has(tid)) pending.set(tid, { add: new Set(), remove: new Set(), tags: new Map() });
  return pending.get(tid);
}

// ---------------- Elements ----------------
const tbody = document.getElementById('tableBody');
const searchInput = document.getElementById('searchInput');
const clearSearch = document.getElementById('clearSearch');
const searchBox = document.getElementById('searchBox');
const suggestPopup = document.getElementById('suggestPopup');
const pillRibbon = document.getElementById('pillRibbon');
const pillRibbonScroll = document.getElementById('pillRibbonScroll');
const pillClearAll = document.getElementById('pillClearAll');
const resultCount = document.getElementById('resultCount');
const selectAllMobile = document.getElementById('selectAllMobile');
const bulkInfoText = document.getElementById('bulkInfoText');
const clearSelectionInline = document.getElementById('clearSelectionInline');
const bulkBar = document.getElementById('bulkBar');
const viewMenuBtn = document.getElementById('viewMenuBtn');
const viewMenu = document.getElementById('viewMenu');
const viewBtnLabel = document.getElementById('viewBtnLabel');
const viewBtnDir = document.getElementById('viewBtnDir');
const toggleGenreTagsBtn = document.getElementById('toggleGenreTags');
const groupAlbumsBtn = document.getElementById('groupAlbumsBtn');
const stickyTools = document.getElementById('mobileStickyTools');
const paginationBar = document.getElementById('paginationBar');
const pageRangeEl = document.getElementById('pageRange');
const pageIndicatorEl = document.getElementById('pageIndicator');
const btnFirst = document.getElementById('btnFirst');
const btnPrev = document.getElementById('btnPrev');
const btnNext = document.getElementById('btnNext');
const btnLast = document.getElementById('btnLast');
const meterStrip = document.getElementById('meterStrip');
const commitBanner = document.getElementById('commitBanner');
const commitMsg = document.getElementById('commitMsg');
const commitBtn = document.getElementById('commitBtn');
const discardBtn = document.getElementById('discardBtn');
const reloadLibraryBtn = document.getElementById('reloadLibraryBtn');
const genreEditPanel = document.getElementById('genreEditPanel'); // form inside the dedicated tag editor drawer
const addGenreBox = document.getElementById('addGenreBox');
const addGenreInput = document.getElementById('addGenreInput');
const addGenreBtn = document.getElementById('addGenreBtn');
const addGenrePopup = document.getElementById('addGenrePopup');
const removeGenreBox = document.getElementById('removeGenreBox');
const removeGenreInput = document.getElementById('removeGenreInput');
const removeGenreBtn = document.getElementById('removeGenreBtn');
const removeGenrePopup = document.getElementById('removeGenrePopup');
const saveEditAsRule = document.getElementById('saveEditAsRule');
const stageTagEditsBtn = document.getElementById('stageTagEditsBtn');
const tagEditFields = document.getElementById('tagEditFields');

// Genre edit panel session state: genres staged as pills in the Add / Remove
// fields for the current selection. Each pill is already applied into
// `pending` the moment it's added — these sets only drive what's shown.
let addGenrePillsSet = new Set();
let removeGenrePillsSet = new Set();
let libraryGenreNames = []; // every genre in the library, for the Add popup

// meter strip decoration
for(let i=0;i<40;i++){
  const s = document.createElement('span');
  if(Math.random() > 0.75) s.classList.add('hot');
  meterStrip.appendChild(s);
}

let currentPageIds = []; // ids actually rendered on this page, used by select-all
let renderToken = 0; // guards against out-of-order responses when requests overlap

// Persist the Genre Manager's visual/session state to localStorage. Called
// from the places that mutate it (filter-bar.js on filter change, init.js on
// sort change, table.js on page-size change, init.js on the genre-tags
// toggle). Page number is deliberately not included — it always restarts
// at 1 on reload.
function persistGenresState(){
  if(!window.GM || !window.GM.viewState) return;
  window.GM.viewState.set('genres', {
    search:  filters.search,
    pills:   filters.pills,
    sortKey, sortDir, randomSeed, groupAlbums, PAGE_SIZE,
  });
}
