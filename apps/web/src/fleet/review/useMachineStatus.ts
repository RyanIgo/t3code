import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";

import { useEnvironmentSupportsServerBrowser } from "../../state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";

/** Fleet fork: a chat's machine as the app bar and link panel need it. */
export function useMachineStatus(environmentId: EnvironmentId | null): {
  readonly machine: string;
  readonly connected: boolean;
  readonly serverBrowser: boolean;
  readonly baseUrl: string | null;
} {
  const { environments } = useEnvironments();
  const connected = useConnectedEnvironmentIds();
  const serverBrowser = useEnvironmentSupportsServerBrowser(environmentId);
  const connection = Option.getOrNull(usePreparedConnection(environmentId));
  return {
    machine:
      environments.find((environment) => environment.environmentId === environmentId)?.label ??
      "This chat's machine",
    connected: environmentId !== null && connected.includes(environmentId),
    serverBrowser,
    baseUrl: connection?.httpBaseUrl ?? null,
  };
}
