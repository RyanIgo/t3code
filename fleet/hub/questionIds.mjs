// Question ids as commands name them: the shortest prefix, 8 characters or more, that no other
// question on the same item shares (questions asked together share their first 12).

const SHORT = 8;

/** `id` shortened for a command; with `unique` off, its first 8 characters as before. */
export function shortQuestionId(item, id, { unique = false } = {}) {
  const full = String(id ?? "");
  if (!unique) return full.slice(0, SHORT);
  const others = (item?.comments ?? [])
    .filter((c) => c.kind === "question" && c.id !== full)
    .map((c) => String(c.id));
  for (let n = SHORT; n < full.length; n++) {
    const prefix = full.slice(0, n);
    if (!others.some((other) => other.startsWith(prefix))) return prefix;
  }
  return full;
}

/** The error for a prefix more than one question shares: each match, so the next try is exact. */
export function ambiguousQuestion(key, matches) {
  return `More than one question starts with ${key}: ${matches
    .map((c) => `${c.id} ("${String(c.text ?? "").slice(0, 60)}")`)
    .join("; ")}. Give more of the id.`;
}
