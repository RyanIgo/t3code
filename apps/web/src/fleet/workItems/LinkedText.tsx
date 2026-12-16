/** Fleet fork: text with its web addresses as tappable links (Work Items cards, web and phone). */
const URL_IN_TEXT = /(https?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?])/g;

/** The text split into plain runs and links, each keyed by its position in the text. */
function linkParts(text: string) {
  const parts: { part: string; isLink: boolean; key: string }[] = [];
  let offset = 0;
  text.split(URL_IN_TEXT).forEach((part, index) => {
    parts.push({ part, isLink: index % 2 === 1, key: `${offset}:${part.length}` });
    offset += part.length;
  });
  return parts;
}

/** A link's short label: the path for a .ts.net (hub or preview) address, else host and path. @public */
export function linkLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    if (parsed.hostname.endsWith(".ts.net"))
      return path === "/" ? parsed.hostname.split(".")[0]! : path;
    const shown = `${parsed.hostname.replace(/^www\./, "")}${path === "/" ? "" : path}`;
    return shown.length > 60 ? `${shown.slice(0, 57)}…` : shown;
  } catch {
    return url;
  }
}

/** Text with its web addresses as links (opened beside the item by the card's click handler). */
export function Linked(props: {
  readonly text: string;
  /** A link's words, when the screen names them its own way (a PR by its number). */
  readonly label?: (url: string) => string;
}) {
  const label = props.label ?? linkLabel;
  const parts = linkParts(props.text);
  return (
    <>
      {parts.map(({ part, isLink, key }) =>
        isLink ? (
          <a
            key={key}
            href={part}
            target="_blank"
            rel="noreferrer"
            className="break-all text-info underline-offset-2 hover:underline"
          >
            {label(part)}
          </a>
        ) : (
          <span key={key}>{part}</span>
        ),
      )}
    </>
  );
}

export type TextBlock =
  | { readonly kind: "p"; readonly text: string }
  | { readonly kind: "h"; readonly text: string }
  | { readonly kind: "ul"; readonly items: readonly string[] }
  | { readonly kind: "ol"; readonly items: readonly string[]; readonly start: number };

const BULLET = /^\s*[-*•]\s+(.+)$/;
const NUMBERED = /^\s*(\d{1,2})[.)]\s+(.+)$/;
const LABEL = /^([A-Z][A-Z ]{2,}):$/;
const TRAILING_LABEL = /\s+([A-Z][A-Z ]{2,}):\s*$/;
const INLINE_STEP = /\s+(?=\d{1,2}[.)]\s)/;

/** One run-on line with "1) … 2) …" steps (older cards) as one line per step. */
function unrollSteps(line: string): string[] {
  if (!/(^|\s)1[.)]\s/.test(line) || !/\s2[.)]\s/.test(line)) return [line];
  const [lead = "", ...steps] = line.split(/\s*(?=(?:^|\s)1[.)]\s)/);
  const rest = steps.join(" ").split(INLINE_STEP);
  const lines = lead.trim() && !/^1[.)]\s/.test(lead.trim()) ? [lead.trim()] : [];
  for (const step of [...(/^1[.)]\s/.test(lead.trim()) ? [lead.trim()] : []), ...rest]) {
    const label = TRAILING_LABEL.exec(step);
    lines.push(label ? step.slice(0, label.index).trim() : step.trim());
    if (label) lines.push(`${label[1]}:`);
  }
  return lines.flatMap((text) => {
    const label = /^([A-Z][A-Z ]{2,}):\s+(.+)$/.exec(text);
    return label ? [`${label[1]}:`, label[2] ?? ""] : [text];
  });
}

/** Fleet fork, card text: paragraphs, headings, bullet and numbered lists. */
export function textBlocks(text: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  const lines = String(text ?? "")
    .split("\n")
    .flatMap((line) => unrollSteps(line));
  for (const raw of lines) {
    const line = raw.trimEnd();
    const last = blocks.at(-1);
    const bullet = BULLET.exec(line);
    const numbered = NUMBERED.exec(line);
    if (!line.trim()) continue;
    if (LABEL.test(line.trim())) blocks.push({ kind: "h", text: line.trim().slice(0, -1) });
    else if (bullet?.[1]) {
      if (last?.kind === "ul")
        blocks[blocks.length - 1] = { ...last, items: [...last.items, bullet[1]] };
      else blocks.push({ kind: "ul", items: [bullet[1]] });
    } else if (numbered?.[2]) {
      if (last?.kind === "ol")
        blocks[blocks.length - 1] = { ...last, items: [...last.items, numbered[2]] };
      else blocks.push({ kind: "ol", items: [numbered[2]], start: Number(numbered[1]) });
    } else blocks.push({ kind: "p", text: line.trim() });
  }
  return blocks;
}

/** Card and note text with its lists and line breaks kept, links tappable. */
export function RichText(props: { readonly text: string; readonly className?: string }) {
  const blocks = textBlocks(props.text);
  return (
    <div className={`flex flex-col gap-1 ${props.className ?? ""}`}>
      {blocks.map((block, index) => {
        const key = `${index}:${block.kind}`;
        if (block.kind === "h")
          return (
            <div
              key={key}
              className="mt-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
            >
              {block.text}
            </div>
          );
        if (block.kind === "p")
          return (
            <p key={key}>
              <Linked text={block.text} />
            </p>
          );
        const List = block.kind === "ol" ? "ol" : "ul";
        return (
          <List
            key={key}
            start={block.kind === "ol" ? block.start : undefined}
            className={`flex flex-col gap-0.5 ps-5 ${block.kind === "ol" ? "list-decimal" : "list-disc"}`}
          >
            {block.items.map((item) => (
              <li key={item}>
                <Linked text={item} />
              </li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
