import { describe, expect, it } from "vite-plus/test";

import { failureText } from "./failureText.mjs";

describe("failureText", () => {
  it("reports the error lines, not the warnings a build prints first", () => {
    const stderr = [
      '[plugin rolldown:vite-resolve] Module "url" has been externalized for browser compatibility, imported by "/x/zip.js".',
      "(!) Some chunks are larger than 500 kB after minification.",
      "src/a.ts(3,1): error TS2304: Cannot find name 'foo'.",
      " ELIFECYCLE  Command failed with exit code 2.",
    ].join("\n");
    expect(failureText({ stderr })).toBe(
      "src/a.ts(3,1): error TS2304: Cannot find name 'foo'.\nELIFECYCLE  Command failed with exit code 2.",
    );
  });
  it("finds an error printed on stdout when stderr holds only warnings", () => {
    const stderr = 'Module "url" has been externalized for browser compatibility';
    const stdout = "building…\n✗ Build failed in 9.1s\nerror during build: Could not resolve './x'";
    expect(failureText({ stderr, stdout })).toBe(
      "✗ Build failed in 9.1s\nerror during build: Could not resolve './x'",
    );
  });
  it("falls back to the last lines, and keeps the end when it is long", () => {
    expect(failureText({ stderr: "warming up\nsomething odd happened" })).toBe(
      "warming up\nsomething odd happened",
    );
    expect(failureText({ message: `error: ${"x".repeat(900)}` }, 50)).toMatch(/^….{50}$/);
  });
});
