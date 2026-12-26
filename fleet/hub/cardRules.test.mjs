// Test cards open the exact screen and carry their check (cardRules.mjs): what is refused with the
// hub flag on, what must still be allowed, and that an older tool's card is taken while it is off.
import { describe, expect, it } from "vite-plus/test";

import { generalLink, OLD_TOOL } from "./cardRules.mjs";
import { hubFlags } from "./hubFlags.mjs";
import { reviewRows } from "./reviewQueue.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

const HOST = "https://rigo-hp-envy-te01-3xxx.tail0392d7.ts.net:8740";
const SCREEN = `${HOST}/hub/items?thread=dev&item=1`;
const OTHER_APP = "https://rigo-hp-envy-te01-3xxx.tail0392d7.ts.net:5293";
const PICTURE = `${"a".repeat(24)}.png`;
const PICTURE_2 = `${"b".repeat(24)}.png`;

let n = 0;
const ctx = (rules, extra = {}) => ({
  at: `2026-12-16T10:00:${String(n).padStart(2, "0")}Z`,
  by: "agent",
  id: `card${++n}`,
  hubFlags: { cardRules: rules },
  ...extra,
});
const start = () => {
  const made = changeItems(
    emptyItems(),
    { op: "create", title: "Rotate sheets" },
    ctx(false),
  ).state;
  // A review comes after the agent's own proof (reviewRules.mjs).
  const proof = { op: "comment", item: 1, kind: "proof", level: "e2e", text: "Rotated A-101" };
  return changeItems(made, { ...proof, images: [PICTURE] }, ctx(false)).state;
};
const checked = (url = SCREEN, see = ["Rotate sheet A-101"]) => ({
  check: { url, see },
  images: [PICTURE],
});
const card = (extra) => ({
  op: "comment",
  item: 1,
  kind: "test",
  text: "Rotate sheet A-101",
  judge: "Whether the rotated sheet reads clearly",
  build: "a1b2c3d",
  preview: SCREEN,
  ...extra,
});
const post = (extra, rules = true, more = {}) =>
  changeItems(start(), card(extra), ctx(rules, more));

describe("general links", () => {
  it.each([
    `${OTHER_APP}`,
    `${OTHER_APP}/`,
    `${OTHER_APP}/#/`,
    `${OTHER_APP}/?`,
    `${HOST}/hub`,
    `${HOST}/hub/overview`,
    `${HOST}/hub/overview/`,
    `${HOST}/hub/repos`,
    `${HOST}/hub/items`,
    `${HOST}/hub/items?item=4`,
    `${HOST}/repos/t3code`,
    `${HOST}/repos/t3code/items`,
    "http://localhost:5740/repos/t3code/items/",
  ])("refuses %s", (url) => {
    expect(post({ preview: url, ...checked(url) }).error).toMatch(/opens the exact screen/);
  });

  it.each([
    SCREEN,
    `${HOST}/hub/items?thread=dev`,
    `${HOST}/repos/t3code/items/187`,
    `${HOST}/repos/t3code/tickets/9`,
    `${HOST}/hub/overview?open=items&thread=dev`,
    `${OTHER_APP}/jobs/42`,
    `${OTHER_APP}/?job=42`,
    `${OTHER_APP}/#/jobs/42`,
    // The same addresses on an app that isn't the fleet's are that app's own screens.
    `${OTHER_APP}/repos/acme`,
    `${OTHER_APP}/hub/overview`,
  ])("allows %s", (url) => {
    expect(generalLink(url)).toBeNull();
    expect(post({ preview: url, ...checked(url) }).error).toBeUndefined();
  });

  it("knows the live hub's list pages (a card after its deploy)", () => {
    expect(generalLink("https://t3-hub.tail0392d7.ts.net/hub/overview")).toMatch(/list page/);
  });

  it("knows the fleet app by the chat's repo when its port says nothing", () => {
    const url = `${OTHER_APP}/hub/overview`;
    expect(generalLink(url, { repo: "cfevans/t3code" })).toMatch(/list page/);
    expect(post({ preview: url, ...checked(url) }, true, { repo: "RyanIgo/t3code" }).error).toMatch(
      /list page/,
    );
  });

  it("takes a general page with --screen's reason, kept on the card", () => {
    const url = `${HOST}/hub/overview`;
    const { comment, error } = post({
      preview: url,
      ...checked(url),
      screen: "Home itself changed",
    });
    expect(error).toBeUndefined();
    expect(comment.screen).toBe("Home itself changed");
  });
});

