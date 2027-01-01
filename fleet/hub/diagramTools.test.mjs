// A diagram tab's Mermaid text: read back from the tab, pinned comments find their box or arrow,
// and the editor's buttons change only the lines they mean to.
import { describe, expect, it } from "vite-plus/test";

import { acceptedHtml, anchorOn, htmlText } from "./docNotes.mjs";
import { DIAGRAM_STARTERS, diagramTools } from "./diagramTools.mjs";

const DG = diagramTools();
const SRC = [
  "flowchart LR",
  "    page([Doc page]) -->|comments, edits| hub[Hub server]",
  "    hub -->|docs| db[(Postgres)]",
  "    hub -- one message --> chat[Agent's chat]",
  "    chat --> agent",
  "",
].join("\n");

describe("diagram tabs", () => {
  it("keeps the Mermaid text as the tab's text, so comments anchor to it", () => {
    const html = DG.html('flowchart LR\n  a["A & <b>"] --> b');
    expect(html.startsWith('<pre class="mermaid">')).toBe(true);
    expect(htmlText(html)).toBe('flowchart LR\n  a["A & <b>"] --> b');
    expect(DG.source(html)).toBe('flowchart LR\n  a["A & <b>"] --> b');
    expect(DG.source("<p>not a diagram</p>")).toBeNull();
  });

  it("applies a suggestion on the text and it stays a diagram", () => {
    const html = DG.html(SRC);
    const words = "db[(Postgres)]";
    const anchor = anchorOn(htmlText(html), { quote: words });
    const next = acceptedHtml(html, {
      channel: "agent",
      quote: words,
      replacement: "db[(Hub database)]",
      anchor_start: anchor.start,
    });
    expect(DG.source(next.html)).toBe(SRC.replace("Postgres", "Hub database"));
  });

  it("reads boxes, their shapes and the arrows between them", () => {
    const g = DG.parse(SRC);
    expect(g.direction).toBe("LR");
    expect(g.order).toEqual(["page", "hub", "db", "chat", "agent"]);
    expect(g.nodes.db).toMatchObject({ label: "Postgres", open: "[(" });
    expect(g.nodes.agent).toMatchObject({ label: "agent", open: null });
    expect(g.edges.map((e) => [e.from, e.to, e.label])).toEqual([
      ["page", "hub", "comments, edits"],
      ["hub", "db", "docs"],
      ["hub", "chat", "one message"],
      ["chat", "agent", ""],
    ]);
  });

  it("pins a comment on a box to its definition and finds the box again", () => {
    const at = DG.nodeAnchor(SRC, "hub");
    expect(at.quote).toBe("hub[Hub server]");
    expect(SRC.slice(at.start, at.start + at.quote.length)).toBe(at.quote);
    expect(DG.pins(SRC, at.start, at.start + at.quote.length)).toEqual({
      nodes: ["hub"],
      edges: [],
    });
  });

  it("pins a comment on an arrow to its line and finds the arrow again", () => {
    const at = DG.edgeAnchor(SRC, "hub", "db");
    expect(at.quote).toBe("hub -->|docs| db[(Postgres)]");
    expect(DG.pins(SRC, at.start, at.start + at.quote.length)).toEqual({
      nodes: [],
      edges: [["hub", "db"]],
    });
  });

  it("adds a box joined from the picked one, with a fresh id", () => {
    const one = DG.addBox(SRC, "Hub server", "agent", "service");
    expect(one.id).toBe("hub_server");
    expect(one.src.endsWith("    agent --> hub_server[Hub server]\n")).toBe(true);
    const store = DG.addBox(one.src, "Hub server", null, "store");
    expect(store.id).toBe("hub_server_2");
    expect(store.src).toContain("hub_server_2[(Hub server)]");
    expect(DG.addBox(SRC, "end", null).id).toBe("b_end");
    expect(DG.addBox(SRC, "Orders (v2)", null).src).toContain('orders_v2["Orders (v2)"]');
  });

  it("adds arrows, changes shapes, renames, removes, groups and turns", () => {
    expect(DG.addArrow(SRC, "agent", "db", "reads | writes")).toContain(
      "    agent -->|reads   writes| db\n",
    );
    const store = DG.setShape(SRC, "hub", "store");
    expect(DG.parse(store).nodes.hub).toMatchObject({ open: "[(", label: "Hub server" });
    expect(DG.kindOf(DG.parse(store).nodes.hub)).toBe("store");
    expect(DG.setShape(SRC, "agent", "outside")).toContain("chat --> agent([agent])");
    expect(DG.rename(SRC, "db", "Hub database")).toContain("db[(Hub database)]");
    const gone = DG.removeBox(SRC, "chat");
    expect(gone).not.toContain("chat");
    expect(gone).toContain("hub -->|docs| db[(Postgres)]");
    expect(DG.addGroup(SRC, "Hub", ["hub", "db"]).src).toContain(
      "    subgraph hub_2 [Hub]\n        hub\n        db\n    end\n",
    );
    expect(DG.setDirection(SRC, "TD").startsWith("flowchart TD\n")).toBe(true);
    expect(DG.setDirection("graph\n a-->b", "LR").startsWith("graph LR\n")).toBe(true);
  });

  it("starts from architecture-level starters that parse", () => {
    for (const starter of DIAGRAM_STARTERS) {
      const g = DG.parse(starter.src);
      expect(DG.flowchart(starter.src)).toBe(true);
      expect(g.edges.length).toBeGreaterThan(0);
      expect(g.order.length).toBeLessThanOrEqual(12);
    }
  });
});
