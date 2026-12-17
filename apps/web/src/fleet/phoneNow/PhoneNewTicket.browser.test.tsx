import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";

import { render } from "../../../test/render";
import { PhoneNewTicket } from "./PhoneNewTicket";

it("opened from the side panel, covers the chat's details box", async () => {
  await page.viewport(1200, 900);
  using _fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => Response.json({ projects: [] }));
  await using _screen = await render(
    <>
      <div className="relative z-10">
        <PhoneNewTicket panel onClose={() => {}} />
      </div>
      <aside className="fixed end-2 top-20 z-20 h-96 w-72 bg-card">Details box</aside>
    </>,
  );
  const form = page.getByRole("heading", { name: "New ticket" });
  await expect.element(form).toBeVisible();
  const box = page.getByText("Details box").element().getBoundingClientRect();
  const onTop = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  expect(onTop?.closest("[data-keyboard-avoid]")).not.toBeNull();
});
