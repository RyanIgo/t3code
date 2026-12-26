import { describe, expect, it } from "vite-plus/test";

import { needsList } from "./needs.mjs";
import { commandIn, plainAskGap } from "./plainAsks.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

const ON = { lessons217: true };
const run = (state, body, hubFlags = ON) =>
  changeItems(state, body, { at: "2026-12-26T10:00:00.000Z", by: "agent", id: "q1", hubFlags });
const withItem = () => {
  const made = run(emptyItems(), { op: "create", type: "fix", title: "Precon sign-in" });
  if (made.error) throw new Error(made.error);
  return made.state;
};
const ask = (fields) => ({
  op: "comment",
  item: 1,
  kind: "question",
  text: "Which machine should Precon sign in from?",
  options: ["Office PC: it signs in there", "Laptop: it signs in there"],
  rec: "Office PC",
  changes: "Where the nightly Precon sync runs",
  type: "question",
  ...fields,
});

describe("commandIn", () => {
  it.each([
    "mkdir -p ~/.ssh && chmod 700 ~/.ssh",
    "Paste ssh-ed25519 AAAAC3 into the box",
    "$ npm run dev",
    "Run `vp i` first",
    "Open /home/rigo/notes.txt",
    "Restart with --fresh-data",
    "sudo systemctl restart t3",
  ])("finds a command in %s", (text) => {
    expect(commandIn(text)).not.toBeNull();
  });

  it.each([
    "Ship the new search to everyone today?",
    "Approve: ships Release 6 tonight",
    "Keep it for you - only you see it until Friday",
    "Precon and Drawings both use https://precon.cfevans.com/jobs/12",
    "Node 24 or stay on 22?",
  ])("leaves plain words alone: %s", (text) => {
    expect(commandIn(text)).toBeNull();
  });
});

describe("plain-language asks (#217)", () => {
  it("refuses a question with a terminal command", () => {
    const result = run(withItem(), ask({ text: "Can you run mkdir -p ~/.ssh in WSL?" }));
    expect(result.error).toMatch(/plain words/);
  });

  it("refuses a command in a choice or in what it changes", () => {
    expect(
      run(withItem(), ask({ options: ["Run it: npm run sync", "Skip: no sync"] })).error,
    ).toBeTruthy();
    expect(run(withItem(), ask({ changes: "Whether ~/.ssh/config exists" })).error).toBeTruthy();
  });

  it("files the same question when the flag is off", () => {
    const result = run(withItem(), ask({ text: "Can you run mkdir -p ~/.ssh in WSL?" }), {});
    expect(result.error).toBeUndefined();
  });

  it("takes commands in setup steps only with why an agent can't", () => {
    const steps = [{ text: "Open a terminal and run sudo ssh-keygen" }];
    expect(run(withItem(), ask({ steps })).error).toMatch(/agent-cant/);
    const ok = run(
      withItem(),
      ask({ steps, agentCant: "It needs your own sign-in on your laptop" }),
    );
    expect(ok.error).toBeUndefined();
    const need = needsList(
      { t: ok.state },
      new Map(),
      Date.parse("2026-12-26T11:00:00Z"),
    ).needs.find((n) => n.question === "q1");
    expect(need?.background?.[0]).toBe(
      "Why you, not an agent: It needs your own sign-in on your laptop",
    );
  });

  it("checks a raised block and a rewritten question too", () => {
    const block = {
      op: "block",
      item: 1,
      kind: "stuck",
      text: "Paste the key from ~/.ssh/id_ed25519.pub",
    };
    expect(run(withItem(), block).error).toMatch(/plain words/);
    expect(plainAskGap({ op: "reask", text: "Run `git pull` on the ZBook?" })).toMatch(
      /backticked/,
    );
  });

  it("lets a status note through untouched", () => {
    const note = { op: "comment", item: 1, kind: "note", text: "Ran `vp i` && tests pass" };
    expect(run(withItem(), note).error).toBeUndefined();
  });
});
