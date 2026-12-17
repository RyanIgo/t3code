/**
 * Fleet fork: release flags for the T3 server. The same release-flags.json the web app
 * reads; a server can't see who is viewing, so: Dev is on only when the server runs from source
 * (a dev server), Me and Everyone are on everywhere (every fleet machine's T3 is the hub owner's).
 * An unknown or malformed flag is off.
 */
import flagsFile from "../../../../release-flags.json" with { type: "json" };

export function serverFlagOn(
  file: unknown,
  name: string,
  server: { readonly devBuild: boolean },
): boolean {
  const flags = (file as { flags?: Record<string, unknown> } | null)?.flags ?? {};
  const stage = (flags[name] as { stage?: unknown } | undefined)?.stage;
  if (stage === "dev") return server.devBuild;
  return stage === "me" || stage === "everyone";
}

/**
 * Whether the named flag in release-flags.json is on for this server.
 * @public Kept for the next server-side release flag; none is gated right now.
 */
export const releaseFlagOn = (name: string, devBuild: boolean) =>
  serverFlagOn(flagsFile, name, { devBuild });
