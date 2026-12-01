import { expect, it } from "vite-plus/test";

import { hubStatus } from "./workStatus.hub";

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
  });
  expect(rows.find((row) => row.key === "sheet:s1")).toMatchObject({
    verb: "Test",
    holder: "rigo",
    href: "https://hub.test/board?stage=test&id=s1",
  });
  expect(rows.find((row) => row.key === "sheet:s2")?.holder).not.toBe("rigo");
});
