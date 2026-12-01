// Bundles the Board's rulebook (apps/web/.../workStatus.hub.ts) into one plain module the hub
// imports, so the hub's status and the Board's Now are the same code. Run by deploy-hub.sh.
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

const [, , outFile] = process.argv;
if (!outFile) throw new Error("usage: node build-status.mjs <out.mjs>");
const repo = NodePath.resolve(NodePath.dirname(new URL(import.meta.url).pathname), "../..");
const web = NodeModule.createRequire(NodePath.join(repo, "apps/web/package.json"));
const fromVite = NodeModule.createRequire(web.resolve("vite-plus"));
const { build } = await import(fromVite.resolve("rolldown"));

await build({
  input: NodePath.join(repo, "apps/web/src/components/board/workStatus.hub.ts"),
  platform: "node",
  treeshake: true,
  output: { file: outFile, format: "esm" },
  logLevel: "warn",
});
