// Allow / Decline asks: an op an agent may run only with Rigo's OK reaches
// him as a decision he can make from the entry alone: the repo's item it is about (linked), what
// the agent wants to do and why, why it needs his OK, what Allow and Decline each do, the agent's
// pick and what it changes. And any question that names a page, artifact, PR or commit links it.

import { describeOp } from "./whoMay.mjs";

const clip = (text, max = 300) =>
  typeof text === "string" ? text.replace(/\s+/g, " ").trim().slice(0, max) : "";

// A commit sha on its own (not part of an id like a UUID, nor a release flag's id: "flag <id>"),
// with a digit and a letter so a plain word or number isn't one.
const SHA = /(?<![\w-])(?<!\bflags?\s+(?:id\s+)?#?)[0-9a-f]{7,40}(?![\w-])/gi;
const URLS = /https?:\/\/\S+/gi;
// A hub page (/a/<id>) or a claude.ai artifact: what a page, mockup or alignment link must be.
const PAGE_LINK = /https?:\/\/\S*(\/a\/[\w-]+|claude\.ai\/\S*artifacts?\/)/i;
const PR_LINK = /^https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/i;
const COMMIT_LINK = /^https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/commits?\/[0-9a-f]{7,40}/i;
// Things named without an id: any link of the right kind opens them.
const KINDS = [
  ["an alignment page", /\balignment\b/i, PAGE_LINK, "its hub page (…/a/<id>)"],
  ["a mockup", /\bmock-?ups?\b/i, PAGE_LINK, "its hub page (…/a/<id>)"],
  ["an artifact", /\bartifacts?\b/i, PAGE_LINK, "its hub page (…/a/<id>) or artifact link"],
  // A page meant to be opened and reviewed; app screens ("Work Items page", "hub pages") aren't.
  [
    "a page",
    /\b(?:review|hub|published|this|that)\s+page\b/i,
    PAGE_LINK,
    "its hub page (…/a/<id>)",
  ],
  ["a PR", /\b(PRs?|pull requests?)\b/, PR_LINK, "its GitHub PR link (…/pull/<n>)"],
  ["a commit", /\bcommits?\b/i, COMMIT_LINK, "its GitHub commit link (…/commit/<sha>)"],
];
// Things named by number: each needs the link to that very one.
// A noun then one number or a list of them: every number in the list counts.
const list = (hash) => String.raw`(${hash}\d+(?:\s*(?:,|&|\/|and|or)\s*${hash}\d+)*)\b`;
const NUMBERED = [
  ["PR", new RegExp(String.raw`\b(?:PRs?|pull requests?)\s*${list("#?")}`, "gi"), "pull"],
  ["issue", new RegExp(String.raw`\bissues?\s*${list("#")}`, "gi"), "issues"],
];
const PR_NUMBERED = /\b(?:PRs?|pull requests?)\s*#?\d+\b/i;
const ITEM_REF = new RegExp(String.raw`\b(?:work\s+)?items?\s*${list("#")}`, "gi");
/** Every number a list match names. */
const numbersOf = (prose, pattern) => [
  ...new Set([...prose.matchAll(pattern)].flatMap((match) => match[1].match(/\d+/g) ?? [])),
];

// Hex-looking words that are not commits: the SSH key type in a key's description.
const NOT_SHAS = new Set(["ed25519"]);
const shasIn = (text) =>
  [...new Set((text.match(SHA) ?? []).map((sha) => sha.toLowerCase()))].filter(
    (sha) => /\d/.test(sha) && /[a-f]/.test(sha) && !/^\d+$/.test(sha) && !NOT_SHAS.has(sha),
  );

/**
 * What a question names that Rigo must open: `missing` (no link to that very thing: PR #n needs
 * …/pull/n, a sha its commit link, a page or mockup a hub page link), `built` (links the hub makes
 * from the repo) and `items` (this chat's item numbers it names, linked when the entry is read).
 */
export function namedLinks(texts, { repo = null, items = null } = {}) {
  const all = texts.filter((text) => typeof text === "string" && text).join("\n");
  const urls = all.match(URLS) ?? [];
  const prose = all.replace(URLS, " ");
  const missing = [];
  const built = [];
  const linked = (test) => urls.some((url) => test(url));
  for (const [what, word, link, hint] of KINDS) {
    if (!word.test(prose)) continue;
    // A PR named by number, or a commit by its sha, is checked by that number or sha below.
    if (what === "a PR" && PR_NUMBERED.test(prose)) continue;
    if (what === "a commit" && shasIn(prose).length) continue;
    if (!linked((url) => link.test(url))) missing.push({ what, hint });
  }
  for (const [label, pattern, path] of NUMBERED) {
    const numbers = numbersOf(prose, pattern);
    for (const n of numbers) {
      const own = new RegExp(`^https?://github\\.com/[\\w.-]+/[\\w.-]+/${path}/${n}(?!\\d)`, "i");
      if (linked((url) => own.test(url))) continue;
      if (repo)
        built.push({ label: `${label} #${n}`, url: `https://github.com/${repo}/${path}/${n}` });
      else missing.push({ what: `${label} #${n}`, hint: `its link (…/${path}/${n})` });
    }
  }
  for (const sha of shasIn(prose)) {
    if (linked((url) => COMMIT_LINK.test(url) && url.toLowerCase().includes(sha))) continue;
    if (repo)
      built.push({ label: `Commit ${sha}`, url: `https://github.com/${repo}/commit/${sha}` });
    else missing.push({ what: `commit ${sha}`, hint: `its commit link (…/commit/${sha})` });
  }
  const refs = numbersOf(prose, ITEM_REF).map(Number);
  const known = items ? new Set(items) : null;
  for (const n of refs)
    if (known && !known.has(n))
      missing.push({ what: `item #${n}`, hint: `an item of this chat's (it has no #${n})` });
  return { missing, built, items: known ? refs.filter((n) => known.has(n)) : [] };
}

/**
 * Why a question or approval can't go to Rigo as written (namedLinks' `missing`), in one line
 * saying which link to add; null when nothing is missing.
 */
export function linkGap(texts, options = {}) {
  const { missing } = namedLinks(texts, options);
  if (missing.length === 0) return null;
  const hints = [...new Set(missing.map((entry) => entry.hint))];
  return `It names ${missing.map((entry) => entry.what).join(" and ")} but doesn't link it: put ${hints.join(" and ")} in the question so Rigo can open it.`;
}

// Rigo never reviews or merges a PR; the agent merges its own once checks pass.
const PR_NAMED = /\b(?:PRs?|pull requests?)\b|github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/i;
const MERGE_OR_REVIEW = /\b(?:merg\w*|review\w*)\b/i;

/** Why a question can't ask Rigo to merge or review a PR, or null when it doesn't. */
export function prAskGap(texts) {
  const all = texts.filter((text) => typeof text === "string" && text).join("\n");
  if (!PR_NAMED.test(all) || !MERGE_OR_REVIEW.test(all.replace(URLS, " "))) return null;
  return "Rigo doesn't review or merge PRs: once its checks pass, merge it yourself (in a repo run from Work Items, into the dev branch behind its release flag) and post a test card if he'll see the change. Ask him only what the PR can't settle, without asking him to merge or review it.";
}

const named = (item) => (item ? `#${item.number} ${item.title}` : "it");

/** What Allow does for op `body` on `item`, in plain words. */
function allowDoes(body, item) {
  const it = named(item);
  switch (body?.op) {
    case "flag":
      if ("live" in body)
        return `records ${it} as shipped (live at ${body.live}); it leaves the open work`;
      if ("reverted" in body) return `records ${it} as reverted`;
      if ("flagged" in body && body.flagged !== true) return `switches ${it}'s release flag off`;
      return `changes the release flag on ${it}`;
    case "remove":
      return `deletes ${it} from the Work Items`;
    case "mode":
      return `switches the chat to ${body.mode}`;
    case "create":
      return "adds the item with its release flag off";
    case "auditor-request":
      return "makes this chat the auditor: its confirm and dispute count";
    case "release-approve":
      return "approves the release batch";
    case "deploy-request":
      return body.anyway ? "deploys anyway" : "starts the deploy";
    default:
      return `runs ${body?.op ?? "it"} on ${it}`;
  }
}

/** Why the hub asks him instead of doing it. */
function needsOk(body, proof) {
  if (body?.op === "flag" && "live" in body && proof?.unchecked)
    return `Marking it live records it as shipped. The hub couldn't confirm that build itself (${proof.error}), so it needs your OK.`;
  if (proof?.unchecked)
    return `The hub couldn't check it against git itself (${proof.error}), so it needs your OK.`;
  return "Only you may do this (who may do what).";
}

/**
 * The fields of an Allow / Decline ask, or { error } for the agent. `body` is the agent's op
 * (with its `why`, optional `rec` Allow|Decline), `item` the item it is about.
 */
export function allowFields(body, { item = null, proof = null, repo = null, items = null }) {
  const why =
    clip(body?.why) ||
    (body?.op === "auditor-request" ? "To confirm or dispute this repo's checks." : "");
  if (!why)
    return {
      error: `Say why you want to do this, in one sentence: run it again with --why "<why>" (and --rec Allow|Decline). It goes to Rigo as an Allow / Decline question with your reason.`,
    };
  const recRaw = clip(body?.rec, 40).toLowerCase();
  if (recRaw && recRaw !== "allow" && recRaw !== "decline")
    return { error: "--rec is Allow or Decline." };
  const rec = recRaw === "decline" ? "Decline" : "Allow";
  // The hub's own words for the op, without its note on what it couldn't check (that is okWhy).
  const what = describeOp(body, item);
  // What the item and the reason name must be linked (an alignment page, a PR).
  const gap = linkGap([item?.title, why], { repo, items });
  if (gap) return { error: gap };
  const built = namedLinks([what, why], { repo }).built;
  const okWhy = needsOk(body, proof);
  const urls = (`${why}`.match(/https?:\/\/\S+/gi) ?? []).map((url) => ({ label: "Link", url }));
  return {
    text: `Allow? ${what}`,
    why: `${why} ${okWhy}`,
    rec,
    choices: [
      { label: "Allow", does: allowDoes(body, item) },
      { label: "Decline", does: "nothing changes; the agent hears you declined and doesn't do it" },
    ],
    changes: `Whether the hub ${allowDoes(body, item)}`,
    links: [...built, ...urls],
    ...(item ? { item: { id: item.id, number: item.number, title: item.title } } : {}),
  };
}
