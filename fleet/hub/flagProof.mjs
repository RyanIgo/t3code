// Fleet hub (#93): an agent marks a release blocker live or reverted only with proof the hub
// checks on GitHub: live, the build is in the commit production runs; reverted, a revert commit
// on the dev branch. { ok } | { error } | { error, unchecked } (the hub couldn't look: ask Rigo).

const GITHUB = "https://api.github.com";
const SHA = /^[0-9a-f]{7,40}$/i;

/** Whether this flag op needs proof (marking live or reverted), so the hub checks before it runs. */
export const needsProof = (body) =>
  body?.op === "flag" &&
  (("live" in body && body.live !== null) || ("reverted" in body && body.reverted === true));

/**
 * `setup`: { repo, devBranch, prodBranch, health } for the chat's repo (health: its production
 * health page, which reports the commit it runs). `gh(path)` reads the GitHub API.
 */
export async function checkFlagProof(body, setup, { gh, fetchImpl = fetch }) {
  const unchecked = (why) => ({ error: `the hub couldn't check: ${why}`, unchecked: true });
  if (!setup?.repo) return unchecked("this chat's record names no repo");
  const contains = async (base, head) => {
    const compare = await gh(`/repos/${setup.repo}/compare/${base}...${head}`);
    return compare?.status === "identical" || compare?.status === "ahead";
  };
  try {
    if ("live" in body && body.live !== null) {
      const build = String(body.live ?? "").trim();
      if (!SHA.test(build)) return { error: "Name the live build as a commit sha." };
      let live = null;
      if (setup.health) {
        const response = await fetchImpl(setup.health, { signal: AbortSignal.timeout(8_000) });
        const health = response.ok ? await response.json() : null;
        const value = health?.commit ?? health?.sha ?? health?.gitSha ?? health?.version ?? null;
        live = typeof value === "string" && SHA.test(value) ? value : null;
      }
      if (!live && setup.prodBranch)
        live = (await gh(`/repos/${setup.repo}/commits/${setup.prodBranch}`))?.sha ?? null;
      if (!live) return unchecked("no health page or production branch says what's live");
      if (!(await contains(build, live)))
        return {
          error: `Build ${build} isn't in the commit production runs (${live.slice(0, 12)}).`,
        };
      return { ok: true, live };
    }
    const revert = String(body.revert ?? "").trim();
    if (!SHA.test(revert))
      return { error: "Give the revert commit: items flag <n> reverted <revert commit sha>." };
    if (!setup.devBranch) return unchecked("this chat's record names no dev branch");
    const commit = await gh(`/repos/${setup.repo}/commits/${revert}`);
    if (!/^Revert\b/.test(commit?.commit?.message ?? ""))
      return { error: `Commit ${revert} isn't a revert.` };
    if (!(await contains(revert, setup.devBranch)))
      return { error: `Revert ${revert} isn't on the dev branch ${setup.devBranch}.` };
    return { ok: true };
  } catch (error) {
    return unchecked(error.message);
  }
}

/** A GitHub reader with the hub's token. */
export function githubReader(token, fetchImpl = fetch) {
  return async (path) => {
    const response = await fetchImpl(`${GITHUB}${path}`, {
      headers: {
        Accept: "application/vnd.github+json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`GitHub ${response.status}`);
    return response.json();
  };
}
