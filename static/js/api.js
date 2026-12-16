// ---------------- API ----------------
// Thin aliases over the shared client (js/shared/core.js) so existing call sites keep working.
const API_BASE = '';

async function loadAppVersion(){
  const versionEl = document.getElementById('appVersion');
  try{
    const data = await apiGet('/api/version');
    versionEl.textContent = `Version ${data.version}`;
    if(data.running && data.version && data.running !== data.version){
      // New files on disk but the server process still runs the old Python: new buttons would answer "Not Found".
      GM.ui.toast(`The server is still running version ${data.running}. Restart it to load ${data.version}.`, {kind: 'error', ms: 15000});
    }
  } catch(err){
    versionEl.textContent = 'Version unavailable';
    console.warn('Could not load application version:', err);
  }
}

function apiGet(path){ return GM.api.get(API_BASE + path); }
function apiPost(path, body){ return GM.api.post(API_BASE + path, body); }
