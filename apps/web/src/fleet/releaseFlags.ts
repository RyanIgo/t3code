import { Option, Schema } from "effect";

import flagsFile from "../../../../release-flags.json";
import { createHubResource } from "./hubResource";

/**
 * Fleet fork: release flags. Unfinished work ships hidden behind a flag named in
 * release-flags.json at the repo root, and is turned on stage by stage: Dev (dev builds only),
 * Me (live, for the hub's owners only), Everyone. A stage changes with a deploy.
 */
export const FLAG_STAGES = [
  { id: "dev", label: "Dev" },
  { id: "me", label: "Me" },
  { id: "everyone", label: "Everyone" },
] as const;
export type FlagStage = (typeof FLAG_STAGES)[number]["id"];

export interface ReleaseFlag {
  readonly stage: FlagStage;
  readonly what: string;
  readonly item: string | null;
}

const isStage = (value: unknown): value is FlagStage =>
  FLAG_STAGES.some((stage) => stage.id === value);

/** The flags as the code knows them; a malformed entry reads as Dev (hidden on live). */
export function parseFlags(file: unknown): ReadonlyMap<string, ReleaseFlag> {
  const flags = (file as { flags?: Record<string, unknown> } | null)?.flags ?? {};
  const map = new Map<string, ReleaseFlag>();
  for (const [name, raw] of Object.entries(flags)) {
    const entry = (raw ?? {}) as Record<string, unknown>;
    map.set(name, {
      stage: isStage(entry.stage) ? entry.stage : "dev",
      what: typeof entry.what === "string" ? entry.what : "",
      item: typeof entry.item === "string" ? entry.item : null,
    });
  }
  return map;
}

export const RELEASE_FLAGS = parseFlags(flagsFile);

/** Work Item #2 "Work Items in the Review window" (Dev platform: front-end with Rigo). */
export const WORK_ITEMS_FLAG = "3674a7af3f5c";

/** Whether a flag at `stage` is on for this viewer. An unknown flag is off. */
export function flagOn(
  stage: FlagStage | undefined,
  viewer: { readonly devBuild: boolean; readonly owner: boolean },
): boolean {
  if (stage === undefined) return false;
  if (viewer.devBuild) return true;
  return stage === "everyone" || (stage === "me" && viewer.owner);
}

/** Work Item #94 "Screens never hang: Pass/Fail, errors, phone links". */
export const NEVER_HANG_FLAG = "ecd073ff3225";

const Whoami = Schema.Struct({ owner: Schema.optional(Schema.Boolean) });
const decodeWhoami = Schema.decodeUnknownOption(Whoami);
/** #94: re-read every minute, so a failed first read recovers without a reload. */
const WHOAMI_REFRESH_MS = 60_000;
const whoami = createHubResource(
  "/fleet/whoami",
  (body) => Option.getOrNull(decodeWhoami(body))?.owner === true,
  false,
  WHOAMI_REFRESH_MS,
  { refreshWhen: () => releaseFlagOnNow(NEVER_HANG_FLAG) },
);

/** Whether flag `name` is on now, outside React (store code). Same rule as useReleaseFlag. */
export function releaseFlagOnNow(name: string): boolean {
  return flagOn(RELEASE_FLAGS.get(name)?.stage, {
    devBuild: import.meta.env.DEV,
    owner: whoami.current(),
  });
}

/** Whether the release flag `name` is on here. Off the hub, only Everyone flags are on. */
export function useReleaseFlag(name: string): boolean {
  const owner = whoami.useValue();
  return flagOn(RELEASE_FLAGS.get(name)?.stage, { devBuild: import.meta.env.DEV, owner });
}

/**
 * The stage to mark on screen for flag `name`: shown while the work is on here but not yet
 * released to everyone (Dev in a dev build, Me for the owner on live), else null.
 */
export function flagMarkStage(
  stage: FlagStage | undefined,
  viewer: { readonly devBuild: boolean; readonly owner: boolean },
): FlagStage | null {
  if (stage === undefined || stage === "everyone" || !flagOn(stage, viewer)) return null;
  return stage;
}

export function useFlagMark(name: string): FlagStage | null {
  const owner = whoami.useValue();
  return flagMarkStage(RELEASE_FLAGS.get(name)?.stage, { devBuild: import.meta.env.DEV, owner });
}
