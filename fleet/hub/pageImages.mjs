// Pictures pasted into Work Items, markup and quick tickets: stored on the hub by content hash and
// served from /fleet/workpages/images (the path the Page used; kept so saved links still open).

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** Page images are stored by content hash; the Page text refers to one as `![name](img:<id>)`. */
export const IMAGE_ID = /^[a-f0-9]{24}\.(?:png|jpg|gif|webp)$/;

/** The kind of a picture by its first bytes (never by what the sender claims); SVG is refused. */
export function sniffImage(bytes) {
  const starts = (...head) => head.every((byte, index) => bytes[index] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
    return { ext: "png", mime: "image/png" };
  if (starts(0xff, 0xd8, 0xff)) return { ext: "jpg", mime: "image/jpeg" };
  if (starts(0x47, 0x49, 0x46, 0x38)) return { ext: "gif", mime: "image/gif" };
  if (
    starts(0x52, 0x49, 0x46, 0x46) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return { ext: "webp", mime: "image/webp" };
  return null;
}

export const IMAGE_MIME = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};
