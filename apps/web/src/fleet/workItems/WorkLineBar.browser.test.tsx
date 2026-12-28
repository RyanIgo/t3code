import { expect, it, vi } from "vite-plus/test";

import "../../index.css";

import { render } from "../../../test/render";
import { WorkLineView } from "./WorkLineBar";

const base = { app: null, threadId: "t1", saved: 0, pickup: "today at 7:00 PM" } as const;

it("a Developer chat shows its line and Pause; Pause asks for Later", async () => {
  const onMode = vi.fn();
  await using screen = await render(
    <WorkLineView {...base} role="developer" mode="realtime" onMode={onMode} />,
  );
  await expect
    .element(screen.getByText("builds the charter milestone by milestone", { exact: false }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Pause" }).click();
  expect(onMode).toHaveBeenCalledWith("later");
});

it("an old Hands-on setting reads as not paused", async () => {
  await using screen = await render(
    <WorkLineView {...base} role="frontend" mode="handson" onMode={vi.fn()} />,
  );
  await expect.element(screen.getByRole("button", { name: "Pause" })).toBeVisible();
});

it("a plain chat has no line, only Pause", async () => {
  await using screen = await render(
    <WorkLineView {...base} role={null} mode="handson" onMode={vi.fn()} />,
  );
  await expect.element(screen.getByRole("button", { name: "Pause" })).toBeVisible();
  expect(document.querySelector("[data-work-line]")?.textContent?.trim()).toBe("Pause");
});

it("paused: saved notes, Send all and Resume back to the type's way", async () => {
  const onMode = vi.fn();
  const run = vi.fn(async () => undefined);
  await using screen = await render(
    <WorkLineView
      {...base}
      role="maintenance"
      mode="later"
      saved={3}
      onMode={onMode}
      sendAll={{ canSend: true, run }}
    />,
  );
  await expect.element(screen.getByText("3 notes saved", { exact: false })).toBeVisible();
  await screen.getByRole("button", { name: "Send all" }).click();
  expect(run).toHaveBeenCalled();
  await screen.getByRole("button", { name: "Resume" }).click();
  expect(onMode).toHaveBeenCalledWith("realtime");
});
