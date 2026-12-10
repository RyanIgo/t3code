import { describe, expect, it } from "vite-plus/test";

import { settle } from "./settle";

describe("settle", () => {
  it("runs done after the work and passes its value on", async () => {
    const calls: string[] = [];
    const value = await settle(
      async () => {
        calls.push("work");
        return 7;
      },
      () => calls.push("done"),
    );
    expect(value).toBe(7);
    expect(calls).toEqual(["work", "done"]);
  });

  it("runs done when the work fails, and still rejects", async () => {
    let done = false;
    await expect(
      settle(
        async () => {
          throw new Error("no");
        },
        () => {
          done = true;
        },
      ),
    ).rejects.toThrow("no");
    expect(done).toBe(true);
  });
});
