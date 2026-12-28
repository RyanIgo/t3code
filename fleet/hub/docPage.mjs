// The page a living doc is served as at /a/<id>: its tabs, a Live line fed by the doc's
// event stream, and its versions (read one as it was, with what it changed marked, and restore it).
// The hub writes it, so every surface that frames hub pages (side panel, Review, phone) shows it.

import { wordDiff } from "./livingDocs.mjs";

const STYLE = `
:root{color-scheme:light dark}
body{margin:0;font:14px/1.5 system-ui,-apple-system,sans-serif;color:var(--foreground,#1f2328);background:var(--background,#fff)}
.wrap{max-width:760px}
.head{position:sticky;top:0;z-index:2;background:var(--background,#fff);border-bottom:1px solid var(--border,#d8dde3)}
.bar{display:flex;align-items:center;gap:8px;padding:8px 12px;flex-wrap:wrap}
.bar h1{font-size:14px;margin:0;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.live{font-size:12px;display:inline-flex;align-items:center;gap:5px;color:var(--muted-foreground,#59636e)}
.live i{width:7px;height:7px;border-radius:50%;background:var(--muted-foreground,#8c959f);display:inline-block}
.live.on{color:var(--success-foreground,#1a7f37)}.live.on i{background:var(--success,#1a7f37)}
button{font:inherit;font-size:12px;cursor:pointer;border:1px solid var(--border,#d0d7de);background:var(--background,#fff);color:var(--foreground,#1f2328);border-radius:6px;padding:3px 9px}
button:hover{background:var(--accent,rgba(127,127,127,.12))}
button.primary{background:var(--primary,#2f5bd3);color:var(--primary-foreground,#fff);border-color:var(--primary,#2f5bd3)}
button[aria-pressed=true]{background:var(--accent,rgba(127,127,127,.14))}
.tabs{display:flex;gap:2px;padding:0 8px;overflow-x:auto}
body.embed .tabs.cur{display:none}
.tabs button{border:0;border-bottom:2px solid transparent;border-radius:0;background:none;padding:7px 10px;font-size:13px;color:var(--muted-foreground,#59636e);white-space:nowrap}
.tabs button.on{color:var(--foreground,#1f2328);border-bottom-color:var(--primary,#2f5bd3);font-weight:600}
.tabs button.dot::after{content:"";display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--success,#1a7f37);margin-left:6px;vertical-align:middle}
.toast{display:flex;gap:8px;align-items:center;margin:8px 12px 0;padding:6px 10px;border-radius:7px;font-size:12.5px;background:color-mix(in srgb,var(--success,#1a7f37) 10%,transparent);border:1px solid color-mix(in srgb,var(--success,#1a7f37) 35%,transparent)}
.toast .grow{flex:1}
.toast a{color:var(--primary,#2f5bd3);cursor:pointer;text-decoration:underline}
.toast .x{border:0;background:none;padding:0 4px;font-size:14px;line-height:1}
.content{padding:10px 14px 40px;overflow-wrap:anywhere}
.content img{max-width:100%}
.content table{border-collapse:collapse}.content td,.content th{border:1px solid var(--border,#d8dde3);padding:4px 6px}
.content>*{transition:background-color 1.2s ease}
.content>.changed{background:color-mix(in srgb,var(--success,#1a7f37) 13%,transparent);border-radius:4px}
.empty{color:var(--muted-foreground,#59636e);font-style:italic}
.banner{padding:8px 12px;font-size:13px;background:color-mix(in srgb,#d4a000 14%,transparent);border-bottom:1px solid color-mix(in srgb,#d4a000 45%,transparent)}
.banner .btns{display:flex;gap:6px;margin-top:6px;flex-wrap:wrap}
.hist{display:grid;grid-template-columns:1fr}
.list{max-height:30vh;overflow:auto;border-bottom:1px solid var(--border,#d8dde3)}
@media (min-width:620px){.hist{grid-template-columns:220px 1fr}.list{max-height:none;height:calc(100vh - 90px);position:sticky;top:90px;border-bottom:0;border-right:1px solid var(--border,#d8dde3)}}
.list button{display:block;width:100%;text-align:left;border:0;border-bottom:1px solid var(--border,#d8dde3);border-radius:0;padding:7px 12px;font-size:13px;background:none}
.list button small{display:block;color:var(--muted-foreground,#59636e);font-size:11.5px}
.list button.sel{background:color-mix(in srgb,var(--primary,#2f5bd3) 12%,transparent);box-shadow:inset 3px 0 0 var(--primary,#2f5bd3)}
del{color:var(--destructive,#cf222e);margin-right:.25em}
ins{text-decoration:none;color:var(--success-foreground,#1a7f37);background:color-mix(in srgb,var(--success,#1a7f37) 14%,transparent)}
.gone{opacity:.75;text-decoration:line-through;color:var(--destructive,#cf222e)}
.added{background:color-mix(in srgb,var(--success,#1a7f37) 13%,transparent);border-radius:4px}
.err{color:var(--destructive,#cf222e);font-size:12.5px;margin-left:8px}
`;

