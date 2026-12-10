import { describe, expect, it } from "vite-plus/test";

import { batchCleared, classify, guardDecision } from "./guardHook.mjs";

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
      "bash fleet/install-client.sh --skills-only",
      `${desk} items deploy start "merging"`,
      "git push origin fleet/main",
      "curl -X POST https://hub/fleet/updates/request",
    ]) {
      expect(rules(command), command).toContain("release");
      expect(decide(command, false), command).toMatch(/needs Rigo's approval.*no release batch/);
      expect(decide(command, undefined), command).toMatch(/couldn't be reached/);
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
});
