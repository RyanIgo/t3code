import { describe, expect, it } from "vite-plus/test";

import {
  batchCleared,
  classify,
  findingCleared,
  guardDecision,
  recentlyDeployed,
} from "./guardHook.mjs";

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
