// What a test card must carry: a link to the exact screen it tests, and a record that its page was
// opened and seen before it was posted (desk.mjs `items test`), or why it couldn't be. A card from
// that tool meets every rule at once; an older tool's card is taken, labelled as not checked, until
// the hub flag (cardRules) is on.

/** What a card from a tool that can't open pages reads as. */
export const OLD_TOOL = "posted with an older tool that doesn't open the page";
/** Text shorter than this is on almost any page. */
export const MIN_SEE = 4;

const MAX_SEE = 10;
const MAX_TEXT = 300;

/** Whether a link's host is the machine it is opened on. */
export function isLoopback(hostname) {
  const host = String(hostname ?? "")
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "::1" ||
    host === "0.0.0.0" ||
    /^127\./.test(host)
  );
}

// The fleet app's own addresses: the live hub, and its preview (fleet/dev-review.sh) on any machine.
const PREVIEW_PORTS = ["5740", "8740"];
const FLEET_REPO = /(^|\/)t3code$/i;

/** Whether `url` is the fleet app: its live hub, its preview's ports, or a card of its own repo. */
const isFleetApp = (url, repo) =>
  /^t3-hub(\.|$)/i.test(url.hostname) ||
  PREVIEW_PORTS.includes(url.port) ||
  FLEET_REPO.test(String(repo ?? ""));

/** The fleet app's list pages: where a person still has to look for the thing to test. */
const FLEET_LISTS = [
  /^\/hub$/,
  /^\/hub\/overview$/,
  /^\/hub\/repos$/,
  /^\/repos$/,
  /^\/repos\/[^/]+$/,
  /^\/repos\/[^/]+\/items$/,
];

/**
 * Why a card's link is only a general page, or null when it names a screen. Any path, query or
 * #/route is a screen, except the fleet app's own list pages.
 */
export function generalLink(raw, { repo = null } = {}) {
  const url = new URL(raw);
  const path = url.pathname.replace(/\/+$/, "");
  const hash = url.hash.replace(/^#\/?/, "");
  if (!path && !url.search && !hash) return `${url.host} is the app's front page`;
  if (!isFleetApp(url, repo)) return null;
  if (path === "/hub/items" && !url.searchParams.get("thread"))
    return "/hub/items without ?thread=… opens no chat's items";
  if (!url.search && !hash && FLEET_LISTS.some((list) => list.test(path)))
    return `${path} is a list page`;
  return null;
}

const line = (value) =>
  String(value ?? "")
    .trim()
    .slice(0, MAX_TEXT);

/**
 * The check fields of a card being posted or replaced: `{ check, unchecked, screen }`, or
 * `{ error }`. `preview` is the card's final link, `where` its place, `pictures` its image ids,
 * `rules` whether an older tool's card is held to the rules too.
 */
export function cardCheck(body, { preview, where, pictures, at, repo = null, rules = false }) {
  const unchecked = line(body.unchecked) || null;
  const screen = line(body.screen) || null;
  let check = null;
  if (body.check) {
    const see = (Array.isArray(body.check.see) ? body.check.see : []).map(line).filter(Boolean);
    if (see.length === 0 || see.length > MAX_SEE || see.some((text) => text.length < MIN_SEE))
      return {
        error: `A card's check names 1 to ${MAX_SEE} texts seen on the page, each at least ${MIN_SEE} characters (--see "<text on the page>").`,
      };
    if (body.check.url !== preview)
      return { error: "The card's check opened another link than the card's own. Run it again." };
    if (pictures.length === 0)
      return { error: "A checked card carries the picture of what was seen." };
    check = { at, see, phone: body.check.phone === true };
    // Where the link ends, when the app uses up or rewrites its values: still a screen of that app.
    if (body.check.lands) {
      const lands = line(body.check.lands);
      const to = URL.canParse(lands) ? new URL(lands) : null;
      if (!to || to.host !== new URL(preview).host)
        return { error: "--lands is a full address on the card's own host." };
      const general = generalLink(lands, { repo });
      if (general && !screen)
        return { error: `--lands names the exact screen the link ends on: ${general}.` };
      check.lands = lands;
    }
  }
  if (check && unchecked)
    return { error: "A card is either checked (--see) or not (--unchecked), never both." };
  // Only the tool that opens pages sends either field, so its links can be held to the rules now.
  if (rules || body.check !== undefined || body.unchecked !== undefined) {
    const general = generalLink(preview, { repo });
    if (general && !screen)
      return {
        error: `A test card opens the exact screen: ${general}. Link the changed screen with the example open, or say why this page is the thing tested (--screen "<why>").`,
      };
    if (where === "phone" && isLoopback(new URL(preview).hostname))
      return {
        error:
          "A phone can't open a localhost link. Use the preview's shared address (https://….ts.net).",
      };
  }
  if (rules && !check && !unchecked)
    return {
      error:
        'A test card is checked before it is posted: --see "<text Rigo should see there>" (the tool opens the link and takes the picture), or --unchecked "<why it can\'t be opened>". No --see in your desk.mjs? Update it: fleet/install-client.sh --skills-only.',
    };
  return { check, unchecked: check ? null : (unchecked ?? OLD_TOOL), screen };
}
