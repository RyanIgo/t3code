import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { afterAll, describe, expect, it } from "vite-plus/test";

import {
  appDeploysOnPush,
  batchCleared,
  classify,
  dataLoss,
  describeMerge,
  findingCleared,
  guardDecision,
  mergeDeploys,
  mergeTarget,
  recentlyDeployed,
  segments,
} from "./guardHook.mjs";

const HOOK = NodeURL.fileURLToPath(new URL("./guardHook.mjs", import.meta.url));

/** Runs the installed hook on a Bash command in `cwd`: its deny reason, or null when allowed. */
function runHook(command, cwd) {
  const env = { ...process.env };
  delete env.T3CODE_THREAD_ID; // no chat: no batches, and no hub call
  const answer = NodeChildProcess.spawnSync("node", [HOOK], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd }),
    encoding: "utf8",
    env,
  });
  if (!answer.stdout.trim()) return null;
  return JSON.parse(answer.stdout).hookSpecificOutput.permissionDecisionReason;
}

const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "guard-hook-"));
afterAll(() => NodeFS.rmSync(temp, { recursive: true, force: true }));

/** A git checkout holding `files` ({ path: text }). */
function repo(name, files) {
  const root = NodePath.join(temp, name);
  for (const [path, text] of Object.entries(files)) {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, path)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(root, path), text);
  }
  NodeFS.mkdirSync(root, { recursive: true });
  NodeChildProcess.spawnSync("git", ["init", "-q", root]);
  return root;
}

const desk = "node ~/.claude/skills/dev-desk/desk.mjs";
const rules = (command) => classify(command).map((finding) => finding.rule);
const decide = (command, ...cleared) =>
  guardDecision(classify(command), cleared.length ? cleared[0] : false);

