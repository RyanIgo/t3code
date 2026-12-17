import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";

import { render } from "../../../test/render";
import { WorkItemsPanel } from "./WorkItemsPanel";

const finding = (id: string, claim: string, more: Record<string, unknown> = {}) => ({
  id,
  severity: "false-claim",
  claim,
  evidence: "GET /fleet/whoami → build 1111111, the merge is 2222222",
  origin: "t3code#12",
  at: "2026-12-17T10:00:00.000Z",
  state: "with-agent",
  reply: null,
  sentBack: null,
  ...more,
});

it("shows a chat's auditor findings as the agent's, with nothing waiting on Rigo", async () => {
  const findings = [
    finding("f1", "Said #12 is live; production runs an older build"),
    finding("f2", "Said the card was posted; the item has none", {
      state: "answered",
      reply: { outcome: "fixed", text: "Posted the card on #14", evidence: "items show" },
    }),
    finding("f3", "Promised a follow-up note that never came", {
      severity: "unkept-promise",
      state: "sent-back",
      sentBack: { at: "2026-12-17T11:00:00.000Z", text: "The note still isn't there" },
    }),
  ];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if (url.includes("/fleet/whoami")) return json({ login: "x", owner: true });
    if (url.includes("/fleet/workitems/")) return json({ items: [], findings });
    return new Response("no", { status: 404 });
  });
  using _hub = { [Symbol.dispose]: () => void vi.unstubAllGlobals() };
  // Half of a laptop window.
  await page.viewport(720, 900);
  await using screen = await render(
    <WorkItemsPanel
      threadRef={{
        environmentId: EnvironmentId.make("env-1"),
        threadId: ThreadId.make("thread-findings"),
      }}
      title="Hub"
      working={false}
      item={null}
    />,
  );
  await screen.getByText("3 findings with the agent").click();
  await expect.element(screen.getByText("Nothing waiting on you here.")).toBeVisible();
  await expect.element(screen.getByText("Said #12 is live", { exact: false })).toBeVisible();
  await expect.element(screen.getByText("Posted the card on #14")).toBeVisible();
  await expect.element(screen.getByText("The note still isn't there")).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(720);
});
