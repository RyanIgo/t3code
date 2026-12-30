// The body `items flag <#n> ...` sends to the hub.

/**
 * `none "<why>"`: it can't sit behind a flag. `flagged`: it ships behind its release flag
 * (switches the flag on as well as taking back a `none`, so a legacy item stops blocking batches). `on`: switch the flag on. `live <build>`, `reverted <sha>`,
 * `merged-again`, `name <flag>` (the flag its work is behind now, e.g. a follow-up's), or a
 * bare flag name.
 */
export function flagBody(ref, positional) {
  const [, word] = positional;
  if (word === "none") return { op: "flag", item: ref, none: positional.slice(2).join(" ") };
  if (word === "flagged") return { op: "flag", item: ref, none: null, flagged: true };
  if (word === "on") return { op: "flag", item: ref, flagged: true };
  if (word === "live") return { op: "flag", item: ref, live: positional[2] ?? "" };
  if (word === "reverted" || word === "merged-again")
    return {
      op: "flag",
      item: ref,
      reverted: word === "reverted",
      // #93: the revert commit on the dev branch, which the hub checks.
      ...(word === "reverted" && positional[2] ? { revert: positional[2] } : {}),
    };
  if (word === "name") return { op: "flag", item: ref, name: positional[2] ?? null };
  return { op: "flag", item: ref, name: word ?? null };
}

/** `--steps "Open the sheet https://… | Press Pass"`: each step's words, then its link if any. */
export const stepList = (text) =>
  String(text ?? "")
    .split("|")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const link = /^(.*?)\s*(\S+:\/\/\S+)$/.exec(entry);
      return link ? { text: link[1], url: link[2] } : { text: entry };
    });
