import { describe, expect, it } from "vite-plus/test";

import { RELEASE_FLAGS } from "../releaseFlags";
import { STEER_OFF_FLAG } from "./steerOff";

describe("#124 Steer off flag", () => {
  it("is registered, so it is off on live until a release turns it on", () => {
    expect(RELEASE_FLAGS.get(STEER_OFF_FLAG)?.item).toMatch(/^#124 /);
  });
});
