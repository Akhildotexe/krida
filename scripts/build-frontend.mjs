import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const url = new URL(process.env.VITE_CONVEX_URL ?? "");
if (url.protocol !== "https:" || !url.hostname.endsWith(".convex.cloud")) {
  throw new Error("Convex must supply the backend URL before building the frontend");
}
// The HLS proxy must use the same deployment as queries and mutations.
const env = {
  ...process.env,
  VITE_CONVEX_SITE_URL: url.origin.replace(/\.cloud$/, ".site"),
  // Previews offer a switch to production on the profile screen (src/data/backend.ts).
  VITE_KRIDA_PREVIEW: process.env.VERCEL_ENV === "preview" ? "true" : "",
  // The page compares it with /version.json to offer a reload once a newer build is live (src/ui/appStatus.ts).
  VITE_KRIDA_COMMIT: process.env.VERCEL_GIT_COMMIT_SHA ?? "",
};
for (const [file, args] of [
  ["node_modules/typescript/bin/tsc", ["-b"]],
  ["node_modules/vite/bin/vite.js", ["build"]],
]) {
  const result = spawnSync(process.execPath, [file, ...args], { stdio: "inherit", env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
writeFileSync(".convex-build-url.local", url.origin);
// Which commit the site serves, for ship-krida's deploy watch where GitHub's commit statuses can't be read (cloud).
writeFileSync("dist/version.json", `${JSON.stringify({ commit: process.env.VERCEL_GIT_COMMIT_SHA ?? "" })}\n`);
