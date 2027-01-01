// The page a living doc is served as at /a/<id>: its tabs, a Live line fed by the doc's
// event stream, and its versions (read one as it was, with what it changed marked, and restore it).
// The hub writes it, so every surface that frames hub pages (side panel, Review, phone) shows it.

import { DIAGRAM_STARTERS, diagramTools } from "./diagramTools.mjs";
import { docPageScript } from "./docPageScript.mjs";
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
.wrap.wide{max-width:1080px}
.page{display:grid;grid-template-columns:minmax(0,1fr)}
@media (min-width:780px){.page{grid-template-columns:minmax(0,1fr) 270px}}
.main{position:relative;min-width:0}
.editable{outline:none;min-height:120px}
.editable:empty::before{content:attr(data-empty);color:var(--muted-foreground,#8c959f);font-style:italic}
.editable>*{border-radius:5px}
.editable>:hover{background:color-mix(in srgb,var(--foreground,#1f2328) 3%,transparent)}
.editable>.cur{box-shadow:0 0 0 2px color-mix(in srgb,var(--primary,#2f5bd3) 55%,transparent);background:none}
.tools{position:absolute;right:14px;z-index:3;display:flex;gap:2px;padding:3px;border:1px solid var(--border,#d0d7de);border-radius:8px;background:var(--background,#fff);box-shadow:0 2px 8px rgba(0,0,0,.12)}
.tools button{border:0;min-width:28px;padding:3px 7px}
.float{position:absolute;z-index:3;font-size:12px;box-shadow:0 2px 8px rgba(0,0,0,.12)}
.saved{font-size:12px;color:var(--muted-foreground,#59636e)}.saved.bad{color:var(--destructive,#cf222e)}
.chip{border-radius:999px;background:color-mix(in srgb,#d4a000 16%,transparent);border-color:color-mix(in srgb,#d4a000 45%,transparent)}
mark.c{background:color-mix(in srgb,#d4a000 26%,transparent);color:inherit;border-bottom:2px solid color-mix(in srgb,#d4a000 70%,transparent);cursor:pointer;border-radius:2px}
mark.c.on{background:color-mix(in srgb,#d4a000 45%,transparent)}
mark.c.done{background:none;border-bottom-style:dotted}
del.sg,ins.sg{cursor:pointer}
.page [hidden]{display:none!important}
.col{padding:10px 12px 40px;border-top:1px solid var(--border,#d8dde3);display:flex;flex-direction:column;gap:8px}
@media (min-width:780px){.col{border-top:0;border-left:1px solid var(--border,#d8dde3);min-height:calc(100vh - 90px)}}
.card{border:1px solid var(--border,#d8dde3);border-radius:8px;padding:8px 10px;font-size:13px;background:var(--background,#fff)}
.card.on{box-shadow:0 0 0 2px color-mix(in srgb,#d4a000 60%,transparent)}
.card.done{opacity:.7}
.card.sug{border-color:color-mix(in srgb,var(--success,#1a7f37) 45%,transparent)}
.card.new{border-color:color-mix(in srgb,var(--primary,#2f5bd3) 55%,transparent)}
.card textarea{width:100%;box-sizing:border-box;font:inherit;font-size:13px;margin-top:6px;border:1px solid var(--border,#d0d7de);border-radius:6px;padding:5px 7px;background:var(--background,#fff);color:inherit;resize:vertical}
.ctitle{font-weight:600;font-size:12.5px}
.ctitle small,.msg small{font-weight:400;color:var(--muted-foreground,#59636e)}
.quote{font-size:12px;color:var(--muted-foreground,#59636e);border-left:3px solid color-mix(in srgb,#d4a000 60%,transparent);padding-left:7px;margin:2px 0 6px}
.quote.lost{border-left-color:var(--destructive,#cf222e)}
.msg{margin-top:6px}.msg>div{white-space:pre-wrap}
.acts{display:flex;gap:6px;margin-top:7px;flex-wrap:wrap;align-items:center}
.hint{font-size:12.5px;color:var(--muted-foreground,#59636e)}
.hint a,.filter a{color:var(--primary,#2f5bd3);cursor:pointer}
button.link{border:0;background:none;color:var(--primary,#2f5bd3);padding:0;text-align:left}
.filter{padding:7px 12px;font-size:12px;border-bottom:1px solid var(--border,#d8dde3)}
.filter a.on{font-weight:600;color:var(--foreground,#1f2328)}
.list em{font-style:normal;color:var(--muted-foreground,#59636e)}
.tag{display:inline-block;font-size:10.5px;padding:0 6px;border-radius:999px;border:1px solid var(--border,#d0d7de)}
.tag.suggestion{color:var(--success-foreground,#1a7f37)}.tag.agent{color:var(--primary,#2f5bd3)}.tag.comment{color:#9a6700}
.addrow{display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:6px 12px 8px;font-size:12.5px}
.dtools{display:flex;gap:4px;flex-wrap:wrap;align-items:center;padding:8px 14px 4px}
.dtools select{font:inherit;font-size:12px;border:1px solid var(--border,#d0d7de);border-radius:6px;padding:2px 4px;background:var(--background,#fff);color:inherit}
.dtools button:disabled,.dtools select:disabled{opacity:.45;cursor:default}
.dtools .sep{width:1px;align-self:stretch;background:var(--border,#d8dde3);margin:0 4px}
.dhint{padding:0 14px;font-size:12px;color:var(--muted-foreground,#59636e);min-height:18px}
.dhint.act{color:var(--primary,#2f5bd3);font-weight:600}
.dg{padding:10px 14px;overflow-x:auto;min-height:60px}
.dg svg{max-width:100%;height:auto}
.dg.pick g.node,.dg.pick g.cluster,.dg.pick .edgeLabel,.dg.pick path.flowchart-link{cursor:pointer}
.dg.pick path.flowchart-link{pointer-events:stroke}
.dg g.node.sel :is(rect,polygon,circle,ellipse,path){stroke:var(--primary,#2f5bd3)!important;stroke-width:3px!important}
.dg path.flowchart-link.sel{stroke:var(--primary,#2f5bd3)!important;stroke-width:3px!important}
.dg g.node.pin :is(rect,polygon,circle,ellipse,path){stroke:#d4a000!important;stroke-width:3px!important}
.dg path.flowchart-link.pin{stroke:#d4a000!important;stroke-width:3px!important}
.dg g.node.on :is(rect,polygon,circle,ellipse,path){fill:color-mix(in srgb,#d4a000 30%,transparent)!important}
.dg g.node.sug :is(rect,polygon,circle,ellipse,path){stroke:var(--success,#1a7f37)!important;stroke-width:3px!important;stroke-dasharray:5 3}
.dg path.flowchart-link.sug{stroke:var(--success,#1a7f37)!important;stroke-dasharray:5 3}
.dg .pinb{cursor:pointer}
.dg g.node g.pinb circle{fill:#d4a000!important;stroke:#fff!important;stroke-width:1.5px!important;stroke-dasharray:none!important}
.dg g.node g.pinb text{fill:#fff!important;font:600 10px system-ui,sans-serif}
.derr{padding:0 14px;font-size:12.5px;color:var(--destructive,#cf222e);white-space:pre-wrap}
.dsrcbox{margin:6px 14px 30px}.dsrcbox summary{cursor:pointer;font-size:12.5px;color:var(--muted-foreground,#59636e)}
.dsrcbox textarea{width:100%;box-sizing:border-box;min-height:180px;margin-top:6px;font:12.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;border:1px solid var(--border,#d0d7de);border-radius:6px;padding:8px;background:var(--background,#fff);color:inherit;resize:vertical}
.dsrcbox .acts{margin-top:4px}
pre.dsrc{margin:6px 14px;padding:8px;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;border:1px solid var(--border,#d8dde3);border-radius:6px}
.dcmp h4{margin:10px 14px 0;font-size:12.5px;color:var(--muted-foreground,#59636e)}
`;

/**
 * The doc's page, with T3's theme head (`themeHead`) so it follows light and dark. With
 * `editing` the text is edited in place and commented on.
 */
export function docPage(artifact, themeHead = "", { editing = false, diagrams = false } = {}) {
  const boot = JSON.stringify({
    id: artifact.id,
    editing,
    diagrams,
    starters: diagrams ? DIAGRAM_STARTERS : [],
    doc: {
      title: artifact.title,
      version: artifact.version,
      tabs: artifact.tabs.map(({ key, title, html }) => ({ key, title, html })),
      versions: artifact.versions ?? [],
    },
  }).replace(/</g, "\\u003c");
  const title = artifact.title.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!doctype html><html><head><meta charset="utf-8">${themeHead}<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${STYLE}</style></head><body><div id="doc"></div><script>window.__DOC__=${boot};</script><script>${wordDiff.toString()}\n${diagramTools.toString()}\n(${docPageScript.toString()})();</script></body></html>`;
}
