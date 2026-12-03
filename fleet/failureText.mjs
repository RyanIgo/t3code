/**
 * What the Machines page shows for a failed update or install: the error lines of the output,
 * not its first 500 characters (a build prints warnings first, which hid the real error).
 */
const NOISE =
  /externalized for browser compatibility|chunks are larger than|codeSplitting|chunkSizeWarningLimit|^\s*at /i;
const ERROR = /\berror\b|\bfailed\b|ERR_|ELIFECYCLE|not found|cannot find|No usable/i;

export function failureText(error, limit = 500) {
  // A build may print its error on stdout while stderr holds only warnings: read both.
  const both = [error?.stderr, error?.stdout].filter(Boolean).join("\n");
  const text = String(both || error?.message || error || "")
    .replace(/\x1b\[[0-9;]*m/g, "")
    .trim();
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const errors = lines.filter((line) => ERROR.test(line) && !NOISE.test(line));
  const picked = (errors.length > 0 ? errors : lines.filter((line) => !NOISE.test(line))).slice(-6);
  const result = (picked.length > 0 ? picked : lines.slice(-6)).join("\n");
  return result.length > limit ? `…${result.slice(-limit)}` : result;
}