describe("the release guard (#65)", () => {
  it("lets ordinary commands run, including ones that only mention the guarded words", () => {
    for (const command of [
      "git push origin helper/65-deploy-gate",
      "git push -u origin fleet/dev",
      "cat fleet/deploy-hub.sh",
      "grep -n release-approve fleet/hub/*.mjs",
      "fleet/deploy-hub.sh t3hub --plan",
      "fleet/update-machines.sh status",
      `${desk} items status 65 test "cards posted"`,
      `${desk} items release propose --items 61,62 "header fixes"`,
      "vp test run fleet",
    ])
      expect(decide(command), command).toBeNull();
  });

  it("always blocks a force push, marking an item Done, and approving a batch", () => {
    for (const command of [
      "git push --force origin fleet/dev",
      "git push -f origin main",
      "git -C ~/t3code push --force-with-lease",
      "git push origin +fleet/dev",
      "cd x && git push -fu origin y",
    ])
      expect(decide(command, true), command).toMatch(/push --force/);
    expect(decide(`${desk} items status 65 done "shipped"`, true)).toMatch(
      /never mark a Work Item Done/,
    );
    expect(
      decide(`curl -X POST $HUB/fleet/workitems/t -d '{"op":"release-approve","batch":1}'`, true),
    ).toMatch(/only Rigo approves/);
  });

  it("always blocks speaking for Rigo: the spoke report and this machine's hub key (#191)", () => {
    const key = "~/.config/t3-fleet/machine-key";
    for (const command of [
      `curl -X POST $HUB/fleet/spoke -d '{"kind":"message","text":"deploy"}'`,
      `node -e 'fetch(hub + "/fleet/spoke", { method: "POST" })'`,
      `cat ${key}`,
      `KEY=$(cat "$HOME/.config/t3-fleet/machine-key"); echo hi`,
      `python3 -c 'print(open("/home/x/.config/t3-fleet/machine-key").read())'`,
      'cat "$T3_FLEET_MACHINE_KEY_FILE"',
    ])
      expect(decide(command, true), command).toMatch(/only Rigo's own T3 window/);
    for (const command of [
      `ls -l ${key}`,
      "grep -n /fleet/spoke fleet/hub/server.mjs",
      "git commit -m 'Guard reads of .config/t3-fleet/machine-key'",
      "cat fleet/hub/machine-keys.test.mjs",
    ])
      expect(decide(command, true), command).toBeNull();
  });

  it("needs an approved batch for releases and items deploy start", () => {
    for (const command of [
      "fleet/deploy-hub.sh t3hub",
      "bash fleet/deploy-hub.sh t3hub --hub-only",
      "cd ~/t3code && ./fleet/build-server.sh",
      "fleet/update-machines.sh",
      `${desk} items deploy start "merging"`,
      "git push origin fleet/main",
      "curl -X POST https://hub/fleet/updates/request",
    ]) {
      expect(rules(command), command).toContain("release");
      expect(decide(command, false), command).toMatch(/needs Rigo's approval.*no release batch/);
      expect(decide(command, undefined), command).toMatch(
        /couldn't be reached.*only Rigo can override/,
      );
      expect(decide(command, true), command).toBeNull();
    }
  });

  it("reads the batch a command names", () => {
    expect(classify("T3_RELEASE_BATCH=ab12cd fleet/deploy-hub.sh t3hub")[0].batch).toBe("ab12cd");
    expect(classify("fleet/deploy-hub.sh t3hub --batch ef34")[0].batch).toBe("ef34");
    expect(classify(`${desk} items deploy start --batch 3`)[0].batch).toBe("3");
  });

  it("a chat's batch clears when approved and unused, or bound to its open deploy", () => {
    const view = (batches, deploys = []) => ({ batches, deploys });
    expect(batchCleared(view([{ id: "a", number: 1, status: "proposed" }]))).toBeNull();
    expect(
      batchCleared(view([{ id: "a", number: 1, status: "approved", deploy: null }])),
    ).not.toBeNull();
    expect(batchCleared(view([{ id: "a", number: 1, status: "used", deploy: "d" }]))).toBeNull();
    expect(
      batchCleared(
        view(
          [{ id: "a", number: 1, status: "approved", deploy: "d" }],
          [{ id: "d", status: "running" }],
        ),
      ),
    ).not.toBeNull();
    expect(
      batchCleared(view([{ id: "a", number: 1, status: "approved", deploy: "old" }], [])),
    ).toBeNull();
    expect(
      batchCleared(view([{ id: "a", number: 1, status: "approved", deploy: null }]), "2"),
    ).toBeNull();
  });

  it("#68: the installer's --check and --skills-only always run; a reinstall waits for a batch", () => {
    for (const command of [
      "fleet/install-client.sh --check",
      "bash fleet/install-client.sh --skills-only",
      "fleet/install-client.sh --help",
    ])
      expect(decide(command), command).toBeNull();
    for (const command of [
      "fleet/install-client.sh",
      "fleet/install-client.sh --restore",
      "fleet/install-client.sh --update --no-build",
    ]) {
      expect(rules(command), command).toEqual(["reinstall"]);
      expect(decide(command, false), command).toMatch(/within an hour after one deploys/);
      expect(decide(command, true), command).toBeNull();
    }
  });

  it("#68: a reinstall or rollback clears for an hour after a batch deploys, or under an approved batch", () => {
    const now = Date.parse("2026-12-10T12:00:00Z");
    const reinstall = classify("fleet/install-client.sh --restore")[0];
    const deployed = (status, finishedAt, batch = "b1") => ({
      batches: [],
      deploys: [{ id: "d", status, batch, finishedAt }],
    });
    expect(findingCleared(reinstall, deployed("done", "2026-12-10T11:30:00Z"), now)).toBe(true);
    expect(findingCleared(reinstall, deployed("failed", "2026-12-10T11:01:00Z"), now)).toBe(true);
    expect(findingCleared(reinstall, deployed("done", "2026-12-10T10:59:00Z"), now)).toBe(false);
    expect(findingCleared(reinstall, deployed("done", "2026-12-10T11:30:00Z", null), now)).toBe(
      false,
    );
    expect(recentlyDeployed(deployed("running", null), now)).toBe(false);
    expect(
      findingCleared(
        reinstall,
        { batches: [{ id: "a", number: 1, status: "approved", deploy: null }], deploys: [] },
        now,
      ),
    ).toBe(true);
    expect(findingCleared(reinstall, null, now)).toBeUndefined();
  });

  it("#68: a batch counts only when it is the calling chat's own", () => {
    const deploy = classify("fleet/deploy-hub.sh t3hub --batch other-chat-batch")[0];
    const mine = { batches: [{ id: "mine-1", number: 1, status: "approved", deploy: null }] };
    expect(findingCleared(deploy, mine, 0)).toBe(false);
    expect(findingCleared(classify("fleet/deploy-hub.sh t3hub --batch mine-1")[0], mine, 0)).toBe(
      true,
    );
    // A helper's own chat has no batches, so it can't deploy under the dev thread's.
    expect(findingCleared(deploy, { batches: [], deploys: [] }, 0)).toBe(false);
  });

  it("#68: gh pr merge, pushes to main and doctl deploys need an approved batch", () => {
    for (const command of [
      "gh pr merge 89 --squash",
      "git push origin main",
      "git -C ~/apps/precon push origin HEAD:main",
      "git push -u origin master",
      "doctl apps create-deployment abc123",
      "doctl apps update abc123 --spec .do/app.yaml",
    ]) {
      expect(rules(command), command).toEqual(["release"]);
      expect(decide(command, false), command).toMatch(/needs Rigo's approval/);
      expect(decide(command, true), command).toBeNull();
    }
    for (const command of [
      "gh pr view 89",
      "gh pr create --base fleet/dev",
      "git push origin feat/main-menu",
      "doctl apps list",
      "doctl apps get-deployment abc 123",
      "git pull origin main",
    ])
      expect(rules(command), command).toEqual([]);
  });

  it("#68: destructive git is always blocked; dry runs and single files are not", () => {
    for (const command of [
      "git clean -fd",
      "git -C ../x clean -fdx",
      "git checkout -- .",
      "git checkout .",
      "git restore .",
      "git branch -D helper/62",
      "git branch --delete --force helper/62",
    ])
      expect(decide(command, true), command).toMatch(/throws away work/);
    for (const command of [
      "git clean -n",
      "git clean --dry-run -d",
      "git checkout -- src/app.ts",
      "git checkout fleet/dev",
      "git branch -d helper/62",
      "git branch --show-current",
    ])
      expect(decide(command, true), command).toBeNull();
  });
});

describe("#77: only commands actually run count, not names inside text", () => {
  it("lets text that mentions a release script through: heredocs, quotes, commit messages", () => {
    for (const command of [
      "cat > notes.md <<'EOF'\nTo release, run fleet/deploy-hub.sh t3hub --batch <id>\nthen fleet/update-machines.sh\nEOF",
      "cat > notes.md <<EOF\nfleet/deploy-hub.sh t3hub\ngh pr merge 12 --squash\nEOF\necho ok",
      "python3 - <<-PY\n\tprint('fleet/build-server.sh')\n\tPY",
      'echo "next: fleet/deploy-hub.sh t3hub; gh pr merge 3"',
      "git commit -m 'Guard: fleet/deploy-hub.sh && fleet/update-machines.sh'",
      'printf "%s\\n" "doctl apps create-deployment abc" > plan.txt',
      "grep -n 'fleet/deploy-hub.sh' AGENTS.md | head",
      "echo 'curl $HUB -d release-approve' >> notes.md",
      "# fleet/deploy-hub.sh t3hub\nls",
    ]) {
      expect(classify(command), command).toEqual([]);
      expect(decide(command), command).toBeNull();
    }
  });

  it("still blocks real runs: env prefixes, bash script, sh -c, substitutions, after a heredoc", () => {
    for (const command of [
      "TMPDIR=/tmp T3_RELEASE_BATCH=x fleet/deploy-hub.sh t3hub",
      "bash fleet/deploy-hub.sh t3hub",
      "sudo -E bash ./fleet/update-machines.sh",
      'sh -c "cd ~/t3code && fleet/deploy-hub.sh t3hub"',
      "bash -lc 'fleet/build-server.sh'",
      'eval "fleet/deploy-hub.sh t3hub"',
      'echo "$(fleet/deploy-hub.sh t3hub)"',
      "x=`fleet/update-machines.sh`",
      "cat > a <<'EOF'\nharmless text\nEOF\nfleet/deploy-hub.sh t3hub",
      "cat <<EOF\n$(fleet/deploy-hub.sh t3hub)\nEOF",
      "true && (cd fleet && ./deploy-hub.sh t3hub)",
      "cd x; gh pr merge 4 --squash",
    ]) {
      expect(rules(command), command).toContain("release");
      expect(decide(command, false), command).toMatch(/needs Rigo's approval/);
    }
    expect(classify("TMPDIR=/tmp T3_RELEASE_BATCH=x fleet/deploy-hub.sh t3hub")[0].batch).toBe("x");
    expect(decide('sh -c "git push --force origin fleet/dev"', true)).toMatch(/push --force/);
  });

  it("splits on operators outside quotes only", () => {
    expect(segments('echo "a; b" && ls | wc -l 2>&1')).toEqual([
      ["echo", "a; b"],
      ["ls"],
      ["wc", "-l", "2>&1"],
    ]);
    expect(segments("cat <<'EOF'\nfleet/deploy-hub.sh\nEOF\nls")).toEqual([["cat"], ["ls"]]);
  });
});

describe("#79: gh pr merge is gated only where a merge deploys", () => {
  it("reads the target repo from -R, a PR URL or a cd before it", () => {
    expect(mergeTarget(["114", "-R", "cfevans/claude-setup", "--squash"])).toEqual({
      repo: "cfevans/claude-setup",
    });
    expect(mergeTarget(["https://github.com/cfevans/claude-setup/pull/114", "--merge"])).toEqual({
      repo: "cfevans/claude-setup",
    });
    expect(mergeTarget(["--repo=github.com/cfevans/precon.git"])).toEqual({
      repo: "cfevans/precon",
    });
    expect(mergeTarget(["5", "--body", "x/pull/1"], "~/apps/precon")).toEqual({
      dir: "~/apps/precon",
    });
    expect(classify("cd ~/claude-setup && gh pr merge 114 --squash")[0].merge).toEqual({
      dir: "~/claude-setup",
    });
  });

  it("deploys when the repo is the fleet or its app spec deploys on push", () => {
    expect(appDeploysOnPush("github:\n  branch: main\n  deploy_on_push: true\n")).toBe(true);
    expect(appDeploysOnPush("github:\n  deploy_on_push: false\n")).toBe(false);
    expect(mergeDeploys({ fleet: false, appSpecs: [] })).toBe(false);
    expect(mergeDeploys({ fleet: true, appSpecs: [] })).toBe(true);
    expect(mergeDeploys(null)).toBeUndefined();
    const merge = classify("gh pr merge 114 --squash")[0];
    expect(findingCleared(describeMerge({ ...merge }, false), null, 0)).toBe(true);
    expect(findingCleared(describeMerge({ ...merge }, true), { batches: [] }, 0)).toBe(false);
    expect(findingCleared(describeMerge({ ...merge }, undefined), null, 0)).toBeUndefined();
  });

  it("the hook allows a merge in a claude-setup-like repo and blocks one that deploys on push", () => {
    const rules = repo("claude-setup", { "CLAUDE.md": "# rules\n", "scripts/check.sh": "true\n" });
    const app = repo("app", {
      ".do/app.yaml":
        "services:\n  - name: web\n    github:\n      branch: main\n      deploy_on_push: true\n",
    });
    const fleet = repo("t3code", { "fleet/deploy-hub.sh": "#!/bin/sh\n" });
    expect(runHook("gh pr merge 114 --squash", rules)).toBeNull();
    expect(runHook(`cd ${rules} && gh pr merge 114 --squash`, temp)).toBeNull();
    expect(runHook("gh pr merge 89 --squash", app)).toMatch(
      /repo that deploys on merge.*needs Rigo's approval/,
    );
    expect(runHook(`cd ${app} && gh pr merge 89`, temp)).toMatch(/deploys on merge/);
    expect(runHook("gh pr merge 7 --merge", fleet)).toMatch(/deploys on merge/);
    // Not a checkout: can't tell, so it stays gated.
    expect(runHook("gh pr merge 7", NodeOS.tmpdir())).toMatch(/couldn't tell/);
  });
});

describe("#84: a release helper may release only the batch its dev thread handed it", () => {
  const handoff = (over = {}) => ({
    devThread: "dev-thread-1",
    id: "b-handed",
    number: 4,
    status: "approved",
    usable: true,
    release: { branch: "release/b4-handed", commit: "feed1234beef5678" },
    ...over,
  });
  // The helper's own chat has no batches; the hub lists what was handed to it.
  const helperView = (...handoffs) => ({ batches: [], deploys: [], releaseHandoffs: handoffs });
  const allowed = (command, view) => {
    const findings = classify(command);
    return guardDecision(findings, (finding) => findingCleared(finding, view, 0));
  };

  it("allows the release scripts, deploy start and the fleet/main push for that batch", () => {
    const view = helperView(handoff());
    expect(allowed("fleet/deploy-hub.sh t3hub --batch b-handed", view)).toBeNull();
    expect(allowed("fleet/update-machines.sh --batch b-handed", view)).toBeNull();
    expect(
      allowed(
        "node ~/.claude/skills/dev-desk/desk.mjs items deploy start --batch b-handed --chat dev-thread-1",
        view,
      ),
    ).toBeNull();
    expect(allowed("git push origin feed1234beef:fleet/main", view)).toBeNull();
    expect(allowed("git push origin release/b4-handed:fleet/main", view)).toBeNull();
  });

  it("refuses another batch, no batch, and pushing anything else to fleet/main", () => {
    const view = helperView(handoff());
    expect(allowed("fleet/deploy-hub.sh t3hub --batch b-other", view)).toMatch(
      /needs Rigo's approval/,
    );
    expect(allowed("fleet/deploy-hub.sh t3hub", view)).toMatch(/needs Rigo's approval/);
    expect(allowed("git push origin HEAD:fleet/main", view)).toMatch(/needs Rigo's approval/);
    expect(allowed("git push origin fleet/main", view)).toMatch(/needs Rigo's approval/);
    expect(allowed("git push origin 0000000:fleet/main", view)).toMatch(/needs Rigo's approval/);
    // A reinstall stays the dev thread's (its own batch or the hour after a deploy).
    expect(allowed("fleet/install-client.sh", view)).toMatch(/reinstalling or rolling back/);
  });

  it("refuses a non-helper chat, and a handed batch that's used or bound to another deploy", () => {
    expect(allowed("fleet/deploy-hub.sh t3hub --batch b-handed", helperView())).toMatch(
      /needs Rigo's approval/,
    );
    expect(
      allowed("fleet/deploy-hub.sh t3hub --batch b-handed", helperView(handoff({ usable: false }))),
    ).toMatch(/needs Rigo's approval/);
    expect(
      allowed("fleet/deploy-hub.sh t3hub --batch b-handed", { batches: [], deploys: [] }),
    ).toMatch(/needs Rigo's approval/);
  });

  it("the blocked reason tells a helper it needs the batch handed to it", () => {
    expect(allowed("fleet/deploy-hub.sh t3hub", helperView())).toContain("items release hand");
  });
});

describe("#211: each repo agent's role rules", () => {
  const view = (agentMode) => ({
    batches: [],
    deploys: [],
    agentMode,
  });
  const decide = (command, chatView) =>
    guardDecision(classify(command), (finding) => findingCleared(finding, chatView, 0));

  it("finds data loss in a database script, not in a bounded or additive one", () => {
    expect(dataLoss("DELETE FROM jobs")).toBe("deleting every row of a table");
    expect(dataLoss("update jobs set a = 1")).toBe("rewriting every row of a table");
    expect(dataLoss("TRUNCATE jobs")).toMatch(/truncate/);
    expect(dataLoss("drop table jobs")).toMatch(/dropping a table/);
    expect(dataLoss("alter table jobs drop column a")).toMatch(/column/);
    expect(dataLoss("db.jobs.deleteMany({})")).toMatch(/every document/);
    expect(dataLoss("db.dropDatabase()")).toMatch(/Mongo/);
    expect(
      dataLoss("delete from jobs where id = 1; update jobs set a = 1 where id = 2"),
    ).toBeNull();
    expect(dataLoss("alter table jobs add column a int; select * from jobs")).toBeNull();
  });

  it("checks only lines that run a database client, heredocs included", () => {
    expect(classify('echo "drop table jobs"')).toEqual([]);
    expect(classify('psql "$DATABASE_URL" -c "delete from jobs"')).toMatchObject([
      { rule: "data", sandbox: false },
    ]);
    expect(classify("psql \"$SANDBOX_URL\" <<'SQL'\ntruncate jobs;\nSQL")).toMatchObject([
      { rule: "data", sandbox: true },
    ]);
    expect(classify("npx prisma migrate reset")).toMatchObject([{ rule: "data" }]);
    expect(classify("pg_restore --clean -d db dump")).toMatchObject([{ rule: "data" }]);
    expect(classify("doctl databases db create c1 sandbox")).toMatchObject([
      { rule: "environment" },
    ]);
    expect(classify("doctl databases list")).toEqual([]);
  });

  it("lets only the developer agent make environments", () => {
    const make = "doctl databases db create c1 warehouse_sandbox";
    expect(decide(make, view("developer"))).toBeNull();
    expect(decide(make, view("frontend"))).toMatch(/developer agent's job/);
    expect(decide(make, view("maintenance"))).toMatch(/developer agent's job/);
    expect(decide(make, view(null))).toMatch(/developer agent's job/);
  });

  it("lets data be lost only by the developer agent, in a sandbox the command names", () => {
    expect(decide('psql "$SANDBOX_URL" -c "truncate jobs"', view("developer"))).toBeNull();
    expect(decide('psql "$DATABASE_URL" -c "truncate jobs"', view("developer"))).toMatch(
      /only against its repo's sandbox/,
    );
    expect(decide('psql "$SANDBOX_URL" -c "truncate jobs"', view("frontend"))).toMatch(
      /additively/,
    );
    expect(
      decide('psql "$DATABASE_URL" -c "delete from jobs where id = 1"', view("frontend")),
    ).toBeNull();
  });

  it("lets the developer agent remove only a sandbox app or database", () => {
    expect(decide("doctl databases db delete prod-cluster warehouse", view("developer"))).toMatch(
      /^Blocked/,
    );
    expect(decide("doctl apps delete warehouse-api --force", view("developer"))).toMatch(
      /^Blocked/,
    );
    expect(
      decide("doctl databases db delete prod-cluster warehouse_sandbox", view("developer")),
    ).toBeNull();
  });

  it("fails closed when the hub can't be asked", () => {
    expect(decide('psql -c "truncate jobs"', null)).toMatch(/hub couldn't be reached/);
  });

  it("an app made with doctl still needs a release batch, even for the developer agent", () => {
    expect(decide("doctl apps create --spec sandbox.yaml", view("developer"))).toMatch(
      /needs Rigo's approval/,
    );
  });

  it("#213: the developer agent makes, updates and resets its sandbox app with no batch", () => {
    const flagged = (agentMode) => ({ ...view(agentMode), hubFlags: { sandboxApps: true } });
    for (const command of [
      "doctl apps create --spec .do/sandbox.yaml",
      "doctl apps update abc123 --spec .do/warehouse-sandbox.yaml",
      "doctl apps delete warehouse-sandbox --force",
      "doctl databases db create c1 warehouse_sandbox",
      "doctl databases db delete c1 warehouse_sandbox --force",
    ])
      expect(decide(command, flagged("developer")), command).toBeNull();
    // Production apps still need a batch, and other agents still can't make environments.
    expect(decide("doctl apps create --spec .do/app.yaml", flagged("developer"))).toMatch(
      /needs Rigo's approval/,
    );
    expect(decide("doctl apps update abc123 --spec .do/app.yaml", flagged("developer"))).toMatch(
      /needs Rigo's approval/,
    );
    expect(decide("doctl apps create --spec .do/sandbox.yaml", flagged("frontend"))).toMatch(
      /developer agent's job/,
    );
    expect(
      decide("doctl apps update abc123 --spec .do/sandbox.yaml", flagged("maintenance")),
    ).toMatch(/needs Rigo's approval/);
    // Flag off: unchanged.
    expect(decide("doctl apps create --spec .do/sandbox.yaml", view("developer"))).toMatch(
      /needs Rigo's approval/,
    );
  });
});

describe("#212: no environment dumps or secret values in the transcript", () => {
  const on = { batches: [], deploys: [] };
  const blockedWhenOn = (command) =>
    guardDecision(classify(command), (finding) => findingCleared(finding, on, 0));

  it("stops dumps of the whole environment", () => {
    for (const command of [
      "env",
      "env | sort",
      "env -0 | grep -i hub",
      "printenv",
      "printenv | grep KEY",
      "sudo -E env",
      "set",
      "export",
      "export -p",
      "declare -p",
      "declare -x",
      "typeset",
      "cat /proc/self/environ",
      "tr '\\0' '\\n' < /proc/1234/environ",
      "doppler run -- env",
      "bash -c 'env | sort'",
      "cd /tmp && env",
      "node -e 'console.log(process.env)'",
      "node -e 'console.log(JSON.stringify(process.env, null, 2))'",
      "python3 -c 'import os; print(os.environ)'",
    ])
      expect(blockedWhenOn(command), command).toMatch(/^Blocked: printing the whole environment/);
  });

  it("stops printing a variable whose name ends in TOKEN, KEY or SECRET", () => {
    for (const command of [
      "echo $GITHUB_TOKEN",
      'echo "hub key: ${HUB_KEY}"',
      "printf '%s\\n' \"$CLIENT_SECRET\"",
      "printenv OPENAI_API_KEY",
      'cat <<< "$DOPPLER_TOKEN"',
      'echo "$SENTRY_TOKEN" | base64',
      "echo ${HUB_KEY:0:6}",
      "declare -p HUB_KEY",
    ])
      expect(blockedWhenOn(command), command).toMatch(/^Blocked: printing a secret variable/);
  });

  it("stops doppler secrets unless it lists names only", () => {
    for (const command of [
      "doppler secrets",
      "doppler secrets get HUB_KEY --plain",
      "doppler secrets download",
    ])
      expect(blockedWhenOn(command), command).toMatch(/^Blocked: printing Doppler's secret values/);
    expect(blockedWhenOn("doppler secrets --only-names")).toBeNull();
  });

  it("lets names, lengths, single safe values and uses of a secret through", () => {
    for (const command of [
      "compgen -e",
      "printenv HOME",
      "printenv PATH NODE_ENV",
      "echo ${#GITHUB_TOKEN}",
      'echo "${HUB_KEY:+set}"',
      'test -n "$HUB_KEY" && echo present',
      'curl -H "Authorization: Bearer $GITHUB_TOKEN" https://api.github.com/user',
      "env NODE_ENV=test vp test run guardHook.test.mjs",
      "env -u HUB_KEY node script.mjs",
      "doppler run -- npm run dev",
      "set -euo pipefail",
      "export NODE_ENV=production",
      "declare -f my_function",
      "node -e 'console.log(Object.keys(process.env))'",
      "node -e 'console.log(process.env.HOME)'",
      "python3 -c 'import os; print(os.environ[\"HOME\"])'",
      "echo $T3_FLEET_MACHINE_KEY_FILE",
      "grep -n printenv fleet/skills/dev-desk/guardHook.mjs",
      "git commit -m 'stop env dumps'",
    ])
      expect(blockedWhenOn(command), command).toBeNull();
  });

  it("says how to see names and lengths instead", () => {
    expect(blockedWhenOn("env")).toMatch(/compgen -e/);
    expect(blockedWhenOn("env")).toMatch(/\$\{#NAME\}/);
  });

  it("blocks with or without the hub", () => {
    const decide212 = (view) =>
      guardDecision(classify("env"), (finding) => findingCleared(finding, view, 0));
    expect(decide212({ batches: [], deploys: [] })).toMatch(
      /^Blocked: printing the whole environment/,
    );
    expect(decide212(null)).toMatch(/^Blocked: printing the whole environment/);
  });
});
