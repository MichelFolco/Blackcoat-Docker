// Artist (stack layout) details: the button group stays inside the picture frame. Needs jsdom (tools/npm install).
import fs from 'node:fs'; import {createRequire} from 'node:module';
import path from 'node:path'; import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
let JSDOM; try{ JSDOM=createRequire(import.meta.url)('jsdom').JSDOM; }catch(_){ console.log('SKIPPED  detail frame smoke test (jsdom is not installed)'); process.exit(0); }
const dir=path.resolve(here,'..','static')+'/';
const html=fs.readFileSync(dir+'index.html','utf8').replace(/<script[\s\S]*?<\/script>/g,'');
const dom=new JSDOM(html,{pretendToBeVisual:true,runScripts:'outside-only',url:'http://localhost/'});
dom.window.localStorage.setItem('gm.viewState.v1', JSON.stringify({detail:{sectionOrder:{album:['More','Tracks']}}}));
const w=dom.window; w.matchMedia=q=>({matches:/max-width/.test(q),addEventListener(){},removeEventListener(){}});
w.ResizeObserver=class{observe(){}disconnect(){}}; w.Image=class{set src(v){ const dims={'/wide.jpg':[200,100],'/sq.jpg':[100,98],'/tall.jpg':[100,200]}[v]; if(dims){ this.naturalWidth=dims[0]; this.naturalHeight=dims[1]; setTimeout(()=>this.onload&&this.onload(),0); } else setTimeout(()=>this.onerror&&this.onerror(),0); }};
for(const f of ['js/shared/core.js','js/shared/ui.js','js/shared/controls.js','js/view-state.js','js/shared/detail.js']) w.eval(fs.readFileSync(dir+f,'utf8'));
const GM=w.GM; GM.entityLink={genrePill:g=>g};
GM.detail.register('artist',{label:'Artist',load:async()=>({}),model:()=>({art:{src:'/x.jpg'},layout:'stack',title:'A',chips:[],locationLine:'From X',
 playTray:{onPlay(){},left:[{title:'l',icon:'L',onClick(){}}],right:[{title:'r',icon:'R',onClick(){}}]},sections:[]})});
await GM.detail.open('artist',{artist:'A'}); await new Promise(r=>setTimeout(r,30));
const d=w.document;
let failed=0, n=0; const check=(name,ok)=>{ n++; if(!ok){ failed++; console.log('FAIL  '+name); } };
check('artist (stack) screen: the button group sits inside the picture frame', !!d.querySelector('.detail-art > .detail-actions') && !d.querySelector('.detail-stack > .detail-actions'));
// The play tray is always open: its side buttons are there from the start and one press on play plays.
let played=0;
GM.detail.register('album',{label:'Album',load:async()=>({}),model:()=>({art:{src:'/x.jpg'},title:'T',chips:['Rock'],chipsSection:true,
 playTray:{onPlay(){played++},left:[{title:'l',icon:'L',onClick(){}}],right:[{title:'r',icon:'R',onClick(){}}]},
 sections:[{title:'Tracks',render(el){el.textContent='t'}}]})});
await GM.detail.open('album',{album:'T'}); await new Promise(r=>setTimeout(r,30));
const tray=d.querySelector('.detail-tray');
check('album tray is open from the start', !!tray && tray.classList.contains('is-open'));
d.querySelector('.detail-tray-play').click();
check('one press on play plays at once', played===1);
check('no reorder grips on the sections', !d.querySelector('.detail-section-grip') && !d.querySelector('.detail-sections'));
const secs=[...d.querySelectorAll('.detail-section')].map(x=>x.classList.contains('detail-genres-section')?'genres':'other');
check('the genres section comes before the other sections ('+secs+')', secs[0]==='genres');
// Artist picture: a random one among the square folder pictures (the wide and tall ones are never chosen).
GM.detail.register('artist2',{label:'Artist',load:async()=>({}),model:()=>({art:{src:'/wide.jpg',candidates:['/wide.jpg','/tall.jpg','/sq.jpg']},layout:'stack',title:'A',chips:[],sections:[]})});
await GM.detail.open('artist2',{artist:'A'}); await new Promise(r=>setTimeout(r,60));
check('the artist picture is the square one', d.querySelector('.detail-art-img').getAttribute('src')==='/sq.jpg');
console.log(failed?failed+' of '+n+' detail checks FAILED.':'All '+n+' detail checks passed.');
process.exit(failed?1:0);
