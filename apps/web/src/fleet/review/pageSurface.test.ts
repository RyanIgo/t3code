import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { setReviewView } from "../../components/review/reviewWindow";
import { selectActiveRightPanelSurface, useRightPanelStore } from "../../rightPanelStore";
import { closePageOnRight, showPageOnRight } from "./pageSurface";

vi.mock("../../components/review/reviewWindow", () => ({ setReviewView: vi.fn() }));

const ref = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-A"));
const active = () =>
  selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, ref)?.id ?? null;

describe("fleet Page surface", () => {
  beforeEach(() => {
    vi.mocked(setReviewView).mockClear();
    useRightPanelStore.getState().closeAllSurfaces(ref);
  });

  it("opening the Page on the right puts the chat back on the left", () => {
    showPageOnRight(ref);
    expect(active()).toBe("page");
    expect(setReviewView).toHaveBeenCalledWith("chat");
  });

  it("the Page on the left closes its copy on the right", () => {
    showPageOnRight(ref);
    closePageOnRight(ref);
    expect(active()).toBe(null);
  });
});
