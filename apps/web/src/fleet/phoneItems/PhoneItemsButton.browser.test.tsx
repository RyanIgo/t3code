import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import "../../index.css";

const phone = { isMobile: true };

vi.mock(import("~/components/ui/sidebar"), async (importOriginal) => ({
  ...(await importOriginal()),
  useSidebar: (() => ({ isMobile: phone.isMobile })) as never,
}));
vi.mock(import("../onHub"), async (importOriginal) => ({
  ...(await importOriginal()),
  useOnHub: () => true,
  useHubOwner: () => true,
}));
vi.mock(import("../workItems/workItemsStore"), async (importOriginal) => ({
  ...(await importOriginal()),
  useWorkItems: (() => ({ items: [] })) as never,
}));
vi.mock(import("../artifacts/chatArtifactsData"), async (importOriginal) => ({
  ...(await importOriginal()),
  useChatArtifacts: () => ({ charters: [], artifacts: [] }),
  useMyNotes: () => ({ notes: [], refused: false }),
  reloadMyNotes: async () => {},
}));

import { render } from "../../../test/render";
import { PhoneItemsButton } from "./PhoneItemsButton";

const threadRef = { environmentId: EnvironmentId.make("e1"), threadId: ThreadId.make("t1") };

it("puts Artifacts beside Items in the narrow chat header and opens the pop-up", async () => {
  phone.isMobile = true;
  await using screen = await render(<PhoneItemsButton threadRef={threadRef} />);
  await expect.element(screen.getByRole("button", { name: "Work Items" })).toBeVisible();
  const artifacts = screen.getByRole("button", { name: "Artifacts: 0 active" });
  await expect.element(artifacts).toBeVisible();
  await artifacts.click();
  await expect.element(screen.getByRole("heading", { name: "Artifacts" })).toBeVisible();
});

it("leaves the wide header to the Chat · Artifacts · Work Items switch", async () => {
  phone.isMobile = false;
  await using screen = await render(<PhoneItemsButton threadRef={threadRef} />);
  await expect
    .element(screen.getByRole("button", { name: "Artifacts: 0 active" }))
    .not.toBeInTheDocument();
});
