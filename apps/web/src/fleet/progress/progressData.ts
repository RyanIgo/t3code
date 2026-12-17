import { useQuery } from "@tanstack/react-query";

import { keyForPath } from "../hubKeys";
import { hubQueryClient } from "../hubQueryClient";
import { type History, parseHistory, type ProgressRange } from "./progress.logic";

/** `missing`: this hub keeps no history (its flag is off, or it is an older hub). */
type HistoryAnswer =
  | { readonly kind: "history"; readonly history: History }
  | { readonly kind: "missing" };

async function readHistory(path: string): Promise<HistoryAnswer> {
  const response = await fetch(path, {
    cache: "no-store",
    credentials: "same-origin",
    signal: AbortSignal.timeout(30_000),
  });
  // Without the route the hub answers its web page, or 404.
  const json = response.headers.get("content-type")?.includes("application/json") === true;
  if (response.status === 404 || (response.ok && !json)) return { kind: "missing" };
  if (!response.ok) throw new Error(String(response.status));
  const history = parseHistory(await response.json());
  if (history === null) throw new Error("bad answer");
  return { kind: "history", history };
}

/** The hub's history for a range, and what `repo` delivered when one is named. */
export function useHistoryReport(
  range: Pick<ProgressRange, "from" | "to">,
  repo: string | undefined,
) {
  const params = new URLSearchParams({ from: range.from, to: range.to, ...(repo ? { repo } : {}) });
  const path = `/fleet/history?${params.toString()}`;
  return useQuery(
    { queryKey: keyForPath(path), queryFn: () => readHistory(path), staleTime: 60_000 },
    hubQueryClient,
  );
}
