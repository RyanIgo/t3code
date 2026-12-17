// Rigo's order of the repos, dragged in the side panel's "All repos" and followed by every list of
// repos. Kept in the notes under hubSettings.repoOrder, a section no agent's notes write can touch.

const MAX_REPOS = 500;

/**
 * Compares two repo names by the saved order. A repo it doesn't name goes last, A to Z; a name in
 * it that no list has any more changes nothing. With no saved order every list is A to Z.
 */
export function repoCompare(saved) {
  const place = new Map(saved.map((app, index) => [app, index]));
  return (a, b) =>
    (place.get(a) ?? saved.length) - (place.get(b) ?? saved.length) || a.localeCompare(b);
}

/** The saved order, or [] with none. */
export function savedRepoOrder(doc) {
  const apps = doc?.hubSettings?.repoOrder?.apps;
  return Array.isArray(apps) ? apps.filter((app) => typeof app === "string") : [];
}

/** Body: { apps: [name] }, every repo in its new order; an empty list goes back to A to Z. */
export function setRepoOrder(doc, body, at) {
  const apps = body?.apps;
  if (!Array.isArray(apps) || apps.length > MAX_REPOS)
    return { error: "apps is the list of repo names, in order" };
  if (!apps.every((app) => typeof app === "string" && app.trim() !== "" && app.length <= 200))
    return { error: "each repo is a name" };
  const order = [...new Set(apps)];
  doc.hubSettings ??= {};
  if (order.length === 0) delete doc.hubSettings.repoOrder;
  else doc.hubSettings.repoOrder = { apps: order, at };
  return { apps: order };
}
