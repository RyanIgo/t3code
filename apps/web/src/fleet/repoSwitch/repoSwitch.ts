/**
 * Fleet fork (#60): the repo drop-down on a repo page and under a repo chat's top bar — every
 * repo from the hub's home. Picking one opens its page.
 */

/** The repos to pick from, by name; the current one is kept even before the home lists it. */
export function repoChoices(
  repos: ReadonlyArray<{ readonly app: string }>,
  current: string,
): ReadonlyArray<string> {
  const apps = new Set(repos.map((repo) => repo.app));
  apps.add(current);
  return [...apps].toSorted((a, b) => a.localeCompare(b));
}
