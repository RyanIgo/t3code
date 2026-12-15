/**
 * An answer card's choice: what to pick, and what it does. Agents write a choice as
 * "Label — what it does" (an em or en dash with spaces, or " - "); the label alone when there is none.
 */
export interface Choice {
  readonly label: string;
  readonly does: string | null;
}

const SEPARATOR = /\s+[—–-]\s+/;

export function splitChoice(option: string): Choice {
  const match = SEPARATOR.exec(option);
  if (!match || match.index === 0) return { label: option.trim(), does: null };
  const label = option.slice(0, match.index).trim();
  const does = option.slice(match.index + match[0].length).trim();
  return label && does ? { label, does } : { label: option.trim(), does: null };
}
