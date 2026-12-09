/**
 * /a/<id>: an owner's own-tab visit gets the T3 app (its /a/<id> screen frames the page);
 * frames, ?plain and guests get the bare page. Never the retired Board.
 *
 * @param {{ owner: boolean, fetchDest: string | undefined, plain: boolean }} request
 * @returns {"app" | "page"}
 */
export function artifactResponse({ owner, fetchDest, plain }) {
  return owner && fetchDest === "document" && !plain ? "app" : "page";
}
