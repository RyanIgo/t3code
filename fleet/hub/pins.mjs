// Chats pinned to the sidebar's Pinned view, per person, so the phone and the computer
// share them. Kept in the notes under people[<login>].pins, in the order Rigo dragged them.

const MAX_PINS = 100;
const clip = (value, max) => String(value ?? "").slice(0, max);

const refOf = (raw) => {
  const environmentId = clip(raw?.environmentId, 200).trim();
  const threadId = clip(raw?.threadId, 300).trim();
  return environmentId && threadId ? { environmentId, threadId } : null;
};
const same = (a, b) => a.environmentId === b.environmentId && a.threadId === b.threadId;

/** One person's pins, in order. A login-less caller (the hub itself) is "hub". */
export function pinsOf(doc, login) {
  const list = doc?.people?.[login ?? "hub"]?.pins;
  return Array.isArray(list) ? list.flatMap((pin) => (refOf(pin) ? [pin] : [])) : [];
}

/**
 * Body: { action: "pin", ref } | { action: "unpin", ref } | { action: "reorder", order: [ref] }.
 * Pinning twice keeps the first place; a reorder keeps pins it doesn't name, after the ones it does.
 */
export function changePins(doc, login, body, at) {
  if (body?.by === "agent") return { error: "Only a person pins chats." };
  const pins = pinsOf(doc, login);
  let next = pins;
  if (body?.action === "pin" || body?.action === "unpin") {
    const ref = refOf(body.ref);
    if (!ref) return { error: "ref needs environmentId and threadId" };
    const rest = pins.filter((pin) => !same(pin, ref));
    if (body.action === "unpin") next = rest;
    else if (rest.length < pins.length) next = pins;
    else if (pins.length >= MAX_PINS) return { error: "Too many pins." };
    else next = [...pins, { ...ref, at }];
  } else if (body?.action === "reorder") {
    if (!Array.isArray(body.order)) return { error: "order is a list of refs" };
    const named = body.order.flatMap((raw) => {
      const ref = refOf(raw);
      const pin = ref ? pins.find((entry) => same(entry, ref)) : undefined;
      return pin ? [pin] : [];
    });
    const unique = named.filter((pin, index) => named.findIndex((p) => same(p, pin)) === index);
    next = [...unique, ...pins.filter((pin) => !unique.some((p) => same(p, pin)))];
  } else return { error: "action is pin, unpin or reorder" };
  const key = login ?? "hub";
  doc.people ??= {};
  doc.people[key] = { ...doc.people[key], pins: next };
  return { pins: next };
}
