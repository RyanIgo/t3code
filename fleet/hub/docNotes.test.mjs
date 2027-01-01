// Comments and suggestions sit on words in a tab and are found again after edits; accepting
// a suggestion changes only those words; the chat's messages say what happened in plain words.
import { describe, expect, it } from "vite-plus/test";

import {
  acceptedHtml,
  anchorOn,
  cleanComment,
  commentNotice,
  displayName,
  editNotice,
  htmlText,
  locate,
  replaceText,
} from "./docNotes.mjs";
import { wordDiff } from "./livingDocs.mjs";

describe("htmlText", () => {
  it("reads a tab as textContent does: tags out, entities decoded", () => {
    expect(
      htmlText("<h2>Scope</h2>\n<p>Tom &amp; Jerry &lt;3&nbsp;<b>bold</b></p><!-- x -->"),
    ).toBe("Scope\nTom & Jerry <3 bold");
  });
});

describe("locate", () => {
  it("finds the occurrence nearest where the words were", () => {
    const text = "one two one two one";
    expect(locate(text, "one", 9)).toBe(8);
    expect(locate(text, "one", null)).toBe(0);
    expect(locate(text, "three", 3)).toBe(-1);
  });
});

describe("replaceText", () => {
  it("replaces words inside one text run, keeping the tags", () => {
    const html = "<p>Ship <b>on Friday</b> please</p>";
    const at = htmlText(html).indexOf("Friday");
    expect(replaceText(html, at, at + 6, "Monday")).toBe("<p>Ship <b>on Monday</b> please</p>");
  });
  it("puts the new words in the first run of a range across tags", () => {
    const html = "<p>a <b>bold</b> end</p>";
    expect(replaceText(html, 0, 6, "x & y")).toBe("<p>x &amp; y<b></b> end</p>");
  });
  it("escapes what it writes and keeps entities around it", () => {
    const html = "<p>A &amp; B</p>";
    expect(replaceText(html, 4, 5, "<C>")).toBe("<p>A &amp; &lt;C&gt;</p>");
  });
  it("inserts at an empty range", () => {
    expect(replaceText("<p>ab</p>", 1, 1, "X")).toBe("<p>aXb</p>");
  });
});

describe("anchorOn", () => {
  const text = "Done when the agents run a week. The agents ask Rigo.";
  it("takes the range when the words are there", () => {
    expect(anchorOn(text, { quote: "agents run", start: 14 })).toEqual({
      start: 14,
      end: 24,
      quote: "agents run",
    });
  });
  it("finds moved words near the old place", () => {
    expect(anchorOn(text, { quote: "agents ask", start: 2 }).start).toBe(37);
  });
  it("refuses words that aren't there, or appear twice without a place", () => {
    expect(anchorOn(text, { quote: "nope" }).error).toMatch(/isn't in that tab/);
    expect(anchorOn(text, { quote: "agents" }).error).toMatch(/more than once/);
    expect(anchorOn(text, { quote: " " }).error).toMatch(/which words/);
  });
});

describe("cleanComment", () => {
  it("needs text and keeps only a real thread id", () => {
    expect(cleanComment({ body: "  " }).error).toBeTruthy();
    expect(cleanComment({ body: "Hi", parent: "abc" })).toEqual({
      body: "Hi",
      parent: null,
      author: null,
    });
    expect(cleanComment({ body: "Hi", parent: "0123456789ab", author: "Dev" }).parent).toBe(
      "0123456789ab",
    );
  });
});

describe("acceptedHtml", () => {
  it("changes only the suggested words, found again after the text moved", () => {
    const html = "<p>New first line.</p><p>names <b>today's focus</b></p>";
    const made = acceptedHtml(html, {
      channel: "agent",
      quote: "today's focus",
      replacement: "today's focus and overnight failures",
      anchor_start: 6,
    });
    expect(made.html).toBe(
      "<p>New first line.</p><p>names <b>today's focus and overnight failures</b></p>",
    );
  });
  it("refuses when the words were edited away", () => {
    expect(
      acceptedHtml("<p>other</p>", {
        channel: "agent",
        quote: "gone",
        replacement: "x",
        anchor_start: 0,
      }).error,
    ).toMatch(/edited since/);
  });
  it("a whole-tab suggestion becomes the tab", () => {
    expect(
      acceptedHtml("<p>old</p>", {
        channel: "tab",
        quote: "old",
        replacement: "<p>new</p>",
        anchor_start: 0,
      }),
    ).toEqual({ html: "<p>new</p>" });
  });
});

describe("the chat's messages", () => {
  const doc = { id: "abcdef123456", title: "Charter #226" };
  it("names who commented, on which words, and how to answer", () => {
    const text = commentNotice(doc, "Plan", {
      comment_id: "0123456789ab",
      parent_id: null,
      quote: "today's focus",
      body: "Add the overnight failures here too.",
      by: "rigo@cfevans.com",
      author: null,
    });
    expect(text).toContain('[Hub] Rigo commented on "Charter #226" › Plan, on "today\'s focus":');
    expect(text).toContain("Add the overnight failures here too.");
    expect(text).toContain("comment abcdef123456 --reply 0123456789ab");
    expect(text).toContain("suggest abcdef123456");
  });
  it("a reply quotes its thread's words", () => {
    const text = commentNotice(
      doc,
      "Plan",
      {
        comment_id: "111111111111",
        parent_id: "0123456789ab",
        quote: null,
        body: "ok",
        by: "rigo@x",
        author: null,
      },
      { quote: "the words" },
    );
    expect(text).toContain('replied on "Charter #226" › Plan, on "the words"');
    expect(text).toContain("--reply 0123456789ab");
  });
  it("a comment on a diagram says its words are Mermaid and how to read it", () => {
    const comment = {
      comment_id: "0123456789ab",
      parent_id: null,
      quote: "hub[Hub server]",
      body: "Split this box.",
      by: "rigo@x",
      author: null,
    };
    const text = commentNotice(doc, "Back-end flow", comment, null, { diagram: true });
    expect(text).toContain("its words are Mermaid text");
    expect(text).toContain("read abcdef123456 --tab <tab>");
    expect(commentNotice(doc, "Plan", comment)).not.toContain("Mermaid");
  });
  it("one editing session lists what changed in each tab", () => {
    const text = editNotice(
      doc,
      {
        by: "rigo@cfevans.com",
        from: 9,
        to: 12,
        tabs: [
          {
            title: "Charter",
            before: "<p>in the loop at every release</p>",
            after: "<p>in the loop on every release</p>",
          },
        ],
      },
      wordDiff,
    );
    expect(text).toContain('[Hub] Rigo edited "Charter #226" (v9 → v12):');
    expect(text).toContain('- Charter: −"at"  +"on"');
  });
  it("names people by their sign-in's first part, agents by their name", () => {
    expect(displayName(null, "rigo@cfevans.com")).toBe("Rigo");
    expect(displayName("Dev thread", "rigo@cfevans.com")).toBe("Dev thread");
  });
});
