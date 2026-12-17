// Writes T3's price rules (apps/server/src/usage/usagePricing.ts, types only imported) as plain
// JavaScript for a hub that runs without the repo: node fleet/writePricing.mjs <usagePricing.mjs>
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";

const source = new URL("../apps/server/src/usage/usagePricing.ts", import.meta.url);
NodeFS.writeFileSync(
  process.argv[2],
  `// Generated from apps/server/src/usage/usagePricing.ts; change that file.\n${NodeModule.stripTypeScriptTypes(NodeFS.readFileSync(source, "utf8"))}`,
);
