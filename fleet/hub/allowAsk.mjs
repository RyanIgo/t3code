// Allow / Decline asks (hub flag allowAsks): an op an agent may run only with Rigo's OK reaches
// him as a decision he can make from the entry alone: the repo's item it is about (linked), what
// the agent wants to do and why, why it needs his OK, what Allow and Decline each do, the agent's
// pick and what it changes. And any question that names a page, artifact, PR or commit links it.

import { describeOp } from "./whoMay.mjs";

const clip = (text, max = 300) =>
  typeof text === "string" ? text.replace(/\s+/g, " ").trim().slice(0, max) : "";

const SHA = /\b[0-9a-f]{7,40}\b/gi;
// A hub page (/a/<id>) or a claude.ai artifact: what a page, mockup or alignment link must be.
const PAGE_LINK = /https?:\/\/\S*(\/a\/[\w-]+|claude\.ai\/\S*artifacts?\/)/i;
const PR_LINK = /https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/i;
const COMMIT_LINK = /https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/commits?\/[0-9a-f]{7,40}/i;
// What a question can name that Rigo needs to open to decide, and the link that opens it.
const NAMED = [
  ["an alignment page", /\balignment\b/i, PAGE_LINK],
  ["a mockup", /\bmock-?ups?\b/i, PAGE_LINK],
  ["an artifact", /\bartifacts?\b/i, PAGE_LINK],
  ["a page", /\bpages?\b/i, PAGE_LINK],
  ["a PR", /\b(PRs?|pull requests?)\b/, PR_LINK],
  ["a commit", /\bcommits?\b/i, COMMIT_LINK],
];
const LINK_HINT = {
  "an alignment page": "its hub page (…/a/<id>)",
  "a mockup": "its hub page (…/a/<id>)",
  "an artifact": "its hub page (…/a/<id>) or artifact link",
  "a page": "its hub page (…/a/<id>)",
  "a PR": "its GitHub PR link (…/pull/<n>)",
  "a commit": "its GitHub commit link (…/commit/<sha>)",
};

/** A GitHub link per commit sha in `text`, when the repo ("owner/name") is known. */
export function commitLinks(text, repo) {
  if (!repo || typeof text !== "string") return [];
  const shas = [...new Set(text.match(SHA) ?? [])].filter(
    (sha) => /\d/.test(sha) && /[a-f]/i.test(sha),
  );
  return shas.map((sha) => ({ sha, url: `https://github.com/${repo}/commit/${sha}` }));
}

/**
 * Why a question or approval can't go to Rigo as written: it names something to look at (a page,
 * an artifact, an alignment page, a mockup, a PR or a commit) without a link to that very thing:
 * a page or mockup needs a hub page or artifact link, a PR its GitHub PR link, a commit its commit
 * link (built by the hub when it knows the repo: see commitLinks). Null when nothing is missing.
 */
export function linkGap(texts, { repo = null } = {}) {
  const all = texts.filter((text) => typeof text === "string" && text).join("\n");
  if (!all) return null;
  const built = commitLinks(all, repo).length > 0;
  const missing = NAMED.filter(
    ([what, word, link]) => word.test(all) && !link.test(all) && !(what === "a commit" && built),
  ).map(([what]) => what);
  if (missing.length === 0) return null;
  return `It names ${missing.join(" and ")} but doesn't link it: put ${[...new Set(missing.map((what) => LINK_HINT[what]))].join(" and ")} in the question so Rigo can open it.`;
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
export function allowFields(body, { item = null, proof = null, repo = null }) {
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
  const links = commitLinks(`${what} ${why}`, repo);
  // What the item and the reason name must be linked (an alignment page, a PR).
  const gap = linkGap([item?.title, why], { repo });
  if (gap) return { error: gap };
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
    links: [...links.map((link) => ({ label: `Commit ${link.sha}`, url: link.url })), ...urls],
    ...(item ? { item: { id: item.id, number: item.number, title: item.title } } : {}),
  };
}
