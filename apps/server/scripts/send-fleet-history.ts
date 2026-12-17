// @effect-diagnostics nodeBuiltinImport:off - a one-off script reads one file.
/**
 * Fleet fork: sends the history in a T3 database to a hub on this machine, once, with the
 * same code the server runs. For checking a preview hub, which no machine reports to:
 *
 *   node apps/server/scripts/send-fleet-history.ts <statev2.sqlite copy> <environment-id file> <http://localhost:port>
 *
 * The hub must be local, so it can't put test data on the live one. Give it a copy of a database.
 */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { ensureMachineKey } from "@t3tools/shared/fleetChatToken";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { FetchHttpClient } from "effect/http";

import { historyBatch, historyStart, sendHistory } from "../src/background/FleetHubHistory.ts";

const [database = "", environmentFile = "", address = ""] = process.argv.slice(2);

const program = Effect.gen(function* () {
  const hub = new URL(address);
  if (!["localhost", "127.0.0.1"].includes(hub.hostname))
    return yield* Effect.die(new Error("The hub must be on this machine."));
  const environmentId = NodeFS.readFileSync(environmentFile, "utf8").trim();
  const machineKey = ensureMachineKey();
  let at = historyStart;
  let runs = 0;
  let moments = 0;
  for (let more = true; more;) {
    const batch = yield* historyBatch(at);
    yield* sendHistory({
      hub: hub.origin,
      machineKey,
      environmentId,
      machine: NodeOS.hostname(),
      runs: batch.runs,
      moments: batch.moments,
    });
    runs += batch.runs.length;
    moments += batch.moments.length;
    at = batch.next;
    more = batch.more;
  }
  yield* Console.log(`Sent ${runs} runs and ${moments} typed messages' times to ${hub.origin}`);
});

program.pipe(
  Effect.provide([
    NodeSqliteClient.layer({ filename: database, readonly: true }),
    FetchHttpClient.layer,
  ]),
  NodeRuntime.runMain,
);
