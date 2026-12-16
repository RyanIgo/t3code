import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";

import { render } from "../../../test/render";
import { DeploysView } from "./DeploysView";
import { parseItemsMeta } from "./workItems";

const NOW = new Date("2026-12-16T16:40:00.000Z");
const show = (body: Record<string, unknown>) => {
  const meta = parseItemsMeta({ hubFlags: { deployNext: true }, ...body });
  const onRequest = vi.fn(async () => undefined);
  const onCancel = vi.fn(async () => undefined);
  const screen = render(
    <DeploysView
      deploys={meta.deploys}
      batches={meta.batches}
      gate={meta.deployGate}
      deployNext={meta.deployNext}
      releaseReady={meta.releaseReady ?? null}
      items={[]}
      now={NOW}
      onDecide={async () => undefined}
      onOverride={async () => undefined}
      onRequest={onRequest}
      onCancel={onCancel}
      onOpenItem={() => undefined}
    />,
    { router: false },
  );
  return { screen, onRequest, onCancel };
};
const running = {
  id: "d48",
  number: 48,
  status: "running",
  requestedAt: "2026-12-16T16:00:00.000Z",
};
const batch = { id: "b49", number: 49, status: "proposed", summary: "Next", items: [190] };

it("Deploy next queues the waiting batch while a deploy runs", async () => {
  await page.viewport(700, 900);
  const { screen: shown, onRequest } = show({
    deploys: [running],
    batches: [batch],
    deployGate: { batch: "b49", batchNumber: 49 },
  });
  await using screen = await shown;
  await screen.getByRole("button", { name: "Deploy next" }).click();
  expect(onRequest).toHaveBeenCalledWith("wait", undefined, "b49");
});

it("shows what goes next, with Undo", async () => {
  const { screen: shown, onCancel } = show({
    deploys: [running, { id: "d49", number: 49, status: "queued", requestBatch: "b49" }],
    batches: [{ ...batch, status: "approved" }],
  });
  await using screen = await shown;
  await expect.element(screen.getByText("Batch #49 goes next, when deploy #48 ends")).toBeVisible();
  await screen.getByRole("button", { name: "Undo" }).click();
  expect(onCancel).toHaveBeenCalledOnce();
});

it("a live release with a busy machine: the install is a line on it, and gray says why", async () => {
  const { screen: shown } = show({
    deploys: [
      {
        ...running,
        status: "done",
        finishedAt: "2026-12-16T16:20:00.000Z",
        followUps: [{ machine: "BB-Igo", installedAt: null }],
      },
    ],
  });
  await using screen = await shown;
  await expect.element(screen.getByText("BB-Igo installs when its chat is idle")).toBeVisible();
  await expect.element(screen.getByText("Nothing has passed yet")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Deploy now" })).toBeDisabled();
});

it("a hub without the flag keeps the old buttons", async () => {
  const { screen: shown } = show({ hubFlags: {}, deploys: [running] });
  await using screen = await shown;
  await expect.element(screen.getByRole("button", { name: "Deploy now" })).toBeDisabled();
  await expect.element(screen.getByText("Deploy next")).not.toBeInTheDocument();
});
