// The rolling Next release: every passed item not live, not in another open
// release and not left out. Worked out on each read, so items join and leave by themselves; only
// Rigo's press makes a release of it, of exactly the number and items his screen showed.

import { disputedAfterCut, standingCheck } from "./agentCheck.mjs";
import {
  autoReleaseOn,
  namedBatch,
  nextNumber,
  releaseOfDeploy,
  supersededBy,
} from "./deployPick.mjs";
import { propositionRiders } from "./handoffs.mjs";
import {
  deployGate,
  leftOutItems,
  MAX_ITEMS,
  makeBatch,
  passedWaiting,
  recordBypass,
  shipsUnflagged,
  stillPassed,
  unflaggedBlockers,
} from "./releaseBatches.mjs";

const list = (numbers) => {
  const names = numbers.map((n) => `#${n}`);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
};
const same = (a, b) => a.length === b.length && a.every((n) => b.includes(n));
const numbersOf = (raw) =>
  Array.isArray(raw)
    ? [...new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
    : null;

/** The name old clients and snoozes know the Next release by, in a batch's place. */
export const nextKey = (number) => `next-${number}`;
/** The same for a release from before the rolling one. */
export const olderKey = (id) => `older-${id}`;

/** Releases made before the rolling one that Rigo hasn't shipped yet: proposed, or approved and unused. */
export const olderReleases = (state) =>
  (state?.batches ?? []).filter(
    (batch) =>
      !batch.rolling &&
      !supersededBy(state, batch) &&
      (batch.status === "proposed" || (batch.status === "approved" && !batch.deploy)) &&
      !(state.deploys ?? []).some(
        (deploy) =>
          (deploy.status === "requested" || deploy.status === "queued") &&
          deploy.requestBatch === batch.id,
      ),
  );

/** What holds a release from before the rolling one: items no longer passed (those he approved unpassed
 * aside) and unflagged work. Checked again at the press, approved or not. */
export function olderWaits(state, batch) {
  const known = new Set(batch.status === "approved" ? (batch.notPassed ?? []) : []);
  return {
    unpassed: brokenItems(state, batch).filter((n) => !known.has(n)),
    blockers: deployGate(state, batch.id).blockers,
  };
}

/** Why a plumbing item hasn't passed. */
function plumbingWait(item) {
  if (item.check?.audit?.outcome === "disputed")
    return "was sent back by the auditor and needs a new agent check";
  return standingCheck(item)
    ? "is checked by its agent, but something on it is still open"
    : "still needs its agent's check";
}

/** Unflagged work that would ship with the Next release unlisted, each with why, in plain words. */
function blockedBy(state, items) {
  const byNumber = new Map((state.items ?? []).map((item) => [item.number, item]));
  // What a release already pressed carries is live before this one starts.
  const ahead = new Set(
    (state.deploys ?? [])
      .filter((deploy) => ["requested", "queued", "running"].includes(deploy.status))
      .flatMap((deploy) => namedBatch(state, deploy.batch ?? deploy.requestBatch)?.items ?? []),
  );
  const older = olderReleases(state);
  // Passed before this flow and never recorded live: listed on Deploys, never in the way.
  const earlier = new Set(passedWaiting(state, { earlier: true }));
  const numbers = [
    ...new Set([
      ...unflaggedBlockers(state).map((item) => item.number),
      ...propositionRiders(state.items, items).map((item) => item.number),
    ]),
  ].filter((n) => !ahead.has(n) && !earlier.has(n) && !items.includes(n));
  return numbers.map((n) => {
    const item = byNumber.get(n);
    const first = older.find((batch) => batch.items.includes(n));
    if (first)
      return {
        item: n,
        why: `goes with Release ${first.number}: ship or move that one first`,
        carry: false,
      };
    if (!stillPassed(item))
      return {
        item: n,
        why:
          item.kind === "plumbing"
            ? plumbingWait(item)
            : item.status === "done"
              ? "was closed without a passed check"
              : "still needs your Pass",
        carry: true,
      };
    return { item: n, why: "has no release flag, so it can't be left out", carry: true };
  });
}

/**
 * Rigo, 24 Dec: an item Rigo would see nothing of: plumbing, its agent check confirmed by
 * the auditor and not reopened, behind its release flag. A ui item or one that can't be flagged
 * (a schema change, a shared refactor) still waits for his press.
 */
export const quietItem = (item) =>
  item?.kind === "plumbing" &&
  item.check?.audit?.outcome === "confirmed" &&
  !item.check.reopenedAt &&
  item.flagged !== false &&
  !shipsUnflagged(item);

/** Whether `items` (numbers) ship without Rigo's press: the flag is on and every one is quiet. */
export function shipsItself(state, items) {
  if (!autoReleaseOn() || items.length === 0) return false;
  const byNumber = new Map((state?.items ?? []).map((item) => [item.number, item]));
  return items.every((n) => quietItem(byNumber.get(n)));
}

/**
 * What the Deploys view and Needs you show: the number, the exact items a press ships, what Rigo
 * left out, what blocks it, and the releases from before the rolling one with what holds each back.
 */
export function nextRelease(state) {
  const waiting = passedWaiting(state);
  const items = waiting.slice(0, MAX_ITEMS);
  const out = new Set(leftOutItems(state));
  return {
    number: nextNumber(state),
    items,
    // Past what one release carries: these go in the one after.
    later: waiting.slice(MAX_ITEMS),
    out: passedWaiting(state, { leftOut: true }).filter((n) => out.has(n)),
    // Passed before this flow was on: in only if someone adds it.
    earlier: passedWaiting(state, { earlier: true }),
    blocked: blockedBy(state ?? {}, items),
    // It goes out without a press once nothing holds it.
    auto: shipsItself(state, items),
    older: olderReleases(state).map((batch) => {
      return { id: batch.id, number: batch.number, ...olderWaits(state, batch) };
    }),
  };
}

/** Whether Deploy can be pressed on the Next release now (Needs you offers it only then). */
export function nextReady(state) {
  const next = nextRelease(state);
  if (next.items.length === 0 || next.blocked.length > 0) return null;
  const busy = (state.deploys ?? []).some((d) => d.status === "requested" || d.status === "queued");
  return busy ? null : next;
}

/**
 * The Next release the hub presses Deploy on by itself: ready, nothing running or asked for,
 * no older release waiting, and every item quiet. Null otherwise.
 */
export function autoReady(state) {
  if (!autoReleaseOn()) return null;
  const open = (state?.deploys ?? []).some((deploy) =>
    ["requested", "queued", "running"].includes(deploy.status),
  );
  if (open || olderReleases(state).length > 0) return null;
  const next = nextReady(state);
  return next?.auto ? next : null;
}

/**
 * Rigo's press, checked against the number and items his screen showed; a press that names
 * neither is refused. Returns { older } (a release from before the rolling one), { again: deploy } (this exact press was already taken, from
 * another screen), { next, carry, reason } or { error }. Changes nothing.
 */
export function checkPress(state, body) {
  const number = Number(body.release);
  const seen = numbersOf(body.items);
  if (!Number.isInteger(number) || !seen)
    return { error: "This screen is older than the hub. Reload it, then press Deploy again." };
  const carry = numbersOf(body.anyway?.carry) ?? [];
  const older = olderReleases(state).find((batch) => batch.number === number);
  if (older) {
    if (!same(seen, older.items))
      return { error: `Release ${number} changed. Check it and press Deploy again.` };
    const { unpassed, blockers } = olderWaits(state, older);
    const waits = [...new Set([...unpassed, ...blockers])];
    if (waits.length) return { error: `${list(waits)} hasn't passed, so release ${number} waits.` };
    return { older };
  }
  const pressed = (state.batches ?? []).find((batch) => batch.number === number);
  if (pressed) {
    const deploy = (state.deploys ?? []).findLast(
      (entry) => entry.requestBatch === pressed.id || entry.batch === pressed.id,
    );
    const going = deploy && !["failed", "cancelled"].includes(deploy.status);
    if (going && same([...new Set([...seen, ...carry])], pressed.items)) return { again: deploy };
    return {
      error: going
        ? `Release ${number} already went with ${list(pressed.items)}. Look at Release ${nextNumber(state)} for the rest.`
        : `Release ${number} was stopped. Look at Release ${nextNumber(state)} and press Deploy there.`,
    };
  }
  const next = nextRelease(state);
  if (number !== next.number || !same(seen, next.items))
    return {
      error: `The list changed while you were looking: Release ${next.number} now has ${next.items.length ? list(next.items) : "nothing in it"}. Check it and press Deploy again.`,
    };
  const open = next.blocked.filter((entry) => !entry.carry || !carry.includes(entry.item));
  if (open.length)
    return { error: open.map((entry) => `#${entry.item} ${entry.why}`).join("; ") + "." };
  const extra = carry.filter((n) => !next.blocked.some((entry) => entry.item === n));
  if (extra.length)
    return { error: `${list(extra)} isn't holding this release back. Reload Deploys.` };
  if (next.items.length === 0 && carry.length === 0)
    return { error: "Nothing has passed yet, so there is nothing to deploy." };
  return { next, carry, reason: body.anyway?.reason };
}

/** The press goes through: the list freezes as an approved release with this number. */
export function takeNext(state, { next, carry, reason }, { at, id, by, auto = false }) {
  const byNumber = new Map((state.items ?? []).map((item) => [item.number, item]));
  const items = [...next.items, ...carry];
  const titles = items.map((n) => byNumber.get(n)?.title).filter(Boolean);
  const batch = makeBatch(state, {
    at,
    id,
    by: auto ? "hub" : "rigo",
    items,
    summary: titles.join("; ").slice(0, 500),
  });
  batch.rolling = true;
  batch.status = "approved";
  batch.decidedAt = at;
  batch.decidedBy = auto ? "hub" : "rigo";
  if (auto) {
    batch.auto = true;
    batch.log = [
      ...(batch.log ?? []),
      {
        at,
        by: "hub",
        what: "approved",
        note: "Every item is plumbing, checked by its agent and confirmed by the auditor: it ships without a press (#209).",
      },
    ];
  }
  if (carry.length)
    recordBypass(state, batch, {
      at,
      id,
      who: "rigo",
      by,
      reason,
      unpassed: carry,
      carried: carry,
    });
  if (state.nextRelease) delete state.nextRelease.snoozedUntil;
  return batch;
}

/**
 * A pressed release that hasn't started ends when one of its items is failed, reopened, reverted
 * or removed: the press was for work that had passed. The other items are in Next again.
 */
export function endBrokenPresses(state, { at }) {
  for (const deploy of state.deploys ?? []) {
    if (deploy.status !== "requested" && deploy.status !== "queued") continue;
    const batch = namedBatch(state, deploy.requestBatch);
    if (!batch?.rolling) continue;
    const broken = brokenItems(state, batch);
    if (broken.length === 0) continue;
    deploy.status = "cancelled";
    deploy.finishedAt = at;
    deploy.cancelReason = `${list(broken)} ${broken.length === 1 ? "was" : "were"} reopened after you pressed Deploy`;
    batch.status = "withdrawn";
    batch.log = [
      ...(batch.log ?? []),
      { at, by: "hub", what: "withdrawn", note: deploy.cancelReason },
    ];
  }
}

/**
 * A pressed release's items that no longer count as passed. Aside: those he named anyway, and those
 * the auditor sent back once the release was cut.
 */
export function brokenItems(state, batch) {
  const named = new Set(batch.bypass?.unpassed ?? []);
  return batch.items.filter((n) => {
    const item = (state.items ?? []).find((entry) => entry.number === n);
    return !named.has(n) && !stillPassed(item) && !disputedAfterCut(batch, item);
  });
}

/** Leaving an item out of the Next release, putting it back, and Later on its Needs you entry. */
export function changeNext(state, body, { rigo }) {
  if (body.op === "release-propose") return explainNext(state, body, { rigo });
  if (body.op === "release-add") return addEarlier(state, body);
  if (!rigo) return { error: "Only Rigo changes what goes in the next release." };
  if (body.op === "release-override")
    return { error: "There is no batch step to override: press Deploy on the next release." };
  state.nextRelease ??= {};
  if (body.op === "release-snooze") {
    const until = Date.parse(String(body.until ?? ""));
    if (!Number.isFinite(until)) return { error: "until is a date and time" };
    state.nextRelease.snoozedUntil = new Date(until).toISOString();
    return { state };
  }
  const item = (state.items ?? []).find(
    (entry) => entry.id === body.item || entry.number === Number(body.item),
  );
  if (!item) return { error: `No work item ${body.item ?? ""} in this chat.` };
  const out = new Set(state.nextRelease.out ?? []);
  if (body.op === "release-put-back") {
    // Its flag's other items come back with it, as they were left out with it.
    const flag = (entry) => entry.flag?.name ?? entry.id;
    for (const entry of state.items) if (flag(entry) === flag(item)) out.delete(entry.number);
  } else {
    if (!passedWaiting(state).includes(item.number))
      return { error: `#${item.number} isn't in the next release.` };
    if (shipsUnflagged(item) || item.flagged !== true)
      return {
        error: `#${item.number} has no release flag, so it goes live with any release and can't be left out.`,
      };
    out.add(item.number);
  }
  state.nextRelease.out = [...out];
  return { state, item };
}

/** Rigo, or the dev thread, adds an item that passed before this flow; it still takes his press. */
function addEarlier(state, body) {
  const item = (state.items ?? []).find(
    (entry) => entry.id === body.item || entry.number === Number(body.item),
  );
  if (!item) return { error: `No work item ${body.item ?? ""} in this chat.` };
  if (!passedWaiting(state, { earlier: true }).includes(item.number))
    return {
      error: `#${item.number} isn't one that passed earlier and waits: items release show lists those.`,
    };
  state.nextRelease ??= {};
  state.nextRelease.added = [...new Set([...(state.nextRelease.added ?? []), item.number])];
  return { state, item };
}

/** `items release propose` from any desk tool: nothing to propose; say where each item stands. */
function explainNext(state, body, { rigo }) {
  if (rigo) return { error: "Nothing to propose: press Deploy on the next release." };
  const numbers =
    numbersOf([body.items ?? []].flat().map((n) => String(n).replace(/^#/, ""))) ?? [];
  const byNumber = new Map((state.items ?? []).map((item) => [item.number, item]));
  const unknown = numbers.filter((n) => !byNumber.has(n));
  if (unknown.length) return { error: `No work item ${list(unknown)} in this chat.` };
  const next = nextRelease(state);
  const where = numbers.map((n) => {
    if (next.items.includes(n)) return `#${n} is in it`;
    if (next.out.includes(n)) return `#${n} Rigo left out`;
    const open = (state.batches ?? []).findLast(
      (batch) => ["proposed", "approved"].includes(batch.status) && batch.items.includes(n),
    );
    if (open) return `#${n} is in release ${open.number}`;
    const item = byNumber.get(n);
    if (item.deployedAt || item.live) return `#${n} is live`;
    if (next.earlier.includes(n))
      return `#${n} passed before this flow was on, so it isn't in it: items release add ${n}, or if it is already live, items flag ${n} live <build>`;
    return `#${n} hasn't passed yet; it joins by itself when it does`;
  });
  return {
    state,
    message: [
      `Passed items join release ${next.number} by themselves; there is nothing to propose.`,
      ...where.map((line) => `- ${line}`),
      ...next.blocked.map((entry) => `- Blocked: #${entry.item} ${entry.why}`),
      "It ships when Rigo presses Deploy on it. Don't start it before; the hub wakes you.",
    ].join("\n"),
  };
}

/**
 * Text the hub wrote about batches and deploys, in the one number: "batch #52" and the deploy that
 * carried it both read "release 52". Commands (--batch) and ids stay.
 */
export function releaseWords(state, text) {
  if (typeof text !== "string") return text;
  const cased = (word, rest) => (/^[A-Z]/.test(word) ? `Release${rest}` : `release${rest}`);
  return text
    .replace(/\bdeploy #(\d+)/gi, (whole, n) => {
      const deploy = (state?.deploys ?? []).findLast((entry) => entry.number === Number(n));
      const number = deploy ? releaseOfDeploy(state, deploy) : null;
      return number === null ? whole : cased(whole, ` ${number}`);
    })
    .replace(/(?<![-\w<])(?:release )?batch #?(\d+)/gi, (whole, n) => cased(whole, ` ${n}`))
    .replace(/(?<![-\w<])release batch\b/gi, (whole) => cased(whole, ""))
    .replace(
      /(?<![-\w])(an approved|the approved|any|the|this|that|its|his|each|every|a) batch\b/gi,
      "$1 release",
    );
}

/** What a press on Deploy would ship now, as one string: it changes when the offer does. */
export function releaseOffer(state) {
  const next = nextReady(state);
  return JSON.stringify([
    next && [next.number, next.items],
    olderReleases(state).map((batch) => [batch.number, batch.items]),
  ]);
}
