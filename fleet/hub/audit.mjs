/**
 * Fleet hub: the GitHub tidying the hub does itself (#31). The fleet audit it once served retired
 * with the GitHub Desk's routes (#99). Pure: takes the desk view and notes, returns changes.
 */

function openSpan(work) {
  return (work.items ?? []).findLast((span) => span.until === null)?.url ?? null;
}

/** The app each repo's items carry, when (nearly) all of them agree: for items with none set. */
export function repoApps(items) {
  const counts = new Map();
  for (const item of items) {
    if (!item.app || !item.repo) continue;
    const byApp = counts.get(item.repo) ?? new Map();
    byApp.set(item.app, (byApp.get(item.app) ?? 0) + 1);
    counts.set(item.repo, byApp);
  }
  const apps = new Map();
  for (const [repo, byApp] of counts) {
    const total = [...byApp.values()].reduce((sum, count) => sum + count, 0);
    const [app, count] = [...byApp].toSorted((a, b) => b[1] - a[1])[0];
    if (count / total >= 0.9) apps.set(repo, app);
  }
  return apps;
}

/** Field changes the hub makes itself: an app from the repo, In Progress once a chat leads it. */
export function tidyChanges(view, notes) {
  const items = view.items ?? [];
  const apps = repoApps(items);
  const led = new Set(
    Object.values(notes?.work ?? {})
      .filter((work) => work.role !== "planner" && work.role !== "helper")
      .map(openSpan)
      .filter(Boolean),
  );
  const changes = [];
  for (const item of items) {
    if (item.state !== "open") {
      if (item.status && item.status !== "Done") {
        changes.push({ itemId: item.itemId, field: "Status", value: "Done", url: item.url });
      }
      continue;
    }
    if (!item.app && apps.has(item.repo)) {
      changes.push({
        itemId: item.itemId,
        field: "App",
        value: apps.get(item.repo),
        url: item.url,
      });
    }
    if (item.status === "Todo" && led.has(item.url)) {
      changes.push({ itemId: item.itemId, field: "Status", value: "In Progress", url: item.url });
    }
  }
  return changes;
}