describe("a localhost link", () => {
  const local = "http://localhost:5293/jobs/42";
  it("is refused for the phone, on every loopback name", () => {
    for (const url of [local, "http://127.0.0.1:5293/jobs/42", "http://[::1]:5293/jobs/42"])
      expect(post({ preview: url, where: "phone", ...checked(url) }).error).toMatch(
        /phone can't open a localhost link/,
      );
  });
  it("is allowed at a computer, and a shared address on the phone", () => {
    expect(post({ preview: local, where: "computer", ...checked(local) }).error).toBeUndefined();
    expect(post({ where: "phone", ...checked() }).error).toBeUndefined();
  });
});

describe("the check record", () => {
  it("refuses a card with neither a check nor a reason, naming both ways", () => {
    expect(post({}).error).toMatch(/--see .* or --unchecked/);
  });
  it("keeps what was seen, when, and the picture", () => {
    const { comment } = post(checked());
    expect(comment).toMatchObject({
      check: { at: comment.at, see: ["Rotate sheet A-101"], phone: false },
      images: [PICTURE],
    });
    expect(comment.unchecked).toBeUndefined();
  });
  it("takes an unchecked card with its reason, and never calls it checked", () => {
    const { comment } = post({ unchecked: "Excel add-in" });
    expect(comment.unchecked).toBe("Excel add-in");
    expect(comment.check).toBeUndefined();
  });
  it("keeps where the link ends, on the card's own host and never a general page", () => {
    const link = `${OTHER_APP}/jobs?open=7`;
    const at = (lands, more = {}) => {
      const sent = checked(link);
      return post({ preview: link, ...sent, check: { ...sent.check, lands }, ...more }, false);
    };
    expect(at(`${OTHER_APP}/jobs`).comment.check.lands).toBe(`${OTHER_APP}/jobs`);
    expect(post(checked()).comment.check.lands).toBeUndefined();
    expect(at(`${HOST}/jobs`).error).toMatch(/own host/);
    expect(at("/jobs").error).toMatch(/full address/);
    expect(at(`${OTHER_APP}/`).error).toMatch(/front page/);
    expect(at(`${OTHER_APP}/`, { screen: "Home changed" }).error).toBeUndefined();
  });
  it.each([false, true])("refuses a false claim of a check (rules on: %s)", (rules) => {
    expect(post({ check: { url: SCREEN, see: ["Rotate"] } }, rules).error).toMatch(/picture/);
    expect(post(checked(SCREEN, []), rules).error).toMatch(/1 to 10 texts/);
    expect(post(checked(SCREEN, ["A-1"]), rules).error).toMatch(/at least 4/);
    expect(post(checked(`${HOST}/other`), rules).error).toMatch(/another link/);
    expect(post({ ...checked(), unchecked: "no" }, rules).error).toMatch(/never both/);
  });
});

