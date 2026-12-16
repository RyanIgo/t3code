// What a card tells Rigo beyond the ask itself, so he can answer without opening anything else:
// why it's needed, up to three lines of background, and about how many minutes it takes.

const MAX_LINES = 3;
const MAX_LINE = 300;
const MAX_MINUTES = 240;

const clip = (value) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_LINE);

/** The context fields `body` gives, cleaned; only what it names, so a replaced card keeps the rest. */
export function cardContext(body) {
  const fields = {};
  const why = clip(body?.why);
  if (why) fields.why = why;
  const given = Array.isArray(body?.background)
    ? body.background
    : String(body?.background ?? "").split("\n");
  const background = given.map(clip).filter(Boolean).slice(0, MAX_LINES);
  if (background.length) fields.background = background;
  const minutes = Math.round(Number(body?.minutes));
  if (minutes >= 1 && minutes <= MAX_MINUTES) fields.minutes = minutes;
  return fields;
}
