/** Fleet fork: text with its web addresses as tappable links (Work Items cards, web and phone). */
const URL_IN_TEXT = /(https?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?])/g;

/** The text split into plain runs and links, each keyed by its position in the text. */
export function linkParts(text: string) {
  const parts: { part: string; isLink: boolean; key: string }[] = [];
  let offset = 0;
  text.split(URL_IN_TEXT).forEach((part, index) => {
    parts.push({ part, isLink: index % 2 === 1, key: `${offset}:${part.length}` });
    offset += part.length;
  });
  return parts;
}

/** Text with its web addresses as links (opened beside the item by the card's click handler). */
export function Linked(props: { readonly text: string }) {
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
            {part}
          </a>
        ) : (
          <span key={key}>{part}</span>
        ),
      )}
    </>
  );
}