describe("with the hub flag off", () => {
  it("still refuses a general or phone localhost link from the tool that opens pages", () => {
    const general = `${HOST}/hub/overview`;
    const local = "http://localhost:5293/jobs/42";
    for (const sent of [checked, () => ({ unchecked: "Excel add-in" })]) {
      expect(post({ preview: general, ...sent(general) }, false).error).toMatch(/exact screen/);
      expect(post({ preview: local, where: "phone", ...sent(local) }, false).error).toMatch(
        /phone can't open a localhost link/,
      );
      expect(post({ ...sent(SCREEN), where: "phone" }, false).error).toBeUndefined();
    }
  });
  it("still refuses them when that tool replaces an older card", () => {
    const first = post({}, false);
    const general = `${HOST}/hub/overview`;
    const body = { op: "replace-test", item: 1, test: first.comment.id, preview: general };
    expect(changeItems(first.state, { ...body, ...checked(general) }, ctx(false)).error).toMatch(
      /exact screen/,
    );
  });
  it("takes an older tool's card as before, labelled as not checked", () => {
    const { comment, error } = post({ preview: `${HOST}/hub/overview`, where: "phone" }, false);
    expect(error).toBeUndefined();
    expect(comment.unchecked).toBe(OLD_TOOL);
  });
  it("is off on live, and stays off when the item's own flag ships", () => {
    const flags = { flags: { aa01bc03123c: { stage: "everyone" } } };
    expect(hubFlags({ environment: "live", flags }).cardRules).toBe(false);
    expect(hubFlags({ environment: "preview", flags }).cardRules).toBe(true);
  });
});

describe("replacing a card", () => {
  const replace = (state, test, extra, rules = true) =>
    changeItems(state, { op: "replace-test", item: 1, test, ...extra }, ctx(rules));

  it("puts the new check and picture on the card and keeps the old ones in its history", () => {
    const first = post(checked());
    const { comment } = replace(first.state, first.comment.id, {
      text: "Rotate sheet A-102",
      check: { url: SCREEN, see: ["Rotate sheet A-102"] },
      images: [PICTURE_2],
      where: "phone",
    });
    expect(comment).toMatchObject({
      images: [PICTURE_2],
      where: "phone",
      check: { see: ["Rotate sheet A-102"] },
      history: [{ images: [PICTURE], check: { see: ["Rotate sheet A-101"] } }],
    });
  });

  it("never carries an older card's picture into a new check", () => {
    const first = post({ images: [PICTURE] }, false);
    const check = { url: SCREEN, see: ["Rotate sheet A-101"] };
    expect(replace(first.state, first.comment.id, { check }, false).error).toMatch(/picture/);
  });

  it("needs a new check with the rules on", () => {
    const first = post(checked());
    expect(replace(first.state, first.comment.id, { text: "Other words" }).error).toMatch(/--see/);
  });

  it("drops the old check and picture when an older tool replaces it", () => {
    const first = post(checked());
    const { comment } = replace(first.state, first.comment.id, { build: "b2c3d4e" }, false);
    expect(comment.check).toBeUndefined();
    expect(comment.images).toEqual([]);
    expect(comment.unchecked).toBe(OLD_TOOL);
  });
});

describe("a card on the live app", () => {
  const LIVE = "https://t3-hub.tail0392d7.ts.net/hub/items?thread=dev&item=1";
  const deployed = () => ({
    ...start(),
    batches: [{ number: 1, status: "used", items: [1] }],
  });
  const live = (state) => reviewRows({ dev: state }, new Map())[0].live;
  it("is told apart from one on the preview, also after a replacement moves it", () => {
    const first = changeItems(deployed(), card({ preview: LIVE, ...checked(LIVE) }), ctx(true));
    expect(first.error).toBeUndefined();
    expect(live(first.state)).toBe(true);
    const move = (state, url) =>
      changeItems(
        state,
        { op: "replace-test", item: 1, test: first.comment.id, preview: url, ...checked(url) },
        ctx(true),
      ).state;
    const preview = move(first.state, SCREEN);
    expect(live(preview)).toBe(false);
    expect(live(move(preview, LIVE))).toBe(true);
  });
});

it("the review queue carries the picture and the check", () => {
  const { state } = post(checked());
  const [row] = reviewRows({ dev: state }, new Map());
  expect(row).toMatchObject({ images: [PICTURE], unchecked: null, live: false });
  expect(row.checkedAt).toMatch(/^2026-12-16T/);
});
