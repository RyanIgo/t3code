import { HUB_UNREACHABLE, noteSaveRefused, noteSaveWorked } from "./hubStoreState";

/**
 * Fleet fork (#99): the one way to write to the fleet hub (same origin). POSTs `body` as JSON
 * and returns the hub's JSON answer; a refusal throws with the hub's own reason.
 */
export async function postHub<T = unknown>(
  path: string,
  body?: unknown,
  options: { readonly signal?: AbortSignal } = {},
): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  const answer = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (response.status === 503 && answer.error === HUB_UNREACHABLE) {
    // The hub is read-only: the banner says so, and the refusal keeps the hub's own words.
    noteSaveRefused();
    throw new Error(HUB_UNREACHABLE);
  }
  if (!response.ok) throw new Error(answer.error ?? `The hub answered ${response.status}`);
  noteSaveWorked();
  return answer;
}
