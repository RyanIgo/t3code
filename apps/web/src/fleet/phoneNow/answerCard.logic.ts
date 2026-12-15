/**
 * An answer card's choice: what to pick, and what it does. Agents write a choice as
 * "Label: what it does" (or with a spaced dash), the same rule the hub's entry rules read.
 */
export interface Choice {
  readonly label: string;
  readonly does: string | null;
}

const CHOICE = /^(.{1,60}?)\s*(?::|—|–|\s-)\s+(\S.*)$/;

function splitChoice(option: string): Choice {
  const match = CHOICE.exec(option.trim());
  const label = match?.[1]?.trim();
  const does = match?.[2]?.trim();
  return label && does ? { label, does } : { label: option.trim(), does: null };
}

/**
 * A choice as the card shows it: what the hub's entry rules say it does, else what the option's
 * own text says after a colon or dash.
 */
export function choiceOf(
  option: string,
  choices?: ReadonlyArray<{ readonly label: string; readonly does?: string | undefined }>,
): Choice {
  const said = choices?.find((choice) => choice.label === option)?.does?.trim();
  return said ? { label: option, does: said } : splitChoice(option);
}
