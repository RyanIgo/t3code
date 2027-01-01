// The doc page's script, sent as source (docPage.mjs): self-contained, using only __DOC__, the DOM
// and `wordDiff` sent beside it. Kept current from the doc's event stream (a 15-second check while
// it is down). With `editing`: edit the text in place, comment on words, decide agents' suggestions.
/* global wordDiff, diagramTools */
/* eslint-disable */
export function docPageScript() {
  var D = window.__DOC__;
  var base = new URL(location.href).origin + "/fleet/artifacts/" + D.id;
  var q = new URL(location.href).searchParams;
  var EDIT = D.editing === true;
  var doc = D.doc;
  var active = tabOf(doc.tabs, q.get("tab")).key;
  var unseen = {};
  var view = null; // the versions list: { snap, prev } or {}
  var preview = null; // a whole-tab suggestion shown marked: its id
  var toast = null;
  var live = false;
  var error = "";
  var notes = { comments: [], suggestions: [] };
  var showResolved = false;
  var draft = null; // a new comment: { tab, quote, start, body }
  var replying = null; // the thread or suggestion id a reply box is open on
  var focusThread = null;
  var filter = "all";
  var save = { state: "idle", timer: null, error: "", pending: null };
  var dirty = false;
  var app = document.getElementById("doc");
  // Diagram tabs: Mermaid text in a <pre class="mermaid">, drawn here, edited from a toolbar.
  var DIAG = D.diagrams === true;
  var DG = DIAG ? diagramTools() : null;
  var dsel = null; // the picked box { type: "node", id } or arrow { type: "edge", from, to }
  var dmode = null; // { from }: the next box clicked gets an arrow from `from`
  var dtimer = null;
  var dcount = 0;
  var srcOpen = false;
  var adding = false; // the "+ Diagram" row is open

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function when(at) {
    var d = new Date(at);
    var now = new Date();
    var t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return d.toDateString() === now.toDateString()
      ? t
      : d.toLocaleDateString([], { day: "numeric", month: "short" }) + " " + t;
  }
  function nameOf(author, by) {
    if (author) return author;
    var local = String(by || "").split("@")[0];
    return local ? local[0].toUpperCase() + local.slice(1) : "someone";
  }
  function who(v) {
    return nameOf(v.author, v.by);
  }
  function tabTitle(tabs, key) {
    for (var i = 0; i < tabs.length; i++) if (tabs[i].key === key) return tabs[i].title;
    return key;
  }
  function tabOf(tabs, key) {
    for (var i = 0; i < tabs.length; i++) if (tabs[i].key === key) return tabs[i];
    return tabs[0] || { key: key, title: key, html: "" };
  }
  function acceptedBy(version) {
    for (var i = 0; i < notes.suggestions.length; i++)
      if (notes.suggestions[i].applied_version === version) return notes.suggestions[i];
    return null;
  }
  function what(v) {
    if (v.change === "restored") return "Restored version " + v.restoredFrom;
    if (v.change === "tab") return tabTitle(doc.tabs, v.tab);
    if (v.change === "published") return "First version";
    return "Whole doc";
  }
  /* One line per version in the list, with whose change it was and what kind. */
  function story(v) {
    var s = acceptedBy(v.version);
    if (s)
      return {
        text: who(v) + " accepted " + nameOf(s.author, s.by) + "'s suggestion",
        where: tabTitle(doc.tabs, s.tab),
        tag: "suggestion",
      };
    var agent = !!v.author;
    if (v.change === "restored")
      return {
        text: who(v) + " restored version " + v.restoredFrom,
        where: "",
        tag: agent ? "agent" : "edit",
      };
    if (v.change === "published")
      return { text: who(v) + " made the doc", where: "", tag: agent ? "agent" : "edit" };
    if (v.change === "tab")
      return {
        text: who(v) + (agent ? " rewrote the tab" : " edited"),
        where: tabTitle(doc.tabs, v.tab),
        tag: agent ? "agent" : "edit",
      };
    return { text: who(v) + " rewrote the doc", where: "", tag: agent ? "agent" : "edit" };
  }
  function blocks(html) {
    var t = document.createElement("template");
    t.innerHTML = html || "";
    var out = [];
    var kids = t.content.childNodes;
    for (var i = 0; i < kids.length; i++) {
      var n = kids[i];
      if (n.nodeType === 3 && !n.textContent.trim()) continue;
      if (n.nodeType === 8) continue;
      out.push(n.nodeType === 1 ? n.outerHTML : "<p>" + esc(n.textContent) + "</p>");
    }
    return out;
  }
  function align(a, b) {
    var n = a.length,
      m = b.length,
      T = [];
    for (var i = 0; i <= n; i++) T.push(new Array(m + 1).fill(0));
    for (i = n - 1; i >= 0; i--)
      for (var j = m - 1; j >= 0; j--)
        T[i][j] = a[i] === b[j] ? T[i + 1][j + 1] + 1 : Math.max(T[i + 1][j], T[i][j + 1]);
    var out = [];
    i = 0;
    j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        out.push({ op: "same", html: b[j] });
        i++;
        j++;
      } else if (T[i + 1][j] >= T[i][j + 1]) out.push({ op: "del", html: a[i++] });
      else out.push({ op: "ins", html: b[j++] });
    }
    while (i < n) out.push({ op: "del", html: a[i++] });
    while (j < m) out.push({ op: "ins", html: b[j++] });
    return out;
  }
  function textOf(html) {
    var t = document.createElement("template");
    t.innerHTML = html;
    return t.content.textContent || "";
  }
  function tagOf(html) {
    var m = /^<([a-z0-9]+)/i.exec(html);
    return m && /^(p|h[1-6]|li|div|blockquote|td)$/i.test(m[1]) ? m[1].toLowerCase() : "div";
  }
  /* One tab as it was in a version, with what that version changed from the one before marked. */
  function marked(before, after) {
    var parts = align(blocks(before), blocks(after)),
      out = "";
    for (var k = 0; k < parts.length; k++) {
      var p = parts[k];
      if (p.op === "same") {
        out += p.html;
        continue;
      }
      if (p.op === "del" && parts[k + 1] && parts[k + 1].op === "ins") {
        var tag = tagOf(parts[k + 1].html),
          ops = wordDiff(textOf(p.html), textOf(parts[k + 1].html)),
          s = "";
        for (var w = 0; w < ops.length; w++)
          s +=
            ops[w].op === "same"
              ? esc(ops[w].text)
              : "<" + ops[w].op + ">" + esc(ops[w].text) + "</" + ops[w].op + ">";
        out += "<" + tag + ">" + s + "</" + tag + ">";
        k++;
        continue;
      }
      out +=
        p.op === "ins"
          ? '<div class="added">' + p.html + "</div>"
          : '<div class="gone">' + p.html + "</div>";
    }
    return out || '<p class="empty">Empty</p>';
  }

  /* ---- Anchors: words in a tab's text, found again near where they were. ---- */
  function locate(text, quote, hint) {
    if (!quote) return -1;
    var best = -1;
    for (var at = text.indexOf(quote); at !== -1; at = text.indexOf(quote, at + 1)) {
      if (hint == null) return at;
      if (best === -1 || Math.abs(at - hint) < Math.abs(best - hint)) best = at;
    }
    return best;
  }
  /* Text nodes in order, without a suggestion's put-in words (they aren't in the tab). */
  function textNodes(root) {
    var out = [];
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (var n = walker.nextNode(); n; n = walker.nextNode())
      if (!(n.parentNode && n.parentNode.closest && n.parentNode.closest("ins.sg"))) out.push(n);
    return out;
  }
  function wrapRange(root, start, end, make) {
    var at = 0;
    var nodes = textNodes(root);
    var last = null;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      var from = at,
        to = at + n.data.length;
      at = to;
      if (to <= start || from >= end) continue;
      var a = Math.max(0, start - from),
        b = Math.min(n.data.length, end - from);
      var piece = n;
      if (a > 0) piece = piece.splitText(a);
      if (b - a < piece.data.length) piece.splitText(b - a);
      var el = make();
      piece.parentNode.insertBefore(el, piece);
      el.appendChild(piece);
      last = el;
    }
    return last;
  }
  function insertAt(root, offset, el) {
    var nodes = textNodes(root);
    var at = 0;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (offset <= at + n.data.length) {
        var rest = offset - at < n.data.length ? n.splitText(offset - at) : null;
        if (rest) rest.parentNode.insertBefore(el, rest);
        else n.after(el);
        return;
      }
      at += n.data.length;
    }
  }
  /* Only the words a suggestion changes: what it shares with the old words at each end is kept. */
  function changed(quote, replacement) {
    var p = 0;
    while (p < quote.length && p < replacement.length && quote[p] === replacement[p]) p++;
    while (
      p > 0 &&
      /\w/.test(quote[p - 1]) &&
      (/\w/.test(quote[p] || "") || /\w/.test(replacement[p] || ""))
    )
      p--;
    var e = 0;
    while (
      e < quote.length - p &&
      e < replacement.length - p &&
      quote[quote.length - 1 - e] === replacement[replacement.length - 1 - e]
    )
      e++;
    while (
      e > 0 &&
      /\w/.test(quote[quote.length - e]) &&
      (/\w/.test(quote[quote.length - 1 - e] || "") ||
        /\w/.test(replacement[replacement.length - 1 - e] || ""))
    )
      e--;
    return {
      from: p,
      to: quote.length - e,
      put: replacement.slice(p, replacement.length - e),
      before: quote.slice(0, p),
      after: quote.slice(quote.length - e),
    };
  }
  function offsetIn(root, node, offset) {
    var nodes = textNodes(root);
    var at = 0;
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i] === node) return at + offset;
      at += nodes[i].data.length;
    }
    if (node.nodeType === 1) {
      var r = document.createRange();
      r.setStart(root, 0);
      r.setEnd(node, offset);
      var frag = r.cloneContents();
      var div = document.createElement("div");
      div.appendChild(frag);
      var junk = div.querySelectorAll("ins.sg");
      for (var j = 0; j < junk.length; j++) junk[j].remove();
      return div.textContent.length;
    }
    return null;
  }
  function plain(root) {
    var nodes = textNodes(root),
      s = "";
    for (var i = 0; i < nodes.length; i++) s += nodes[i].data;
    return s;
  }

  function diagramOf(tab) {
    return DIAG && tab ? DG.source(tab.html) : null;
  }
  /* The text comments anchor to, as it is on screen now: the editor's words or the diagram's text. */
  function screenText() {
    var ds = document.getElementById("dsrc");
    if (ds) return ds.value;
    var c = document.getElementById("content");
    return c ? plain(c) : null;
  }
  function foundIn(text) {
    var found = {};
    tabComments(active).forEach(function (t) {
      found[t.comment_id] = locate(text, t.quote, t.anchor_start);
    });
    openSuggestions(active).forEach(function (s) {
      found[s.suggestion_id] = s.channel === "tab" ? -2 : locate(text, s.quote, s.anchor_start);
    });
    return found;
  }

  function tabComments(key) {
    return notes.comments.filter(function (c) {
      return c.tab === key && !c.parent_id;
    });
  }
  function replies(id) {
    return notes.comments.filter(function (c) {
      return c.parent_id === id;
    });
  }
  function openSuggestions(key) {
    return notes.suggestions.filter(function (s) {
      return s.tab === key && s.status === "open";
    });
  }
  function openCount() {
    return notes.comments.filter(function (c) {
      return !c.parent_id && !c.resolved_at;
    }).length;
  }

  /* The tab's HTML with comments highlighted and suggested words shown taken out and put in. */
  function decorate(el, key) {
    var text = plain(el);
    var found = {};
    openSuggestions(key).forEach(function (s) {
      if (s.channel === "tab") return;
      var at = locate(text, s.quote, s.anchor_start);
      found[s.suggestion_id] = at;
      if (at === -1) return;
      var part = changed(s.quote, s.replacement);
      var lastDel =
        part.to > part.from
          ? wrapRange(el, at + part.from, at + part.to, function () {
              var d = document.createElement("del");
              d.className = "sg";
              d.dataset.s = s.suggestion_id;
              return d;
            })
          : null;
      if (!part.put) return;
      var ins = document.createElement("ins");
      ins.className = "sg";
      ins.dataset.s = s.suggestion_id;
      ins.contentEditable = "false";
      ins.textContent = part.put;
      if (lastDel) lastDel.after(ins);
      else insertAt(el, at + part.from, ins);
    });
    tabComments(key).forEach(function (c) {
      if (c.resolved_at && !showResolved) return;
      var at = locate(text, c.quote, c.anchor_start);
      found[c.comment_id] = at;
      if (at === -1) return;
      wrapRange(el, at, at + c.quote.length, function () {
        var m = document.createElement("mark");
        m.className =
          "c" + (c.resolved_at ? " done" : "") + (focusThread === c.comment_id ? " on" : "");
        m.dataset.c = c.comment_id;
        return m;
      });
    });
    return found;
  }
  /* What gets saved: the editor's HTML without highlights or suggestion previews. */
  function cleanHtml(el) {
    var c = el.cloneNode(true);
    c.querySelectorAll("ins.sg").forEach(function (n) {
      n.remove();
    });
    c.querySelectorAll("mark.c, del.sg").forEach(function (n) {
      n.replaceWith.apply(n, Array.prototype.slice.call(n.childNodes));
    });
    c.querySelectorAll(".cur, .changed").forEach(function (n) {
      n.classList.remove("cur", "changed");
      if (!n.className) n.removeAttribute("class");
    });
    c.querySelectorAll("[contenteditable]").forEach(function (n) {
      n.removeAttribute("contenteditable");
    });
    c.normalize();
    return c.innerHTML.trim() === "<br>" ? "" : c.innerHTML;
  }

  function head() {
    var v = view;
    var h = '<div class="head"><div class="bar"><h1>' + esc(doc.title) + "</h1>";
    if (EDIT) {
      var n = openCount();
      if (n)
        h +=
          '<button class="chip" id="opencount" title="Go to the comments">' +
          n +
          " open comment" +
          (n === 1 ? "" : "s") +
          "</button>";
      if (DIAG && !v) h += '<button id="adddg" title="Add a diagram tab">+ Diagram</button>';
      h +=
        '<span class="saved' +
        (save.state === "error" ? " bad" : "") +
        '" id="saved">' +
        esc(savedText()) +
        "</span>";
    }
    h +=
      '<span class="live' +
      (live ? " on" : "") +
      '"><i></i>' +
      (live ? "Live" : "Reconnecting…") +
      "</span>";
    h +=
      '<button id="ver" aria-pressed="' +
      (v ? "true" : "false") +
      '" title="Versions">v' +
      doc.version +
      " ▾</button></div>";
    if (v && v.snap) {
      h +=
        '<div class="banner">' +
        (v.snap.version === doc.version
          ? "This is the current version (" +
            v.snap.version +
            "), " +
            esc(who(v.snap)) +
            ", " +
            when(v.snap.at) +
            "."
          : "You're reading version " +
            v.snap.version +
            " (" +
            esc(who(v.snap)) +
            ", " +
            when(v.snap.at) +
            ").") +
        '<span class="btns">' +
        (v.snap.version === doc.version
          ? ""
          : '<button class="primary" id="restore">Restore this version</button>') +
        '<button id="back">Back to current</button><span class="err">' +
        esc(error) +
        "</span></span></div>";
    }
    var pv = preview && suggestionById(preview);
    if (!v && pv)
      h +=
        '<div class="banner">' +
        esc(nameOf(pv.author, pv.by)) +
        (diagramOf(tabOf(doc.tabs, pv.tab)) !== null
          ? " suggests this change to the " +
            esc(tabTitle(doc.tabs, pv.tab)) +
            " diagram: drawn as suggested, then as it is now."
          : " suggests this new " +
            esc(tabTitle(doc.tabs, pv.tab)) +
            " tab, marked against yours (green added, red taken out).") +
        '<span class="btns"><button class="primary" data-accept="' +
        esc(pv.suggestion_id) +
        '">Accept</button><button data-decline="' +
        esc(pv.suggestion_id) +
        '">Turn down</button><button id="back">Back to the doc</button><span class="err">' +
        esc(error) +
        "</span></span></div>";
    if (adding && !v)
      h +=
        '<div class="addrow">New diagram from: ' +
        (D.starters || [])
          .map(function (st) {
            return '<button data-starter="' + esc(st.key) + '">' + esc(st.title) + "</button>";
          })
          .join("") +
        '<button id="noadd">Cancel</button><span class="err">' +
        esc(error) +
        "</span></div>";
    var tabs = v && v.snap ? v.snap.tabs : doc.tabs;
    h += '<div class="tabs' + (v ? "" : " cur") + '" role="tablist">';
    for (var i = 0; i < tabs.length; i++) {
      var t = tabs[i];
      var dot = v ? v.prev && tabOf(v.prev.tabs, t.key).html !== t.html : unseen[t.key];
      h +=
        '<button role="tab" data-tab="' +
        esc(t.key) +
        '" class="' +
        (t.key === active ? "on" : "") +
        (dot ? " dot" : "") +
        '">' +
        esc(t.title) +
        "</button>";
    }
    h += "</div>";
    if (!v && toast)
      h +=
        '<div class="toast"><span class="grow">' +
        esc(toast.text) +
        '</span><a id="what">What changed</a><button class="x" id="close" title="Dismiss">×</button></div>';
    return h + "</div>";
  }
  function savedText() {
    if (save.state === "saving") return "Saving…";
    if (save.state === "typing") return "Editing…";
    if (save.state === "error") return save.error;
    if (save.state === "saved") return "Saved · v" + doc.version;
    return "";
  }
  function setSaved(state, err) {
    save.state = state;
    save.error = err || "";
    var el = document.getElementById("saved");
    if (el) {
      el.textContent = savedText();
      el.className = "saved" + (state === "error" ? " bad" : "");
    }
  }
  function suggestionById(id) {
    for (var i = 0; i < notes.suggestions.length; i++)
      if (notes.suggestions[i].suggestion_id === id) return notes.suggestions[i];
    return null;
  }
  function commentById(id) {
    for (var i = 0; i < notes.comments.length; i++)
      if (notes.comments[i].comment_id === id) return notes.comments[i];
    return null;
  }

  /* ---- The comment column ---- */
  function msg(c) {
    return (
      '<div class="msg"><b>' +
      esc(nameOf(c.author, c.by)) +
      "</b> <small>" +
      when(c.at) +
      "</small><div>" +
      esc(c.body) +
      "</div></div>"
    );
  }
  function replyBox(id, label) {
    return replying === id
      ? '<textarea class="rbox" data-for="' +
          esc(id) +
          '" rows="2" placeholder="Reply…"></textarea><div class="acts"><button class="primary" data-send="' +
          esc(id) +
          '">' +
          label +
          '</button><button data-cancel="1">Cancel</button></div>'
      : "";
  }
  function column(found) {
    var h = "";
    if (draft && draft.tab === active)
      h +=
        '<div class="card new"><div class="ctitle">New comment</div><div class="quote">' +
        esc(pinnedTo(draft.tab, draft.quote, draft.start)) +
        '</div><textarea id="draft" rows="3" placeholder="Say what should change, or ask…">' +
        esc(draft.body || "") +
        '</textarea><div class="acts"><button class="primary" id="post">Comment</button><button id="nodraft">Cancel</button><span class="err">' +
        esc(draft.error || "") +
        "</span></div></div>";
    var items = [];
    openSuggestions(active).forEach(function (s) {
      var at = s.channel === "tab" ? -2 : found[s.suggestion_id];
      items.push({ at: at == null ? 1e9 : at === -1 ? 1e9 : at, html: suggestionCard(s, at) });
    });
    var resolved = 0;
    tabComments(active).forEach(function (c) {
      if (c.resolved_at) resolved++;
      if (c.resolved_at && !showResolved) return;
      var at = found[c.comment_id];
      items.push({ at: at == null || at === -1 ? 1e9 : at, html: threadCard(c, at) });
    });
    items.sort(function (a, b) {
      return a.at - b.at;
    });
    h += items
      .map(function (x) {
        return x.html;
      })
      .join("");
    if (resolved)
      h +=
        '<button class="link" id="showres">' +
        (showResolved ? "Hide resolved (" : "Show resolved (") +
        resolved +
        ")</button>";
    if (!h)
      h =
        diagramOf(tabOf(doc.tabs, active)) !== null
          ? '<p class="hint">Click a box or arrow, then Comment, to pin a comment to it.</p>'
          : '<p class="hint">Select words in the text to comment on them.</p>';
    return '<aside class="col" id="col">' + h + "</aside>";
  }
  function clip(s, n) {
    s = String(s || "")
      .replace(/\s+/g, " ")
      .trim();
    return s.length > n ? s.slice(0, n - 1) + "…" : s;
  }
  /* On a diagram, what a quote is pinned to in words ("Box: Hub server"), else the quote. */
  function pinnedTo(tab, quote, at) {
    var src = diagramOf(tabOf(doc.tabs, tab));
    if (src === null || at == null || at < 0) return clip(quote, 120);
    var g = DG.parse(src);
    var p = DG.pins(src, at, at + quote.length);
    var name = function (id) {
      return (g.nodes[id] || {}).label || id;
    };
    if (p.edges.length === 1) return "Arrow: " + name(p.edges[0][0]) + " → " + name(p.edges[0][1]);
    if (p.nodes.length)
      return (p.nodes.length === 1 ? "Box: " : "Boxes: ") + p.nodes.map(name).join(", ");
    return clip(quote, 120);
  }
  function threadCard(c, at) {
    var h =
      '<div class="card' +
      (c.resolved_at ? " done" : "") +
      (focusThread === c.comment_id ? " on" : "") +
      '" data-thread="' +
      esc(c.comment_id) +
      '">';
    h +=
      '<div class="quote' +
      (at === -1 ? " lost" : "") +
      '">' +
      (at === -1 ? "On words that changed: " : "") +
      esc(pinnedTo(c.tab, c.quote, at)) +
      "</div>";
    h += msg(c);
    replies(c.comment_id).forEach(function (r) {
      h += msg(r);
    });
    h += replyBox(c.comment_id, "Reply");
    if (replying !== c.comment_id)
      h +=
        '<div class="acts"><button data-reply="' +
        esc(c.comment_id) +
        '">Reply</button>' +
        (c.resolved_at
          ? '<button data-reopen="' + esc(c.comment_id) + '">Reopen</button>'
          : '<button data-resolve="' + esc(c.comment_id) + '">Resolve</button>') +
        "</div>";
    return h + "</div>";
  }
  function changedQuote(s) {
    var part = changed(s.quote, s.replacement);
    var before = part.before.length > 40 ? "…" + part.before.slice(-40) : part.before;
    var after = part.after.length > 40 ? part.after.slice(0, 40) + "…" : part.after;
    return (
      '<div class="quote">' +
      esc(before) +
      (part.to > part.from
        ? "<del>" + esc(clip(s.quote.slice(part.from, part.to), 100)) + "</del>"
        : "") +
      (part.put ? "<ins>" + esc(clip(part.put, 120)) + "</ins>" : "") +
      esc(after) +
      "</div>"
    );
  }
  function suggestionCard(s, at) {
    var h =
      '<div class="card sug" data-sug="' +
      esc(s.suggestion_id) +
      '"><div class="ctitle">Suggested by ' +
      esc(nameOf(s.author, s.by)) +
      " <small>" +
      when(s.at) +
      "</small></div>";
    if (s.note) h += "<div>" + esc(s.note) + "</div>";
    if (s.channel === "tab")
      h +=
        '<div class="hint">A new version of the whole tab. <a data-preview="' +
        esc(s.suggestion_id) +
        '">See the change</a></div>';
    else if (at === -1)
      h +=
        '<div class="quote lost">The words it changes were edited since: "' +
        esc(clip(s.quote, 100)) +
        '"</div>';
    else {
      h += changedQuote(s);
      if (diagramOf(tabOf(doc.tabs, s.tab)) !== null)
        h +=
          '<div class="hint"><a data-preview="' + esc(s.suggestion_id) + '">See it drawn</a></div>';
    }
    h += replyBox(s.suggestion_id, "Comment");
    if (replying !== s.suggestion_id)
      h +=
        '<div class="acts">' +
        (at === -1
          ? ""
          : '<button class="primary" data-accept="' + esc(s.suggestion_id) + '">Accept</button>') +
        '<button data-decline="' +
        esc(s.suggestion_id) +
        '">Turn down</button>' +
        (s.channel === "tab"
          ? ""
          : '<button data-reply="' + esc(s.suggestion_id) + '">Reply</button>') +
        "</div>";
    return h + "</div>";
  }

  /* ---- Versions, with comments in the same story ---- */
  function historyList() {
    var rows = [];
    for (var i = 0; i < doc.versions.length; i++) {
      var s = doc.versions[i];
      if (!EDIT) {
        rows.push({
          at: s.at,
          html:
            '<button data-v="' +
            s.version +
            '" class="' +
            (view.snap && view.snap.version === s.version ? "sel" : "") +
            '">v' +
            s.version +
            " · " +
            esc(what(s)) +
            "<small>" +
            esc(who(s)) +
            " · " +
            when(s.at) +
            "</small></button>",
        });
        continue;
      }
      var st = story(s);
      if (filter === "comments") continue;
      rows.push({
        at: s.at,
        html:
          '<button data-v="' +
          s.version +
          '" class="' +
          (view.snap && view.snap.version === s.version ? "sel" : "") +
          '">v' +
          s.version +
          " · " +
          esc(st.text) +
          (st.where ? " <em>" + esc(st.where) + "</em>" : "") +
          "<small>" +
          when(s.at) +
          ' <span class="tag ' +
          st.tag +
          '">' +
          (st.tag === "edit" ? "your edit" : st.tag) +
          "</span></small></button>",
      });
    }
    if (EDIT && filter !== "edits")
      notes.comments.forEach(function (c) {
        var root = c.parent_id ? commentById(c.parent_id) : c;
        rows.push({
          at: c.at,
          html:
            '<button data-goto="' +
            esc(root ? root.comment_id : c.comment_id) +
            '">— · ' +
            esc(nameOf(c.author, c.by)) +
            (c.parent_id ? " replied" : " commented") +
            " <em>" +
            esc(tabTitle(doc.tabs, c.tab)) +
            "</em><small>" +
            when(c.at) +
            ' <span class="tag comment">comment</span> ' +
            esc(clip(c.body, 60)) +
            "</small></button>",
        });
      });
    rows.sort(function (a, b) {
      return String(b.at).localeCompare(String(a.at));
    });
    var top = EDIT
      ? '<div class="filter">Show: ' +
        ["all", "edits", "comments"]
          .map(function (f) {
            return (
              '<a data-filter="' + f + '" class="' + (filter === f ? "on" : "") + '">' + f + "</a>"
            );
          })
          .join(" · ") +
        "</div>"
      : "";
    return (
      '<div class="list">' +
      top +
      rows
        .map(function (r) {
          return r.html;
        })
        .join("") +
      "</div>"
    );
  }

  function render(flash) {
    var y = window.scrollY;
    var h = head();
    var found = {};
    if (view) {
      var vsrc = view.snap ? diagramOf(tabOf(view.snap.tabs, active)) : null;
      if (vsrc !== null) {
        var vprev = view.prev ? diagramOf(tabOf(view.prev.tabs, active)) : "";
        h +=
          '<div class="hist">' +
          historyList() +
          '<div><div class="dg" id="dgV"></div><pre class="dsrc">' +
          sourceDiff(vprev == null ? "" : vprev, vsrc) +
          "</pre></div></div>";
        app.innerHTML = '<div class="wrap">' + h + "</div>";
        draw(document.getElementById("dgV"), vsrc);
        window.scrollTo(0, y);
        return;
      }
      var body = view.snap
        ? marked(
            view.prev ? tabOf(view.prev.tabs, active).html : "",
            tabOf(view.snap.tabs, active).html,
          )
        : '<p class="empty">Pick a version to read it as it was.</p>';
      h += '<div class="hist">' + historyList() + '<div class="content">' + body + "</div></div>";
      app.innerHTML = '<div class="wrap">' + h + "</div>";
      window.scrollTo(0, y);
      return;
    }
    var tab = tabOf(doc.tabs, active);
    var pv = preview && suggestionById(preview);
    var tsrc = diagramOf(tab);
    if (pv && pv.status === "open" && tsrc !== null) {
      var next = suggestedSource(tsrc, pv);
      h +=
        '<div class="dcmp"><h4>Suggested</h4><div class="dg" id="dgA"></div><h4>Now</h4><div class="dg" id="dgB"></div><pre class="dsrc">' +
        sourceDiff(tsrc, next == null ? tsrc : next) +
        "</pre></div>";
      app.innerHTML = '<div class="wrap">' + h + "</div>";
      if (next != null) draw(document.getElementById("dgA"), next);
      draw(document.getElementById("dgB"), tsrc);
      window.scrollTo(0, y);
      return;
    }
    if (pv && pv.status === "open") {
      h += '<div class="content">' + marked(tab.html, pv.replacement) + "</div>";
      app.innerHTML = '<div class="wrap">' + h + "</div>";
      window.scrollTo(0, y);
      return;
    }
    preview = null;
    if (tsrc !== null) {
      renderDiagram(h, tab, tsrc);
      window.scrollTo(0, y);
      return;
    }
    if (!EDIT) {
      h +=
        '<div class="content" id="content">' +
        (tab.html.trim() ? tab.html : '<p class="empty">Nothing here yet.</p>') +
        "</div>";
    } else {
      h +=
        '<div class="page"><div class="main"><div class="content editable" id="content" contenteditable="true" spellcheck="true" data-empty="Click to write…"></div>' +
        '<div class="tools" id="tools" hidden><button data-cmd="h" title="Heading">H</button><button data-cmd="b" title="Bold"><b>B</b></button><button data-cmd="ul" title="Bullet list">•</button><button data-cmd="ol" title="Numbered list">1.</button><button data-cmd="link" title="Link">🔗</button></div>' +
        '<button class="float" id="addc" hidden title="Comment on this">💬 Comment</button></div><div id="colhost"></div></div>';
    }
    app.innerHTML = '<div class="wrap' + (EDIT ? " wide" : "") + '">' + h + "</div>";
    var c = document.getElementById("content");
    if (EDIT) {
      c.innerHTML = tab.html;
      found = decorate(c, active);
      document.getElementById("colhost").outerHTML = column(found);
    }
    if (flash && c) {
      var kids = c.children;
      for (var k = 0; k < kids.length; k++)
        if (flash.indexOf(kids[k].outerHTML) === -1) kids[k].classList.add("changed");
      setTimeout(function () {
        var on = c.querySelectorAll(".changed");
        for (var q2 = 0; q2 < on.length; q2++) on[q2].classList.remove("changed");
      }, 4000);
    }
    window.scrollTo(0, y);
  }
  /* Only the column again (a reply box opened, a comment came in), the text left as typed. */
  function renderColumn() {
    var col = document.getElementById("col");
    var text = screenText();
    if (!col || text === null) return render();
    var found = foundIn(text);
    var typed = {};
    col.querySelectorAll(".rbox").forEach(function (b) {
      typed[b.dataset.for] = b.value;
    });
    col.outerHTML = column(found);
    document.querySelectorAll("#col .rbox").forEach(function (b) {
      if (typed[b.dataset.for]) b.value = typed[b.dataset.for];
    });
    var bar = document.querySelector(".bar");
    if (bar) {
      var chip = document.getElementById("opencount");
      var n = openCount();
      if (chip) chip.textContent = n + " open comment" + (n === 1 ? "" : "s");
    }
    pinDiagram();
  }

  /* ---- Saving the text ---- */
  function editingNow() {
    var c = document.getElementById("content") || document.getElementById("dsrc");
    return !!c && (dirty || document.activeElement === c);
  }
  function schedule() {
    dirty = true;
    setSaved("typing");
    clearTimeout(save.timer);
    save.timer = setTimeout(flush, 2500);
  }
  function flush() {
    clearTimeout(save.timer);
    if (!dirty) return save.pending || Promise.resolve();
    if (save.pending) return save.pending.then(flush);
    var c = document.getElementById("content");
    var ds = document.getElementById("dsrc");
    if (!c && !ds) return Promise.resolve();
    var key = active;
    var html = ds ? DG.html(ds.value) : cleanHtml(c);
    var tab = tabOf(doc.tabs, key);
    dirty = false;
    if (html === tab.html) {
      setSaved("saved");
      return Promise.resolve();
    }
    setSaved("saving");
    save.pending = fetch(base + "/tabs/" + encodeURIComponent(key), {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ html: html, baseVersion: doc.version, editor: "page" }),
    })
      .then(function (r) {
        return r.json().then(function (j) {
          if (!r.ok) throw new Error((j && j.error) || "hub " + r.status);
          return j;
        });
      })
      .then(function (j) {
        if (!j.unchanged && j.version) {
          tab.html = html;
          tab.version = j.version;
          doc.version = j.version;
          doc.versions.push({
            version: j.version,
            change: "tab",
            tab: key,
            by: null,
            author: null,
            at: new Date().toISOString(),
            mine: true,
          });
        }
        save.pending = null;
        setSaved(dirty ? "typing" : "saved");
        var ver = document.getElementById("ver");
        if (ver) ver.textContent = "v" + doc.version + " ▾";
      })
      .catch(function (e) {
        save.pending = null;
        dirty = true;
        setSaved(
          "error",
          /changed in version/.test(e.message)
            ? "Changed elsewhere: copy your words, then reload"
            : "Not saved: " + e.message,
        );
      });
    return save.pending;
  }

  /* ---- Comments and suggestions to the hub ---- */
  function post(path, body) {
    body.editor = "page";
    return fetch(base + path, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify(body),
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok) throw new Error((j && j.error) || "hub " + r.status);
        return j;
      });
    });
  }
  function loadNotes() {
    if (!EDIT) return Promise.resolve();
    return fetch(base + "/comments")
      .then(function (r) {
        if (!r.ok) throw new Error("hub " + r.status);
        return r.json();
      })
      .then(function (n) {
        notes = { comments: n.comments || [], suggestions: n.suggestions || [] };
        if (view) render();
        else if (editingNow()) renderColumn();
        else render();
      })
      .catch(function () {});
  }

  function selectionDraft() {
    var c = document.getElementById("content");
    var sel = window.getSelection();
    if (!c || !sel || sel.isCollapsed || !sel.rangeCount) return null;
    var r = sel.getRangeAt(0);
    if (!c.contains(r.commonAncestorContainer)) return null;
    var start = offsetIn(c, r.startContainer, r.startOffset);
    var end = offsetIn(c, r.endContainer, r.endOffset);
    if (start == null || end == null || end <= start) return null;
    var quote = plain(c).slice(start, end);
    if (!quote.trim()) return null;
    return { tab: active, quote: quote, start: start, body: "" };
  }
  function blockOf(node) {
    var c = document.getElementById("content");
    if (!c) return null;
    while (node && node.parentNode !== c) node = node.parentNode;
    return node && node.nodeType === 1 ? node : null;
  }
  var hovered = null;
  function placeFloat() {
    var btn = document.getElementById("addc");
    var main = document.querySelector(".main");
    if (!btn || !main) return;
    var box = main.getBoundingClientRect();
    var sel = window.getSelection();
    var d = selectionDraft();
    if (d) {
      var rr = sel.getRangeAt(0).getBoundingClientRect();
      btn.hidden = false;
      btn.dataset.mode = "sel";
      btn.style.top = rr.top - box.top - 30 + "px";
      btn.style.left = Math.max(0, rr.left - box.left) + "px";
      btn.style.right = "auto";
      btn.textContent = "💬 Comment";
      return;
    }
    if (hovered && !dirty) {
      var hb = hovered.getBoundingClientRect();
      btn.hidden = false;
      btn.dataset.mode = "block";
      btn.style.top = hb.top - box.top + "px";
      btn.style.left = "auto";
      btn.style.right = "-6px";
      btn.textContent = "💬";
      return;
    }
    btn.hidden = true;
  }
  function placeTools() {
    var tools = document.getElementById("tools");
    var c = document.getElementById("content");
    var main = document.querySelector(".main");
    if (!tools || !c || !main) return;
    c.querySelectorAll(".cur").forEach(function (n) {
      n.classList.remove("cur");
    });
    var sel = window.getSelection();
    if (document.activeElement !== c || !sel.rangeCount) {
      tools.hidden = true;
      return;
    }
    var b = blockOf(sel.anchorNode);
    if (!b) {
      tools.hidden = true;
      return;
    }
    b.classList.add("cur");
    var box = main.getBoundingClientRect();
    var bb = b.getBoundingClientRect();
    tools.hidden = false;
    tools.style.top = Math.max(0, bb.top - box.top - 34) + "px";
  }
  function command(cmd) {
    var c = document.getElementById("content");
    c.focus();
    if (cmd === "b") document.execCommand("bold");
    else if (cmd === "ul") document.execCommand("insertUnorderedList");
    else if (cmd === "ol") document.execCommand("insertOrderedList");
    else if (cmd === "h") {
      var b = blockOf(window.getSelection().anchorNode);
      document.execCommand("formatBlock", false, b && /^H[1-6]$/.test(b.tagName) ? "p" : "h3");
    } else if (cmd === "link") {
      var url = window.prompt("Link to (https://…)");
      if (url && /^https?:\/\//i.test(url.trim()))
        document.execCommand("createLink", false, url.trim());
    }
    schedule();
    placeTools();
  }

  /* ---- Diagram tabs ---- */
  var mermaidP = null;
  function isDark() {
    var m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(document.body).backgroundColor);
    return m ? 0.299 * m[1] + 0.587 * m[2] + 0.114 * m[3] < 128 : false;
  }
  /* Mermaid comes from the hub itself, loaded the first time a diagram is shown. */
  function mermaidReady() {
    if (!mermaidP)
      mermaidP = new Promise(function (resolve, reject) {
        var s = document.createElement("script");
        s.src = new URL(location.href).origin + "/fleet/artifacts/mermaid.js";
        s.onload = function () {
          window.mermaid.initialize({
            startOnLoad: false,
            securityLevel: "strict",
            theme: isDark() ? "dark" : "default",
            fontFamily: "system-ui,-apple-system,sans-serif",
          });
          resolve(window.mermaid);
        };
        s.onerror = function () {
          mermaidP = null;
          reject(new Error("Couldn't load the diagram drawer from the hub."));
        };
        document.head.appendChild(s);
      });
    return mermaidP;
  }
  /* Draws `src` into `host`; a mistake in the text keeps the last drawing and says where. */
  function draw(host, src, done) {
    if (!host) return;
    var n = ++dcount;
    host.dataset.n = String(n);
    mermaidReady()
      .then(function (m) {
        return m.render("dgsvg" + n, src);
      })
      .then(function (r) {
        if (host.dataset.n !== String(n)) return;
        host.innerHTML = r.svg;
        if (done) done(null);
      })
      .catch(function (e) {
        ["dgsvg" + n, "ddgsvg" + n].forEach(function (id) {
          var junk = document.getElementById(id);
          if (junk && !host.contains(junk)) junk.remove();
        });
        if (host.dataset.n !== String(n)) return;
        var text = String((e && e.message) || e)
          .split("\n")
          .slice(0, 3)
          .join("\n");
        if (done) done(text);
        else if (!host.querySelector("svg"))
          host.innerHTML = '<p class="derr">' + esc(text) + "</p>";
      });
  }
  function renderDiagram(h, tab, src) {
    if (!EDIT) {
      h += '<div class="content" id="content"><div class="dg" id="dg"></div></div>';
      app.innerHTML = '<div class="wrap">' + h + "</div>";
      draw(document.getElementById("dg"), src);
      return;
    }
    var flow = DG.flowchart(src);
    var dis = flow ? "" : " disabled";
    h +=
      '<div class="page"><div class="main">' +
      '<div class="dtools" id="dtools">' +
      '<button data-dg="box"' +
      dis +
      ' title="Add a box (joined from the picked box)">+ Box</button>' +
      '<button data-dg="arrow"' +
      dis +
      ' title="Draw an arrow from the picked box">→ Arrow</button>' +
      '<button data-dg="group"' +
      dis +
      ' title="Put the picked box in a group">▭ Group</button>' +
      '<select id="dshape" title="What the picked box is"' +
      dis +
      ">" +
      '<option value="service">Service</option><option value="store">Data store</option>' +
      '<option value="screen">Screen</option><option value="outside">Person or outside system</option>' +
      "</select>" +
      '<button data-dg="rename"' +
      dis +
      ' title="Rename the picked box">Rename</button>' +
      '<button data-dg="remove"' +
      dis +
      ' title="Take the picked box out">Remove</button>' +
      '<button data-dg="dir"' +
      dis +
      ' title="Lay it out across or down">⇄ ⇅</button>' +
      '<span class="sep"></span>' +
      '<button data-dg="comment" title="Comment on the picked box or arrow">💬 Comment</button>' +
      "</div>" +
      '<div class="dhint" id="dhint"></div>' +
      '<div class="dg pick" id="dg"></div><div class="derr" id="derr"></div>' +
      '<details class="dsrcbox" id="dsrcbox"' +
      (srcOpen || !flow ? " open" : "") +
      "><summary>Diagram text (Mermaid)</summary>" +
      '<textarea id="dsrc" spellcheck="false"></textarea>' +
      '<div class="acts"><button data-dg="textcomment" title="Comment on the selected text">💬 Comment on selected text</button></div>' +
      "</details></div>" +
      '<div id="colhost"></div></div>';
    app.innerHTML = '<div class="wrap wide">' + h + "</div>";
    document.getElementById("dsrc").value = src;
    document.getElementById("colhost").outerHTML = column(foundIn(src));
    if (dsel && dsel.type === "node" && !DG.parse(src).nodes[dsel.id]) dsel = null;
    hint();
    draw(document.getElementById("dg"), src, function (err) {
      var de = document.getElementById("derr");
      if (de) de.textContent = err ? "The diagram text has a mistake: " + err : "";
      pinDiagram();
    });
  }
  function redraw() {
    var ds = document.getElementById("dsrc");
    var host = document.getElementById("dg");
    if (!ds || !host) return;
    draw(host, ds.value, function (err) {
      var de = document.getElementById("derr");
      if (de) de.textContent = err ? "The diagram text has a mistake: " + err : "";
      if (!err) pinDiagram();
    });
  }
  function currentSrc() {
    var ds = document.getElementById("dsrc");
    return ds ? ds.value : diagramOf(tabOf(doc.tabs, active));
  }
  /* A toolbar change: new text in the editor, saved shortly and drawn now. */
  function applySrc(next) {
    var ds = document.getElementById("dsrc");
    if (!ds || next === ds.value) return;
    ds.value = next;
    schedule();
    redraw();
    hint();
  }
  function hint() {
    var el = document.getElementById("dhint");
    var src = currentSrc();
    if (!el || src == null) return;
    var g = DG.parse(src);
    var shape = document.getElementById("dshape");
    var node = dsel && dsel.type === "node" ? g.nodes[dsel.id] : null;
    if (shape) {
      shape.disabled = !node || !DG.flowchart(src);
      if (node) shape.value = DG.kindOf(node) === "other" ? "service" : DG.kindOf(node);
    }
    ["arrow", "rename", "remove"].forEach(function (k) {
      var b = document.querySelector('[data-dg="' + k + '"]');
      if (b) b.disabled = !node || !DG.flowchart(src);
    });
    var cb = document.querySelector('[data-dg="comment"]');
    if (cb) cb.disabled = !dsel;
    el.classList.toggle("act", !!dmode);
    el.textContent = dmode
      ? "Click the box the arrow goes to (Esc to stop)."
      : !DG.flowchart(src)
        ? "Boxes and arrows are added to flowcharts; change this diagram in its text below."
        : node
          ? "Picked: " + node.label + ". Keep one responsibility a box."
          : dsel && dsel.type === "edge"
            ? "Picked: the arrow " +
              (g.nodes[dsel.from] || {}).label +
              " → " +
              (g.nodes[dsel.to] || {}).label +
              "."
            : "Click a box or arrow to pick it. Show how data moves between systems, not step-by-step logic.";
  }
  function nodeIdOf(g) {
    var dataId = g.getAttribute("data-id");
    if (dataId) return dataId;
    var m = /flowchart-(.+)-\d+$/.exec(g.id || "");
    return m ? m[1] : null;
  }
  /* Mermaid names an arrow's path "L_<from>_<to>_<n>"; ids may hold "_", so match the text's arrows. */
  function edgeMatches(dataId, from, to) {
    var head = "L_" + from + "_" + to + "_";
    return dataId.indexOf(head) === 0 && /^\d+$/.test(dataId.slice(head.length));
  }
  function edgeOf(path) {
    var dataId = path.getAttribute("data-id") || "";
    var src = currentSrc() || "";
    var edges = DG.parse(src).edges;
    for (var i = 0; i < edges.length; i++)
      if (edgeMatches(dataId, edges[i].from, edges[i].to))
        return { from: edges[i].from, to: edges[i].to };
    return null;
  }
  function labelEdge(label, svg) {
    var inner = label.querySelector("[data-id]");
    var id = inner && inner.getAttribute("data-id");
    if (!id) return null;
    var path = svg.querySelector('path.flowchart-link[data-id="' + CSS.escape(id) + '"]');
    return path ? edgeOf(path) : null;
  }
  function nodesById(svg, id) {
    return Array.prototype.filter.call(svg.querySelectorAll("g.node"), function (g) {
      return nodeIdOf(g) === id;
    });
  }
  function edgePaths(svg, from, to) {
    return Array.prototype.filter.call(svg.querySelectorAll("path.flowchart-link"), function (p) {
      return edgeMatches(p.getAttribute("data-id") || "", from, to);
    });
  }
  /* Marks the picked box, the boxes and arrows comments are pinned to, and what suggestions change. */
  function pinDiagram() {
    var host = document.getElementById("dg");
    var svg = host && host.querySelector("svg");
    var src = currentSrc();
    if (!svg || src == null || !EDIT) return;
    svg.querySelectorAll(".sel,.pin,.on,.sug").forEach(function (el) {
      el.classList.remove("sel", "pin", "on", "sug");
    });
    svg.querySelectorAll(".pinb").forEach(function (el) {
      el.remove();
    });
    var count = {};
    var firstThread = {};
    function mark(p, cls, id) {
      p.nodes.forEach(function (n) {
        nodesById(svg, n).forEach(function (g) {
          g.classList.add(cls);
          if (id && focusThread === id) g.classList.add("on");
        });
        if (cls === "pin") {
          count[n] = (count[n] || 0) + 1;
          if (!firstThread[n]) firstThread[n] = id;
        }
      });
      p.edges.forEach(function (e) {
        edgePaths(svg, e[0], e[1]).forEach(function (el) {
          el.classList.add(cls);
        });
      });
    }
    tabComments(active).forEach(function (c) {
      if (c.resolved_at) return;
      var at = locate(src, c.quote, c.anchor_start);
      if (at !== -1) mark(DG.pins(src, at, at + c.quote.length), "pin", c.comment_id);
    });
    openSuggestions(active).forEach(function (s) {
      if (s.channel === "tab") return;
      var at = locate(src, s.quote, s.anchor_start);
      if (at !== -1) mark(DG.pins(src, at, at + s.quote.length), "sug", null);
    });
    Object.keys(count).forEach(function (n) {
      nodesById(svg, n).forEach(function (g) {
        var box = g.getBBox();
        var b = document.createElementNS("http://www.w3.org/2000/svg", "g");
        b.setAttribute("class", "pinb");
        b.setAttribute(
          "transform",
          "translate(" + (box.x + box.width - 3) + "," + (box.y + 3) + ")",
        );
        b.dataset.thread = firstThread[n];
        b.innerHTML =
          '<circle r="8"></circle><text text-anchor="middle" dy="4">' + count[n] + "</text>";
        g.appendChild(b);
      });
    });
    if (dsel && dsel.type === "node")
      nodesById(svg, dsel.id).forEach(function (g) {
        g.classList.add("sel");
      });
    if (dsel && dsel.type === "edge")
      edgePaths(svg, dsel.from, dsel.to).forEach(function (el) {
        el.classList.add("sel");
      });
  }
  function startDraft(anchor) {
    if (!anchor || !anchor.quote.trim()) return;
    draft = { tab: active, quote: anchor.quote, start: anchor.start, body: "" };
    flush();
    renderColumn();
    var box = document.getElementById("draft");
    if (box) box.focus();
  }
  function uniqueKey() {
    var key = "diagram";
    for (var n = 2; tabOf(doc.tabs, key).key === key; n++) key = "diagram-" + n;
    return key;
  }
  function addDiagramTab(starter) {
    var key = uniqueKey();
    var title = starter.key === "blank" ? "Diagram" : starter.title;
    error = "";
    flush()
      .then(function () {
        return post("/tabs/" + encodeURIComponent(key), {
          html: DG.html(starter.src),
          title: title,
          baseVersion: doc.version,
        });
      })
      .then(function (j) {
        adding = false;
        active = key;
        /* Your own new tab: no "updated by" notice for it. */
        if (j && j.version) doc.version = j.version;
        dsel = null;
        if (q.has("embed") && window.parent !== window)
          window.parent.postMessage({ type: "t3-doc:shown", key: key }, "*");
        return refresh(true);
      })
      .catch(function (e) {
        error = e.message;
        render();
      });
  }
  /* What a suggestion would make of the diagram's text, or null when its words are gone. */
  function suggestedSource(src, s) {
    if (s.channel === "tab") return DG.source(s.replacement);
    var at = locate(src, s.quote, s.anchor_start);
    return at === -1 ? null : src.slice(0, at) + s.replacement + src.slice(at + s.quote.length);
  }
  function sourceDiff(before, after) {
    return wordDiff(before, after)
      .map(function (p) {
        return p.op === "same" ? esc(p.text) : "<" + p.op + ">" + esc(p.text) + "</" + p.op + ">";
      })
      .join("");
  }
  /* Clicks on the diagram, its toolbar and the "+ Diagram" row; true when handled. */
  function diagramClick(e) {
    var t = e.target;
    var b = t.closest && t.closest("button");
    if (b && b.id === "adddg") {
      adding = !adding;
      error = "";
      render();
      return true;
    }
    if (b && b.id === "noadd") {
      adding = false;
      error = "";
      render();
      return true;
    }
    if (b && b.dataset.starter) {
      var st = (D.starters || []).filter(function (x) {
        return x.key === b.dataset.starter;
      })[0];
      if (st) {
        b.disabled = true;
        addDiagramTab(st);
      }
      return true;
    }
    var host = document.getElementById("dg");
    if (!EDIT || !host || !document.getElementById("dsrc")) return false;
    var src = currentSrc();
    if (b && b.dataset.dg) {
      diagramTool(b.dataset.dg, src);
      return true;
    }
    if (!host.contains(t)) return false;
    var svg = host.querySelector("svg");
    if (!svg) return true;
    var badge = t.closest(".pinb");
    if (badge && badge.dataset.thread) {
      openThread(badge.dataset.thread);
      return true;
    }
    var g = t.closest("g.node");
    var id = g && nodeIdOf(g);
    var edge = null;
    if (!id) {
      var path = t.closest("path.flowchart-link");
      var label = t.closest(".edgeLabel");
      edge = path ? edgeOf(path) : label ? labelEdge(label, svg) : null;
    }
    var cluster = !id && !edge && t.closest("g.cluster");
    if (dmode && id) {
      var from = dmode.from;
      dmode = null;
      if (id !== from) {
        var what = window.prompt("What passes along this arrow? (optional, e.g. 'saved comments')");
        if (what !== null) applySrc(DG.addArrow(src, from, id, what));
      }
      hint();
      return true;
    }
    if (id) dsel = { type: "node", id: id };
    else if (edge) dsel = { type: "edge", from: edge.from, to: edge.to };
    else if (cluster && cluster.id) {
      var gid = cluster.id.replace(/^dgsvg\d+-/, "");
      var at = src.search(new RegExp("subgraph\\s+" + gid.replace(/[^\w]/g, "") + "\\b"));
      if (at !== -1) {
        var lineEnd = src.indexOf("\n", at);
        startDraft({
          start: at,
          quote: src.slice(at, lineEnd === -1 ? src.length : lineEnd).trim(),
        });
      }
      return true;
    } else dsel = null;
    pinDiagram();
    hint();
    return true;
  }
  function diagramTool(tool, src) {
    var node = dsel && dsel.type === "node" ? dsel.id : null;
    var g = DG.parse(src);
    if (tool === "box") {
      var name = window.prompt("Name the box: one system, service or store (one responsibility)");
      if (!name || !name.trim()) return;
      var made = DG.addBox(src, name, node, "service");
      dsel = { type: "node", id: made.id };
      applySrc(made.src);
    } else if (tool === "arrow" && node) {
      dmode = { from: node };
      hint();
    } else if (tool === "group") {
      var label = window.prompt("Name the group (e.g. 'Hub' or 'Procore')");
      if (!label || !label.trim()) return;
      applySrc(DG.addGroup(src, label, node ? [node] : []).src);
    } else if (tool === "rename" && node) {
      var next = window.prompt("New name for the box", (g.nodes[node] || {}).label || "");
      if (next && next.trim()) applySrc(DG.rename(src, node, next));
    } else if (tool === "remove" && node) {
      if (
        window.confirm("Take out " + ((g.nodes[node] || {}).label || node) + " and its arrows?")
      ) {
        dsel = null;
        applySrc(DG.removeBox(src, node));
      }
    } else if (tool === "dir") {
      applySrc(DG.setDirection(src, g.direction === "LR" || g.direction === "RL" ? "TD" : "LR"));
    } else if (tool === "comment") {
      if (dsel && dsel.type === "node") startDraft(DG.nodeAnchor(src, dsel.id));
      else if (dsel && dsel.type === "edge") startDraft(DG.edgeAnchor(src, dsel.from, dsel.to));
    } else if (tool === "textcomment") {
      var ds = document.getElementById("dsrc");
      if (ds && ds.selectionEnd > ds.selectionStart)
        startDraft({
          start: ds.selectionStart,
          quote: ds.value.slice(ds.selectionStart, ds.selectionEnd),
        });
      else window.alert("Select words in the diagram text first.");
    }
  }

  function openThread(id) {
    focusThread = id;
    var c = commentById(id);
    if (c && c.tab !== active) {
      active = c.tab;
      render();
    } else renderColumn();
    document.querySelectorAll("mark.c").forEach(function (m) {
      m.classList.toggle("on", m.dataset.c === id);
    });
    pinDiagram();
    var card = document.querySelector('[data-thread="' + id + '"]');
    if (card && card.scrollIntoView) card.scrollIntoView({ block: "nearest" });
  }

  app.addEventListener("mousedown", function (e) {
    if (e.target.closest("#tools, #addc")) e.preventDefault();
  });
  app.addEventListener("click", function (e) {
    if (diagramClick(e)) return;
    var t = e.target.closest("button,a,mark.c,ins.sg,del.sg");
    if (!t) return;
    if (t.matches("mark.c")) {
      openThread(t.dataset.c);
      return;
    }
    if (t.matches("ins.sg,del.sg")) {
      var card = document.querySelector('[data-sug="' + t.dataset.s + '"]');
      if (card && card.scrollIntoView) card.scrollIntoView({ block: "nearest" });
      return;
    }
    if (t.dataset.tab) {
      flush();
      active = t.dataset.tab;
      delete unseen[active];
      draft = draft && draft.tab === active ? draft : null;
      render();
      return;
    }
    if (t.dataset.v) {
      openVersion(Number(t.dataset.v));
      return;
    }
    if (t.dataset.filter) {
      filter = t.dataset.filter;
      render();
      return;
    }
    if (t.dataset.goto) {
      view = null;
      error = "";
      showResolved = showResolved || !!(commentById(t.dataset.goto) || {}).resolved_at;
      openThread(t.dataset.goto);
      render();
      return;
    }
    if (t.dataset.cmd) {
      command(t.dataset.cmd);
      return;
    }
    if (t.id === "addc") {
      var d = selectionDraft();
      if (!d && hovered) {
        var c = document.getElementById("content");
        var text = plain(c);
        var r = document.createRange();
        r.selectNodeContents(hovered);
        var start = offsetIn(c, r.startContainer, r.startOffset);
        var whole = plain(hovered).replace(/\s+$/, "");
        if (start != null && whole.trim())
          d = {
            tab: active,
            quote: text.slice(start, start + whole.length),
            start: start,
            body: "",
          };
      }
      if (!d) return;
      draft = d;
      flush();
      renderColumn();
      var box = document.getElementById("draft");
      if (box) box.focus();
      t.hidden = true;
      return;
    }
    if (t.id === "nodraft") {
      draft = null;
      renderColumn();
      return;
    }
    if (t.id === "post" && draft) {
      draft.body = document.getElementById("draft").value;
      t.disabled = true;
      flush().then(function () {
        return post("/comments", {
          tab: draft.tab,
          quote: draft.quote,
          start: draft.start,
          body: draft.body,
        })
          .then(function (j) {
            notes.comments.push(j.comment);
            focusThread = j.comment.comment_id;
            draft = null;
            render();
          })
          .catch(function (err) {
            draft.error = err.message;
            renderColumn();
          });
      });
      return;
    }
    if (t.dataset.reply) {
      replying = t.dataset.reply;
      renderColumn();
      var rb = document.querySelector('.rbox[data-for="' + replying + '"]');
      if (rb) rb.focus();
      return;
    }
    if (t.dataset.cancel) {
      replying = null;
      renderColumn();
      return;
    }
    if (t.dataset.send) {
      var id = t.dataset.send;
      var area = document.querySelector('.rbox[data-for="' + id + '"]');
      var bodyText = area ? area.value : "";
      var s = suggestionById(id);
      t.disabled = true;
      (s
        ? post("/comments", { tab: s.tab, quote: s.quote, start: s.anchor_start, body: bodyText })
        : post("/comments", { parent: id, body: bodyText })
      )
        .then(function (j) {
          notes.comments.push(j.comment);
          var root = commentById(id);
          if (root) root.resolved_at = null;
          replying = null;
          renderColumn();
        })
        .catch(function (err) {
          t.disabled = false;
          window.alert(err.message);
        });
      return;
    }
    if (t.dataset.resolve || t.dataset.reopen) {
      var tid = t.dataset.resolve || t.dataset.reopen;
      post("/comments/" + tid, { action: t.dataset.resolve ? "resolve" : "reopen" })
        .then(function () {
          var c2 = commentById(tid);
          if (c2) c2.resolved_at = t.dataset.resolve ? new Date().toISOString() : null;
          if (editingNow()) renderColumn();
          else render();
        })
        .catch(function (err) {
          window.alert(err.message);
        });
      return;
    }
    if (t.dataset.accept || t.dataset.decline) {
      var sid = t.dataset.accept || t.dataset.decline;
      t.disabled = true;
      flush()
        .then(function () {
          return post("/suggestions/" + sid, { action: t.dataset.accept ? "accept" : "decline" });
        })
        .then(function (j) {
          var sg = suggestionById(sid);
          if (sg) {
            sg.status = j.status;
            if (j.version) sg.applied_version = j.version;
          }
          preview = null;
          error = "";
          if (document.activeElement) document.activeElement.blur();
          return refresh(true);
        })
        .catch(function (err) {
          error = err.message;
          t.disabled = false;
          if (preview) render();
          else window.alert(err.message);
        });
      return;
    }
    if (t.dataset.preview) {
      flush();
      preview = t.dataset.preview;
      error = "";
      render();
      window.scrollTo(0, 0);
      return;
    }
    if (t.id === "showres") {
      showResolved = !showResolved;
      render();
      return;
    }
    if (t.id === "opencount") {
      var col = document.getElementById("col");
      if (col && col.scrollIntoView) col.scrollIntoView({ block: "start" });
      return;
    }
    if (t.id === "ver") {
      flush();
      if (view) {
        view = null;
        render();
      } else openVersion(doc.version);
      return;
    }
    if (t.id === "back") {
      view = null;
      preview = null;
      error = "";
      render();
      return;
    }
    if (t.id === "close") {
      toast = null;
      render();
      return;
    }
    if (t.id === "what" && toast) {
      var tv = toast.version;
      toast = null;
      openVersion(tv);
      return;
    }
    if (t.id === "restore" && view && view.snap) {
      t.disabled = true;
      var n = view.snap.version;
      fetch(base + "/restore", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: JSON.stringify({ version: n }),
      })
        .then(function (r) {
          return r.json().then(function (j) {
            if (!r.ok) throw new Error((j && j.error) || "hub " + r.status);
            view = null;
            error = "";
            return refresh(true);
          });
        })
        .catch(function (err) {
          error = err.message;
          render();
        });
    }
  });
  if (EDIT) {
    app.addEventListener("input", function (e) {
      if (e.target.id === "content") schedule();
      if (e.target.id === "dsrc") {
        schedule();
        clearTimeout(dtimer);
        dtimer = setTimeout(redraw, 500);
      }
      if (e.target.id === "draft" && draft) draft.body = e.target.value;
    });
    app.addEventListener("change", function (e) {
      if (e.target.id === "dshape" && dsel && dsel.type === "node")
        applySrc(DG.setShape(currentSrc(), dsel.id, e.target.value));
    });
    app.addEventListener(
      "toggle",
      function (e) {
        if (e.target.id === "dsrcbox") srcOpen = e.target.open;
      },
      true,
    );
    app.addEventListener("dblclick", function (e) {
      var host = document.getElementById("dg");
      var g = host && host.contains(e.target) && e.target.closest("g.node");
      if (!g || !DG.flowchart(currentSrc())) return;
      dsel = { type: "node", id: nodeIdOf(g) };
      diagramTool("rename", currentSrc());
    });
    app.addEventListener("paste", function (e) {
      if (e.target.closest && e.target.closest("#content")) {
        e.preventDefault();
        var text = (e.clipboardData || window.clipboardData).getData("text/plain");
        document.execCommand("insertText", false, text);
      }
    });
    app.addEventListener("keydown", function (e) {
      if (e.target.id === "content" && e.key === "Escape") e.target.blur();
      if (e.key === "Escape" && dmode) {
        dmode = null;
        hint();
      }
      if (e.target.id === "draft" && e.key === "Enter" && (e.metaKey || e.ctrlKey))
        document.getElementById("post").click();
    });
    app.addEventListener(
      "focusout",
      function (e) {
        if (e.target.id === "content") {
          flush();
          setTimeout(placeTools, 0);
        }
        if (e.target.id === "dsrc") flush();
      },
      true,
    );
    app.addEventListener("mouseover", function (e) {
      var c = document.getElementById("content");
      if (!c || !c.contains(e.target)) return;
      var b = blockOf(e.target);
      if (b && b !== hovered) {
        hovered = b;
        placeFloat();
      }
    });
    document.addEventListener("selectionchange", function () {
      placeTools();
      placeFloat();
    });
    window.addEventListener("beforeunload", function (e) {
      if (dirty || save.pending) {
        flush();
        e.preventDefault();
      }
    });
  }

  function snapshot(n) {
    return fetch(base + "/versions/" + n).then(function (r) {
      if (!r.ok) throw new Error("hub " + r.status);
      return r.json();
    });
  }
  function openVersion(n) {
    error = "";
    view = view || {};
    return Promise.all([
      snapshot(n),
      n > 1
        ? snapshot(n - 1).catch(function () {
            return null;
          })
        : Promise.resolve(null),
    ])
      .then(function (r) {
        view = { snap: r[0], prev: r[1] };
        render();
      })
      .catch(function (e) {
        error = "Couldn't load version " + n + " (" + e.message + ")";
        render();
      });
  }
  function refresh(force) {
    return fetch(base)
      .then(function (r) {
        if (!r.ok) throw new Error("hub " + r.status);
        return r.json();
      })
      .then(function (a) {
        if (!a.tabs) return;
        var mine = doc.versions.filter(function (v) {
          return v.mine;
        }).length;
        if (a.version === doc.version && !force && !mine) return;
        var old = doc,
          flash = null;
        doc = { title: a.title, version: a.version, tabs: a.tabs, versions: a.versions || [] };
        var last = doc.versions[doc.versions.length - 1];
        var fromHere = old.version === a.version;
        for (var i = 0; i < doc.tabs.length; i++) {
          var t = doc.tabs[i],
            was = old.tabs.filter(function (o) {
              return o.key === t.key;
            })[0];
          if (!was || was.html !== t.html) {
            if (t.key === active) flash = blocks(was ? was.html : "");
            else unseen[t.key] = true;
          }
        }
        if (last && !fromHere && !(last.by === null && last.author === null)) {
          toast = {
            text: what(last) + " updated by " + who(last) + " at " + when(last.at),
            version: last.version,
          };
          if (last.change === "restored")
            toast.text =
              "Version " + last.restoredFrom + " restored by " + who(last) + " at " + when(last.at);
        }
        if (tabOf(doc.tabs, active).key !== active) active = (doc.tabs[0] || {}).key;
        if (EDIT && editingNow() && !view) {
          /* Never replace words being typed: only the version mark and the column change. */
          var ver = document.getElementById("ver");
          if (ver) ver.textContent = "v" + doc.version + " ▾";
          renderColumn();
          return;
        }
        render(view || fromHere ? null : flash);
      })
      .catch(function () {});
  }
  var poll = null;
  function startPoll() {
    if (!poll)
      poll = setInterval(function () {
        if (document.visibilityState === "visible") {
          refresh();
          loadNotes();
        }
      }, 15000);
  }
  function stopPoll() {
    if (poll) {
      clearInterval(poll);
      poll = null;
    }
  }
  if (window.EventSource) {
    var es = new EventSource(base + "/events");
    es.addEventListener("open", function () {
      live = true;
      stopPoll();
      refresh();
      loadNotes();
      if (!editingNow()) render();
    });
    es.addEventListener("version", function () {
      refresh();
      loadNotes();
    });
    es.addEventListener("notes", function () {
      loadNotes();
    });
    es.addEventListener("error", function () {
      if (live) {
        live = false;
        if (!editingNow()) render();
      }
      startPoll();
    });
  } else startPoll();
  /* The chat's doc panel (#237) holds the tab strip itself: it names the tab to show. */
  if (q.has("embed")) {
    document.body.classList.add("embed");
    window.addEventListener("message", function (e) {
      var d = e.data;
      if (e.source !== window.parent || !d || d.type !== "t3-doc:tab" || typeof d.key !== "string")
        return;
      if (tabOf(doc.tabs, d.key).key !== d.key) return;
      flush();
      active = d.key;
      delete unseen[active];
      render();
    });
  }
  render();
  loadNotes();
}