// The page's own script; `wordDiff` arrives beside it. Builds everything from __DOC__ and keeps it
// current from the doc's event stream (a 15-second check while the stream is down).
const SHELL = `(function(){
var D=window.__DOC__,base=new URL(location.href).origin+"/fleet/artifacts/"+D.id;
var q=new URL(location.href).searchParams,doc=D.doc,active=tabOf(doc.tabs,q.get("tab")).key,unseen={},view=null,toast=null,live=false,error="";
var app=document.getElementById("doc");
function esc(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
function when(at){var d=new Date(at),now=new Date();var t=d.toLocaleTimeString([],{hour:"numeric",minute:"2-digit"});return d.toDateString()===now.toDateString()?t:d.toLocaleDateString([],{day:"numeric",month:"short"})+" "+t;}
function who(v){return v.author||v.by||"someone";}
function tabTitle(tabs,key){for(var i=0;i<tabs.length;i++)if(tabs[i].key===key)return tabs[i].title;return key;}
function tabOf(tabs,key){for(var i=0;i<tabs.length;i++)if(tabs[i].key===key)return tabs[i];return tabs[0]||{key:key,title:key,html:""};}
function what(v){if(v.change==="restored")return "Restored version "+v.restoredFrom;if(v.change==="tab")return tabTitle(doc.tabs,v.tab);if(v.change==="published")return "First version";return "Whole doc";}
function blocks(html){var t=document.createElement("template");t.innerHTML=html||"";var out=[];var kids=t.content.childNodes;for(var i=0;i<kids.length;i++){var n=kids[i];if(n.nodeType===3&&!n.textContent.trim())continue;if(n.nodeType===8)continue;out.push(n.nodeType===1?n.outerHTML:"<p>"+esc(n.textContent)+"</p>");}return out;}
function align(a,b){var n=a.length,m=b.length,T=[];for(var i=0;i<=n;i++){T.push(new Array(m+1).fill(0));}for(i=n-1;i>=0;i--)for(var j=m-1;j>=0;j--)T[i][j]=a[i]===b[j]?T[i+1][j+1]+1:Math.max(T[i+1][j],T[i][j+1]);var out=[];i=0;j=0;while(i<n&&j<m){if(a[i]===b[j]){out.push({op:"same",html:b[j]});i++;j++;}else if(T[i+1][j]>=T[i][j+1])out.push({op:"del",html:a[i++]});else out.push({op:"ins",html:b[j++]});}while(i<n)out.push({op:"del",html:a[i++]});while(j<m)out.push({op:"ins",html:b[j++]});return out;}
function textOf(html){var t=document.createElement("template");t.innerHTML=html;return t.content.textContent||"";}
function tagOf(html){var m=/^<([a-z0-9]+)/i.exec(html);return m&&/^(p|h[1-6]|li|div|blockquote|td)$/i.test(m[1])?m[1].toLowerCase():"div";}
/* One tab as it was in a version, with what that version changed from the one before marked. */
function marked(before,after){var parts=align(blocks(before),blocks(after)),out="";for(var k=0;k<parts.length;k++){var p=parts[k];if(p.op==="same"){out+=p.html;continue;}if(p.op==="del"&&parts[k+1]&&parts[k+1].op==="ins"){var tag=tagOf(parts[k+1].html),ops=wordDiff(textOf(p.html),textOf(parts[k+1].html)),s="";for(var w=0;w<ops.length;w++)s+=ops[w].op==="same"?esc(ops[w].text):"<"+ops[w].op+">"+esc(ops[w].text)+"</"+ops[w].op+">";out+="<"+tag+">"+s+"</"+tag+">";k++;continue;}out+=p.op==="ins"?'<div class="added">'+p.html+"</div>":'<div class="gone">'+p.html+"</div>";}return out||'<p class="empty">Empty</p>';}
function head(){var v=view;var h='<div class="head"><div class="bar"><h1>'+esc(doc.title)+'</h1><span class="live'+(live?" on":"")+'"><i></i>'+(live?"Live":"Reconnecting…")+'</span><button id="ver" aria-pressed="'+(v?"true":"false")+'" title="Versions">v'+doc.version+" ▾</button></div>";
if(v&&v.snap){h+='<div class="banner">'+(v.snap.version===doc.version?"This is the current version ("+v.snap.version+"), "+esc(who(v.snap))+", "+when(v.snap.at)+".":"You're reading version "+v.snap.version+" ("+esc(who(v.snap))+", "+when(v.snap.at)+").")+'<span class="btns">'+(v.snap.version===doc.version?"":'<button class="primary" id="restore">Restore this version</button>')+'<button id="back">Back to current</button><span class="err">'+esc(error)+"</span></span></div>";}
var tabs=v&&v.snap?v.snap.tabs:doc.tabs;h+='<div class="tabs'+(v?"":" cur")+'" role="tablist">';for(var i=0;i<tabs.length;i++){var t=tabs[i];var dot=v?(v.prev&&tabOf(v.prev.tabs,t.key).html!==t.html):unseen[t.key];h+='<button role="tab" data-tab="'+esc(t.key)+'" class="'+(t.key===active?"on":"")+(dot?" dot":"")+'">'+esc(t.title)+"</button>";}h+="</div>";
if(!v&&toast)h+='<div class="toast"><span class="grow">'+esc(toast.text)+'</span><a id="what">What changed</a><button class="x" id="close" title="Dismiss">×</button></div>';return h+"</div>";}
function render(flash){var y=window.scrollY;var h=head();
if(view){var list='<div class="list">';for(var i=doc.versions.length-1;i>=0;i--){var s=doc.versions[i];list+='<button data-v="'+s.version+'" class="'+(view.snap&&view.snap.version===s.version?"sel":"")+'">v'+s.version+" · "+esc(what(s))+"<small>"+esc(who(s))+" · "+when(s.at)+"</small></button>";}list+="</div>";
var body=view.snap?marked(view.prev?tabOf(view.prev.tabs,active).html:"",tabOf(view.snap.tabs,active).html):'<p class="empty">Pick a version to read it as it was.</p>';h+='<div class="hist">'+list+'<div class="content">'+body+"</div></div>";}
else{var tab=tabOf(doc.tabs,active);h+='<div class="content" id="content">'+(tab.html.trim()?tab.html:'<p class="empty">Nothing here yet.</p>')+"</div>";}
app.innerHTML='<div class="wrap">'+h+"</div>";
if(flash&&!view){var c=document.getElementById("content");var kids=c.children;for(var k=0;k<kids.length;k++)if(flash.indexOf(kids[k].outerHTML)===-1)kids[k].classList.add("changed");setTimeout(function(){var on=c.querySelectorAll(".changed");for(var q=0;q<on.length;q++)on[q].classList.remove("changed");},4000);}
window.scrollTo(0,y);}
function snapshot(n){return fetch(base+"/versions/"+n).then(function(r){if(!r.ok)throw new Error("hub "+r.status);return r.json();});}
function openVersion(n){error="";view=view||{};return Promise.all([snapshot(n),n>1?snapshot(n-1).catch(function(){return null;}):Promise.resolve(null)]).then(function(r){view={snap:r[0],prev:r[1]};render();}).catch(function(e){error="Couldn't load version "+n+" ("+e.message+")";render();});}
app.addEventListener("click",function(e){var t=e.target.closest("button,a");if(!t)return;
if(t.dataset.tab){active=t.dataset.tab;delete unseen[active];render();return;}
if(t.dataset.v){openVersion(Number(t.dataset.v));return;}
if(t.id==="ver"){if(view){view=null;render();}else openVersion(doc.version);return;}
if(t.id==="back"){view=null;error="";render();return;}
if(t.id==="close"){toast=null;render();return;}
if(t.id==="what"&&toast){var v=toast.version;toast=null;openVersion(v);return;}
if(t.id==="restore"&&view&&view.snap){t.disabled=true;var n=view.snap.version;fetch(base+"/restore",{method:"POST",headers:{"content-type":"text/plain"},body:JSON.stringify({version:n})}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j&&j.error||"hub "+r.status);view=null;error="";return refresh();});}).catch(function(err){error=err.message;render();});}});
function refresh(){return fetch(base).then(function(r){if(!r.ok)throw new Error("hub "+r.status);return r.json();}).then(function(a){if(!a.tabs||a.version===doc.version)return;var old=doc,flash=null;doc={title:a.title,version:a.version,tabs:a.tabs,versions:a.versions||[]};
for(var i=0;i<doc.tabs.length;i++){var t=doc.tabs[i],was=old.tabs.filter(function(o){return o.key===t.key;})[0];if(!was||was.html!==t.html){if(t.key===active)flash=blocks(was?was.html:"");else unseen[t.key]=true;}}
var last=doc.versions[doc.versions.length-1];if(last)toast={text:what(last)+" updated by "+who(last)+" at "+when(last.at),version:last.version};if(last&&last.change==="restored")toast.text="Version "+last.restoredFrom+" restored by "+who(last)+" at "+when(last.at);
if(!tabOf(doc.tabs,active)||tabOf(doc.tabs,active).key!==active)active=(doc.tabs[0]||{}).key;render(view?null:flash);}).catch(function(){});}
var poll=null;function startPoll(){if(!poll)poll=setInterval(function(){if(document.visibilityState==="visible")refresh();},15000);}
function stopPoll(){if(poll){clearInterval(poll);poll=null;}}
if(window.EventSource){var es=new EventSource(base+"/events");es.addEventListener("open",function(){live=true;stopPoll();refresh();render();});es.addEventListener("version",function(){refresh();});es.addEventListener("error",function(){if(live){live=false;render();}startPoll();});}else startPoll();
/* The chat's doc panel (#237) holds the tab strip itself: it names the tab to show. */
if(q.has("embed")){document.body.classList.add("embed");window.addEventListener("message",function(e){var d=e.data;if(e.source!==window.parent||!d||d.type!=="t3-doc:tab"||typeof d.key!=="string")return;if(tabOf(doc.tabs,d.key).key!==d.key)return;active=d.key;delete unseen[active];render();});}
render();})();`;

/** The doc's page, with T3's theme head (`themeHead`) so it follows light and dark. */
export function docPage(artifact, themeHead = "") {
  const boot = JSON.stringify({
    id: artifact.id,
    doc: {
      title: artifact.title,
      version: artifact.version,
      tabs: artifact.tabs.map(({ key, title, html }) => ({ key, title, html })),
      versions: artifact.versions ?? [],
    },
  }).replace(/</g, "\\u003c");
  const title = artifact.title.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!doctype html><html><head><meta charset="utf-8">${themeHead}<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${STYLE}</style></head><body><div id="doc"></div><script>window.__DOC__=${boot};</script><script>${wordDiff.toString()}\n${SHELL}</script></body></html>`;
}
