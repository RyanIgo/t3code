import { useQuery } from "@tanstack/react-query";

import { keyForPath } from "../hubKeys";
import { hubQueryClient } from "../hubQueryClient";
import { parseSummary, type Summary } from "./summary.logic";

/** `missing`: this hub has no summary yet (an older hub, or its flag is off there). */
type SummaryAnswer =
  | { readonly kind: "summary"; readonly summary: Summary }
  | { readonly kind: "missing" };

async function readSummary(path: string): Promise<SummaryAnswer> {
  const response = await fetch(path, {
    cache: "no-store",
    credentials: "same-origin",
    signal: AbortSignal.timeout(30_000),
  });
  // Without the route the hub answers its web page, or 404.
  const json = response.headers.get("content-type")?.includes("application/json") === true;
  if (response.status === 404 || (response.ok && !json)) return { kind: "missing" };
  if (!response.ok) throw new Error(String(response.status));
  const summary = parseSummary(await response.json());
  if (summary === null) throw new Error("bad answer");
  return { kind: "summary", summary };
}

/** The hub's Friday summary for these New York days. */
export function useFridaySummary(range: { readonly from: string; readonly to: string }) {
  const path = `/fleet/summary?${new URLSearchParams(range).toString()}`;
  return useQuery(
    { queryKey: keyForPath(path), queryFn: () => readSummary(path), staleTime: 60_000 },
    hubQueryClient,
  );
}
