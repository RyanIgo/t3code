import { createHubResource } from "../hubResource";
import { parseHubRepos } from "./quickTicket";

/** The hub's repos, in the order every list of repos shows. */
export const hubRepos = createHubResource("/fleet/projects", parseHubRepos, [], 5 * 60_000);
