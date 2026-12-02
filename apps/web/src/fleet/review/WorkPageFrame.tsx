/** Fleet fork: the chat's Page, the hub's editor (fleet/hub/workpage.html) for this thread. */
export function WorkPageFrame(props: { readonly threadId: string }) {
  const src = `/fleet/workpage?thread=${encodeURIComponent(props.threadId)}`;
  return (
    // oxlint-disable-next-line react/iframe-missing-sandbox -- the hub's own same-origin page; a sandbox allowing its scripts would protect nothing
    <iframe
      key={src}
      src={src}
      title="Page"
      allow="clipboard-write; fullscreen"
      className="block size-full border-0 bg-background"
    />
  );
}
