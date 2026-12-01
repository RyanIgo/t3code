import {
  type OrchestrationV2ThreadShell,
  OrchestrationV2ThreadShell as ShellSchema,
  ProjectId,
  ProviderInstanceId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { hubStatus } from "./workStatus.hub";

// As a machine sends it: the server's JSON encoding, through the wire.
const encodeShellJson = Schema.encodeSync(Schema.fromJsonString(ShellSchema));
const encodeShell = (shell: OrchestrationV2ThreadShell): unknown =>
  JSON.parse(encodeShellJson(shell));

it("gives the hub the Board's rows: an untested sheet is his, a sent one waits behind the scenes", () => {
  const counts = { total: 3, pass: 0, fail: 0, skip: 0, blocked: 0, retest: 0, noted: 0 };
  const sheet = {
    id: "s1",
    title: "#12 Sign-in stays put (PR #13)",
    updatedAt: "2026-12-01T09:00:00Z",
    thread: null,
    counts,
    env: "dev" as const,
    runnable: true,
  };
  const sent = {
    ...sheet,
    id: "s2",
    title: "#14 Map groups (PR #15)",
    counts: { ...counts, pass: 3 },
    submittedAt: "2026-12-01T09:30:00Z",
  };
  const { rows } = hubStatus({
    desk: { configured: true, syncedAt: null, error: null, initiatives: [], apps: [], items: [] },
    notesDocument: null,
    sheets: [sheet, sent],
    nowMs: Date.parse("2026-12-01T10:00:00Z"),
    origin: "https://hub.test",
    reports: [],
  });
  expect(rows.find((row) => row.key === "sheet:s1")).toMatchObject({
    verb: "Test",
    holder: "rigo",
    href: "https://hub.test/board?stage=test&id=s1",
  });
  expect(rows.find((row) => row.key === "sheet:s2")?.holder).not.toBe("rigo");
});

it("turns a machine's report into the Board's chat rows, and drops a machine gone quiet", () => {
  const at = DateTime.makeUnsafe("2026-12-01T09:50:00.000Z");
  const shell: OrchestrationV2ThreadShell = {
    id: ThreadId.make("t1"),
    projectId: ProjectId.make("p1"),
    title: "BizDev #160 story",
    providerInstanceId: ProviderInstanceId.make("claude"),
    modelSelection: { instanceId: ProviderInstanceId.make("claude"), model: "opus" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: {
      rootThreadId: ThreadId.make("t1"),
      parentThreadId: null,
      relationshipToParent: null,
    },
    forkedFrom: null,
    createdBy: "agent",
    creationSource: "mcp",
    latestRunId: null,
    activeRunId: null,
    status: "idle",
    pendingRuntimeRequest: { id: RuntimeRequestId.make("r1"), kind: "command", createdAt: at },
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 1,
    visibleItemCount: 1,
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
  const report = (receivedAt: string) => ({
    environmentId: "env-1",
    machine: "igo-dell",
    at: receivedAt,
    projects: [{ id: "p1", title: "cfe-bizdev" }],
    threads: [encodeShell(shell)],
  });
  const run = (receivedAt: string) =>
    hubStatus({
      desk: { configured: true, syncedAt: null, error: null, initiatives: [], apps: [], items: [] },
      notesDocument: null,
      sheets: [],
      nowMs: Date.parse("2026-12-01T10:00:00Z"),
      origin: "https://hub.test",
      reports: [report(receivedAt)],
    });
  expect(run("2026-12-01T09:59:30Z").machines[0]?.chats).toEqual({
    sent: 1,
    read: 1,
    listed: 1,
    problem: null,
  });
  expect(run("2026-12-01T09:59:30Z").rows).toEqual([
    expect.objectContaining({ verb: "Approve", holder: "rigo", title: "BizDev #160 story" }),
  ]);
  expect(run("2026-12-01T09:59:30Z").chats).toEqual([
    expect.objectContaining({ machine: "igo-dell", title: "BizDev #160 story", needsYou: true }),
  ]);
  expect(run("2026-12-01T09:40:00Z").chats).toEqual([]);
  expect(run("2026-12-01T09:40:00Z").rows).toEqual([]);
  expect(run("2026-12-01T09:40:00Z").machines).toEqual([
    {
      machine: "igo-dell",
      at: "2026-12-01T09:40:00Z",
      online: false,
      error: null,
      chats: { sent: 1, read: 0, listed: 0, problem: null },
    },
  ]);
});
