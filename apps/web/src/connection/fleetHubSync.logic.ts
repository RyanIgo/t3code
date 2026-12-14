/**
 * Fleet fork: three-way merge of connection catalogs shared through the hub. `base` is what
 * this device last synced, `local` its new list, `remote` the hub's current list. Changes on
 * either side survive; for the same entry, this device wins.
 */
type CatalogDocument = Record<string, unknown>;

const KEYED_LISTS: Record<string, (entry: Record<string, unknown>) => string> = {
  targets: (entry) => String(entry.connectionId),
  profiles: (entry) => String(entry.connectionId),
  credentials: (entry) => String(entry.connectionId),
  remoteDpopTokens: (entry) => String(entry.environmentId),
  githubRoutingPermissions: (entry) =>
    `${String(entry.environmentId)}\u0000${String(entry.connectionKey)}`,
};
const VALUE_LISTS = ["disabledEnvironmentIds"];

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

function mergeList<T>(
  base: ReadonlyArray<T>,
  local: ReadonlyArray<T>,
  remote: ReadonlyArray<T>,
  keyOf: (entry: T) => string,
): T[] {
  const baseByKey = new Map(base.map((entry) => [keyOf(entry), entry] as const));
  const remoteByKey = new Map(remote.map((entry) => [keyOf(entry), entry] as const));
  const localKeys = new Set(local.map(keyOf));
  const merged: T[] = [];
  for (const entry of local) {
    const key = keyOf(entry);
    // Deleted on the hub and untouched here: the deletion stands.
    const unchangedHere = baseByKey.has(key) && same(baseByKey.get(key), entry);
    if (!remoteByKey.has(key) && unchangedHere) continue;
    // Unchanged here since the last sync: the hub's copy is newer or the same (an old tab
    // put back expired machine logins over freshly paired ones).
    merged.push(unchangedHere && remoteByKey.has(key) ? (remoteByKey.get(key) as T) : entry);
  }
  for (const entry of remote) {
    const key = keyOf(entry);
    if (localKeys.has(key)) continue;
    // Missing here but known before: deleted on this device.
    if (baseByKey.has(key)) continue;
    merged.push(entry);
  }
  return merged;
}

const listOf = (document: CatalogDocument | null, field: string): unknown[] => {
  const value = document?.[field];
  return Array.isArray(value) ? value : [];
};

export function mergeCatalogDocuments(
  base: CatalogDocument | null,
  local: CatalogDocument,
  remote: CatalogDocument,
): CatalogDocument {
  const merged: CatalogDocument = { ...remote, ...local };
  for (const [field, keyOf] of Object.entries(KEYED_LISTS)) {
    if (!(field in local) && !(field in remote)) continue;
    merged[field] = mergeList(
      listOf(base, field) as Record<string, unknown>[],
      listOf(local, field) as Record<string, unknown>[],
      listOf(remote, field) as Record<string, unknown>[],
      keyOf,
    );
  }
  for (const field of VALUE_LISTS) {
    merged[field] = mergeList(
      listOf(base, field),
      listOf(local, field),
      listOf(remote, field),
      (value) => String(value),
    );
  }
  return merged;
}

const isDeviceBound = (entry: unknown) =>
  (entry as { credential?: { _tag?: unknown } } | null)?.credential?._tag ===
  "DpopConnectionCredential";

/**
 * What the hub may share: a device-bound (DPoP) login only works on the device that paired it,
 * so it and the relay's device-bound tokens never leave this device.
 */
export function sharedCatalog(document: CatalogDocument): CatalogDocument {
  const shared: CatalogDocument = { ...document };
  if (Array.isArray(document.credentials)) {
    shared.credentials = document.credentials.filter((entry) => !isDeviceBound(entry));
  }
  if (Array.isArray(document.remoteDpopTokens)) shared.remoteDpopTokens = [];
  return shared;
}

/**
 * The hub's list with this device's own device-bound logins kept, for machines the hub has no
 * login for, so a reload does not sign this device out of a machine it paired for itself.
 */
export function withDeviceLogins(
  hub: CatalogDocument,
  device: CatalogDocument | null,
): CatalogDocument {
  const own = listOf(device, "credentials").filter(isDeviceBound) as Record<string, unknown>[];
  const ownRelay = listOf(device, "remoteDpopTokens");
  if (own.length === 0 && ownRelay.length === 0) return hub;
  const hubCredentials = listOf(hub, "credentials") as Record<string, unknown>[];
  const covered = new Set(hubCredentials.map((entry) => String(entry.connectionId)));
  return {
    ...hub,
    credentials: [
      ...hubCredentials,
      ...own.filter((entry) => !covered.has(String(entry.connectionId))),
    ],
    ...(ownRelay.length > 0 ? { remoteDpopTokens: ownRelay } : {}),
  };
}

/**
 * The hub's saved text as this device keeps it: never another device's device-bound logins or
 * relay tokens (an older hub may still serve them), with this device's own added back.
 */
export function hubTextForDevice(hubText: string, deviceText: string | null): string {
  const parseText = (text: string | null): CatalogDocument | null => {
    try {
      const value: unknown = text === null ? null : JSON.parse(text);
      return value !== null && typeof value === "object" && !Array.isArray(value)
        ? (value as CatalogDocument)
        : null;
    } catch {
      return null;
    }
  };
  const hub = parseText(hubText);
  if (hub === null) return hubText;
  const kept = JSON.stringify(withDeviceLogins(sharedCatalog(hub), parseText(deviceText)));
  return kept === JSON.stringify(hub) ? hubText : kept;
}

export function countTargets(document: CatalogDocument | null): number {
  return listOf(document, "targets").length;
}

/** Whether `merged` holds anything this device's own list lacks, so a reload would show more. */
export function hasRemoteAdditions(local: CatalogDocument, merged: CatalogDocument): boolean {
  return Object.entries(KEYED_LISTS).some(([field, keyOf]) => {
    const localKeys = new Set((listOf(local, field) as Record<string, unknown>[]).map(keyOf));
    return (listOf(merged, field) as Record<string, unknown>[]).some(
      (entry) => !localKeys.has(keyOf(entry)),
    );
  });
}

/** "45s", "12m", "3h", "2d": how long ago the hub last synced. */
export function formatSyncAge(since: string | null, nowMs: number): string | null {
  if (!since) return null;
  const startedMs = Date.parse(since);
  if (Number.isNaN(startedMs)) return null;
  const seconds = Math.max(0, Math.floor((nowMs - startedMs) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}
