// A diagram tab keeps its Mermaid text as the tab's HTML (`<pre class="mermaid">`), so comments and
// suggestions anchor to the Mermaid text itself and the doc tables need nothing new. Sent as source
// to the doc page (docPage.mjs): everything stays inside this one function.
export function diagramTools() {
  var ID = /[A-Za-z0-9_]/;
  // Longest opener first: "[(" before "[".
  var SHAPES = [
    ["[(", ")]"],
    ["([", "])"],
    ["[[", "]]"],
    ["((", "))"],
    ["[/", "/]"],
    ["{{", "}}"],
    ["[", "]"],
    ["(", ")"],
    ["{", "}"],
    [">", "]"],
  ];
  // The shapes the toolbar offers: architecture level, so no decision diamonds.
  var KINDS = {
    service: ["[", "]"],
    store: ["[(", ")]"],
    screen: ["(", ")"],
    outside: ["([", "])"],
  };
  var KEYWORDS =
    /^\s*(flowchart|graph|subgraph|end|direction|classDef|class|style|linkStyle|click|%%)\b/;

  function unescapeHtml(s) {
    return String(s)
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  /** The Mermaid text of a diagram tab's HTML, or null when the tab isn't a diagram. */
  function source(html) {
    var m = /^\s*<pre class="mermaid"[^>]*>([\s\S]*)<\/pre>\s*$/.exec(html || "");
    return m ? unescapeHtml(m[1]) : null;
  }
  function html(src) {
    return '<pre class="mermaid">' + escapeHtml(src) + "</pre>";
  }
  function flowchart(src) {
    return /^\s*(?:%%.*\n\s*)*(flowchart|graph)\b/.test(src);
  }

  function shapeAt(src, at) {
    for (var i = 0; i < SHAPES.length; i++) {
      var open = SHAPES[i][0];
      if (src.slice(at, at + open.length) !== open) continue;
      var close = SHAPES[i][1];
      var end = src.indexOf(close, at + open.length);
      var line = src.indexOf("\n", at);
      if (end === -1 || (line !== -1 && end > line)) return null;
      var raw = src.slice(at + open.length, end);
      var label = /^"[\s\S]*"$/.test(raw) ? raw.slice(1, -1) : raw;
      return { open: open, close: close, label: label, end: end + close.length };
    }
    return null;
  }
  function arrowAt(src, at) {
    var rest = src.slice(at, src.indexOf("\n", at) === -1 ? src.length : src.indexOf("\n", at));
    // "-- text -->" first: the plain form would read its "--" as a whole arrow.
    var m = /^(?:--|==|-\.)\s+([^\n]*?)\s+(?:-->|==>|\.->|---|===)/.exec(rest);
    if (m) return { length: m[0].length, label: m[1] };
    m = /^<?(?:-{2,}|={2,}|-\.+-)(?:>|[xo](?![A-Za-z0-9_]))?(?:\|([^|\n]*)\|)?/.exec(rest);
    return m ? { length: m[0].length, label: m[1] || "" } : null;
  }

  /**
   * The boxes and arrows of a flowchart: `nodes` by id (label, shape, where it is defined),
   * `mentions` (every place a box is named) and `edges` (with where their arrow sits).
   */
  function parse(src) {
    var nodes = {};
    var order = [];
    var mentions = [];
    var edges = [];
    var groups = [];
    var dir = /^\s*(?:flowchart|graph)\s+(TB|TD|BT|LR|RL)\b/m.exec(src);
    var at = 0;
    var lines = src.split("\n");
    for (var li = 0; li < lines.length; li++) {
      var line = lines[li];
      var base = at;
      at += line.length + 1;
      var sub = /^(\s*subgraph\s+)([A-Za-z0-9_]+)/.exec(line);
      if (sub) {
        groups.push({ id: sub[2], start: base, end: base + line.length });
        continue;
      }
      if (KEYWORDS.test(line) || !line.trim()) continue;
      var p = 0;
      var last = null;
      var pending = null;
      while (p < line.length) {
        var ch = line[p];
        if (/\s|;|&/.test(ch)) {
          p++;
          continue;
        }
        if (ID.test(ch)) {
          var q = p;
          while (q < line.length && ID.test(line[q])) q++;
          var id = line.slice(p, q);
          var r = q;
          while (line[r] === " ") r++;
          var shape = shapeAt(line, r);
          var end = shape ? shape.end : q;
          if (!nodes[id]) {
            nodes[id] = {
              id: id,
              label: id,
              open: null,
              close: null,
              start: base + p,
              end: base + q,
            };
            order.push(id);
          }
          if (shape && nodes[id].open === null) {
            nodes[id].label = shape.label;
            nodes[id].open = shape.open;
            nodes[id].close = shape.close;
            nodes[id].start = base + p;
            nodes[id].end = base + end;
          }
          mentions.push({ id: id, start: base + p, end: base + end });
          if (pending) {
            edges.push({
              from: pending.from,
              to: id,
              label: pending.label,
              start: pending.start,
              end: base + end,
              arrowStart: pending.arrowStart,
              arrowEnd: pending.arrowEnd,
            });
            pending = null;
          }
          last = { id: id, start: base + p };
          p = end;
          continue;
        }
        var arrow = arrowAt(line, p);
        if (arrow && last) {
          pending = {
            from: last.id,
            label: arrow.label,
            start: last.start,
            arrowStart: base + p,
            arrowEnd: base + p + arrow.length,
          };
          p += arrow.length;
          continue;
        }
        p++;
      }
    }
    return {
      direction: dir ? dir[1] : null,
      nodes: nodes,
      order: order,
      mentions: mentions,
      edges: edges,
      groups: groups,
    };
  }

  /** Where a comment on a box sits in the text: its definition ("hub[Hub server]"). */
  function nodeAnchor(src, id) {
    var n = parse(src).nodes[id];
    return n ? { start: n.start, quote: src.slice(n.start, n.end) } : null;
  }
  /** Where a comment on an arrow sits: the line that draws it. */
  function edgeAnchor(src, from, to) {
    var edges = parse(src).edges;
    for (var i = 0; i < edges.length; i++) {
      var e = edges[i];
      if (e.from !== from || e.to !== to) continue;
      var lineStart = src.lastIndexOf("\n", e.arrowStart - 1) + 1;
      var lineEnd = src.indexOf("\n", e.arrowStart);
      if (lineEnd === -1) lineEnd = src.length;
      var line = src.slice(lineStart, lineEnd);
      var lead = line.length - line.replace(/^\s+/, "").length;
      var quote = line.trim();
      return { start: lineStart + lead, quote: quote };
    }
    return null;
  }
  /**
   * What a comment or suggestion on the words at `start`..`end` is pinned to in the drawing: the
   * arrows whose arrow it covers, else the boxes it names.
   */
  function pins(src, start, end) {
    var g = parse(src);
    var edges = g.edges.filter(function (e) {
      return e.arrowStart >= start && e.arrowEnd <= end;
    });
    if (edges.length)
      return {
        nodes: [],
        edges: edges.map(function (e) {
          return [e.from, e.to];
        }),
      };
    var ids = [];
    g.mentions.forEach(function (m) {
      if (m.start < end && m.end > start && ids.indexOf(m.id) === -1) ids.push(m.id);
    });
    if (!ids.length)
      g.groups.forEach(function (gr) {
        if (gr.start < end && gr.end > start) ids.push(gr.id);
      });
    return { nodes: ids, edges: [] };
  }

  function cleanLabel(label) {
    var s = String(label || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
    return /[[\](){}<>|"#;&]/.test(s) ? '"' + s.replace(/"/g, "#quot;") + '"' : s;
  }
  function slug(src, label) {
    var base =
      String(label || "box")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 24) || "box";
    if (/^\d/.test(base)) base = "n" + base;
    // Mermaid reserves "end" (and words starting "o"/"x" after an arrow read as arrow heads).
    if (/^(end|graph|flowchart|subgraph|style|class|click)$/.test(base) || /^[ox]/.test(base))
      base = "b_" + base;
    var g = parse(src);
    var id = base;
    for (var n = 2; g.nodes[id] || groupIds(g).indexOf(id) !== -1; n++) id = base + "_" + n;
    return id;
  }
  function groupIds(g) {
    return g.groups.map(function (gr) {
      return gr.id;
    });
  }
  function append(src, lines) {
    var body = src.replace(/\s+$/, "");
    return (
      body +
      "\n" +
      lines
        .map(function (l) {
          return "    " + l;
        })
        .join("\n") +
      "\n"
    );
  }
  /** A new box, joined by an arrow from `fromId` when one is picked. Returns { src, id }. */
  function addBox(src, label, fromId, kind) {
    var id = slug(src, label);
    var shape = KINDS[kind] || KINDS.service;
    var node = id + shape[0] + cleanLabel(label) + shape[1];
    return {
      id: id,
      src: append(src, [fromId && parse(src).nodes[fromId] ? fromId + " --> " + node : node]),
    };
  }
  function addArrow(src, from, to, label) {
    var text = String(label || "")
      .replace(/[|\n]/g, " ")
      .trim()
      .slice(0, 60);
    return append(src, [from + (text ? " -->|" + text + "| " : " --> ") + to]);
  }
  function setShape(src, id, kind) {
    var n = parse(src).nodes[id];
    var shape = KINDS[kind];
    if (!n || !shape) return src;
    var def = id + shape[0] + cleanLabel(n.label) + shape[1];
    return src.slice(0, n.start) + def + src.slice(n.end);
  }
  function kindOf(node) {
    for (var k in KINDS) if (node && KINDS[k][0] === node.open) return k;
    return node && node.open ? "other" : "service";
  }
  function rename(src, id, label) {
    var n = parse(src).nodes[id];
    if (!n || !String(label || "").trim()) return src;
    var open = n.open || "[";
    var close = n.close || "]";
    return src.slice(0, n.start) + id + open + cleanLabel(label) + close + src.slice(n.end);
  }
  /** The box and every line that names it taken out. */
  function removeBox(src, id) {
    var g = parse(src);
    if (!g.nodes[id]) return src;
    var drop = {};
    g.mentions.forEach(function (m) {
      if (m.id === id) drop[src.lastIndexOf("\n", m.start - 1) + 1] = true;
    });
    var out = [];
    var at = 0;
    src.split("\n").forEach(function (line) {
      if (!drop[at]) out.push(line);
      at += line.length + 1;
    });
    return out.join("\n");
  }
  function setDirection(src, dir) {
    return src.replace(
      /^(\s*(?:flowchart|graph))(?:[ \t]+(?:TB|TD|BT|LR|RL))?[ \t]*$/m,
      "$1 " + dir,
    );
  }
  /** A group (a subgraph) around the picked boxes. */
  function addGroup(src, label, ids) {
    var id = slug(src, label);
    var lines = ["subgraph " + id + " [" + cleanLabel(label) + "]"];
    (ids || []).forEach(function (n) {
      lines.push("    " + n);
    });
    lines.push("end");
    return { id: id, src: append(src, lines) };
  }

  return {
    KINDS: KINDS,
    source: source,
    html: html,
    flowchart: flowchart,
    parse: parse,
    nodeAnchor: nodeAnchor,
    edgeAnchor: edgeAnchor,
    pins: pins,
    addBox: addBox,
    addArrow: addArrow,
    setShape: setShape,
    kindOf: kindOf,
    rename: rename,
    removeBox: removeBox,
    setDirection: setDirection,
    addGroup: addGroup,
  };
}

/** The diagrams a new Diagram tab can start from: architecture level, one responsibility a box. */
export const DIAGRAM_STARTERS = [
  {
    key: "blank",
    title: "Blank",
    src: "flowchart LR\n    first[First system] -->|what it sends| second[Second system]\n",
  },
  {
    key: "backend",
    title: "Back-end flow",
    src: [
      "flowchart LR",
      "    page([Doc page]) -->|comments, edits| hub[Hub server]",
      "    hub -->|docs, versions, comments| db[(Postgres)]",
      "    hub -->|one message per comment| chat[Agent's chat]",
      "    chat --> agent[Agent]",
      "    agent -->|replies, suggestions| hub",
      "    hub -->|live updates| page",
      "",
    ].join("\n"),
  },
  {
    key: "frontend",
    title: "Front-end flow",
    src: [
      "flowchart LR",
      "    rigo([Rigo]) -->|picks a tab| panel(Chat doc panel)",
      "    panel -->|shows| page(Doc page)",
      "    page -->|draws diagrams with| mermaid[Mermaid, from the hub]",
      "    page -->|reads and saves tabs| api[Hub docs API]",
      "    page -->|comments and suggestions| column(Comment column)",
      "",
    ].join("\n"),
  },
];
