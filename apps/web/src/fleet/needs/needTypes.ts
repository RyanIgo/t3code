import type { NeedType } from "./needsData";
import type { UrgentRow } from "../phoneNow/phoneNowData";

/**
 * Fleet fork (release flag 87d92b07bf36): Needs you grouped by type, in the order the hub sends
 * (its one constant), the developer and maintenance agents' rows first within a type, then
 * oldest first. A row holding several asks (a chat's questions) takes its highest type.
 */

const ALL_TYPES: ReadonlyArray<NeedType> = ["blocking", "question", "pre-release", "post-release"];

/** A row's type: its own (from the hub), else what it is. */
export function rowNeedType(row: UrgentRow, order: ReadonlyArray<NeedType>): NeedType {
  switch (row.kind) {
    case "need":
      if (row.need.type) return row.need.type;
      if (row.need.batch !== undefined) return "pre-release";
      return row.need.kind === "question" ? "question" : "blocking";
    case "asks": {
      const types = row.chat.asks.map((ask) => ask.type ?? "question");
      return highestType(types, order);
    }
    // A chat stopped on an approval can't go on; one asking a question waits for a choice.
    case "chat":
      return row.reason === "approval" ? "blocking" : "question";
    case "hotfix":
      return "blocking";
  }
}

/** The first of `types` in `order`. */
function highestType(types: ReadonlyArray<NeedType>, order: ReadonlyArray<NeedType>): NeedType {
  const rank = (type: NeedType) => {
    const at = order.indexOf(type);
    return at === -1 ? order.length : at;
  };
  return types.toSorted((a, b) => rank(a) - rank(b))[0] ?? "question";
}

/** How many asks a row holds: a chat's questions count one each, as the Needs you number does. */
const rowAskCount = (row: UrgentRow) => (row.kind === "asks" ? row.chat.asks.length : 1);

const rowRole = (row: UrgentRow): string | null =>
  row.kind === "need"
    ? (row.need.role ?? null)
    : row.kind === "asks"
      ? (row.chat.asks.find((ask) => ask.role)?.role ?? null)
      : null;

export interface TypeGroup {
  readonly type: NeedType;
  readonly rows: ReadonlyArray<UrgentRow>;
  /** The asks in it: what its count shows. */
  readonly count: number;
}

/** The rows by type in `order`; empty types are left out. */
export function typeGroups(
  rows: ReadonlyArray<UrgentRow>,
  order: ReadonlyArray<NeedType>,
  firstRoles: ReadonlyArray<string>,
): ReadonlyArray<TypeGroup> {
  const first = (row: UrgentRow) => {
    const role = rowRole(row);
    return role !== null && firstRoles.includes(role) ? 0 : 1;
  };
  // A type the order leaves out still shows, last, so no row is ever dropped.
  const all = [...order, ...ALL_TYPES.filter((type) => !order.includes(type))];
  return all
    .map((type) => {
      const inType = rows
        .filter((row) => rowNeedType(row, order) === type)
        .toSorted((a, b) => first(a) - first(b) || a.at.localeCompare(b.at));
      return {
        type,
        rows: inType,
        count: inType.reduce((sum, row) => sum + rowAskCount(row), 0),
      };
    })
    .filter((group) => group.rows.length > 0);
}
