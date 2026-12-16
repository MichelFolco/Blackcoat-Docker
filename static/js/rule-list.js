// ---- Rule List side panel ---------------------------------------------
// Lazy dynamic-imports the rules.js module (same mount(root)/unmount()
// contract the router uses for other sections) on first open, then just
// toggles visibility on subsequent opens/closes rather than
// re-mounting/unmounting — the panel's own state (selected rule, draft)
// naturally persists across opens within a session, matching how the
// Genre Browser panel behaves.
const ruleListOverlay = document.getElementById('ruleListOverlay');
const ruleListPanelBody = document.getElementById('ruleListPanelBody');
const openRuleList = document.getElementById('openRuleList');
const closeRuleList = document.getElementById('closeRuleList');

let ruleListModule = null;
let ruleListMounted = false;

async function openRuleListPanel(){
  ruleListOverlay.classList.add('show');
  GM.ui.scrollLock.on('rules');
  if(!ruleListModule){
    try{
      ruleListModule = await import(GM.assetUrl('/assets/views/rules.js'));
    } catch(err){
      ruleListPanelBody.innerHTML = `<div class="genre-panel-empty">Couldn't load Genre Rules. ${escapeHtml(err.message || '')}</div>`;
      return;
    }
  }
  if(!ruleListMounted){
    ruleListModule.mount(ruleListPanelBody);
    ruleListMounted = true;
  }
}

function closeRuleListPanelFn(){
  ruleListOverlay.classList.remove('show');
  GM.ui.scrollLock.off('rules');
}

openRuleList.addEventListener('click', openRuleListPanel);
closeRuleList.addEventListener('click', closeRuleListPanelFn);
ruleListOverlay.addEventListener('click', e=>{ if(e.target === ruleListOverlay) closeRuleListPanelFn(); });
document.addEventListener('keydown', e=>{ if(e.key === 'Escape' && ruleListOverlay.classList.contains('show')) closeRuleListPanelFn(); });
ruleListOverlay.addEventListener('touchmove', e=>{ if(e.target === ruleListOverlay) e.preventDefault(); }, {passive:false});