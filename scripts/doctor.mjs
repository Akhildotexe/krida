import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
let failed = false;
function report(ok, name, detail) {
  if (!ok) failed = true;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
}

const dependencies = spawnSync("npm ls --depth=0", { shell: true, encoding: "utf8", timeout: 30_000 });
report(dependencies.status === 0, "Dependencies", dependencies.status === 0 ? "npm ls --depth=0 exits 0" : "run npm ci; npm ls --depth=0 failed");

let env = {};
try {
  env = parseEnv(readFileSync(".env.local", "utf8"));
  const deployment = env.CONVEX_DEPLOYMENT;
  const url = new URL(env.VITE_CONVEX_URL);
  const isDev = deployment?.split(/\s/)[0] === "dev:bold-stingray-467" && url.protocol === "https:" && url.hostname === "bold-stingray-467.convex.cloud";
  const isProd = Object.entries(env).some(([key, value]) => key.includes("CONVEX") && value.includes("marvelous-hare-564"));
  report(isDev && !isProd, ".env.local", isDev && !isProd ? "uses bold-stingray-467 dev" : "must use the dev deployment and URL, never production");
} catch {
  report(false, ".env.local", "missing file or invalid Convex deployment/URL");
}

const port = Number(process.env.PORT) || 5173;
try {
  await new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen({ port, exclusive: true }, () => server.close((error) => error ? reject(error) : resolve()));
  });
  report(true, "Dev port", `${port} is free`);
} catch (error) {
  report(false, "Dev port", `${port} is unavailable (${error.code ?? "invalid port"})`);
}

try {
  const url = new URL(env.VITE_CONVEX_URL);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Invalid protocol");
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  await response.body?.cancel();
  // Convex's root can return 404 while the deployment is reachable.
  report(true, "Convex HTTP", `deployment answered HTTP ${response.status}`);
} catch {
  report(false, "Convex HTTP", "VITE_CONVEX_URL is missing, invalid or unreachable");
}

// Existing browser scripts use Playwright's stable Chrome channel.
const chromePaths = process.platform === "win32"
  ? [process.env.LOCALAPPDATA, process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"],
      process.env.HOMEDRIVE && `${process.env.HOMEDRIVE}\\Program Files`,
      process.env.HOMEDRIVE && `${process.env.HOMEDRIVE}\\Program Files (x86)`]
      .filter(Boolean).map((prefix) => join(prefix, "Google", "Chrome", "Application", "chrome.exe"))
  : process.platform === "darwin"
    ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
    : ["/opt/google/chrome/chrome"];
const chrome = chromePaths.find((path) => {
  try { return statSync(path).isFile(); } catch { return false; }
});
report(Boolean(chrome), "Chrome", chrome ?? "stable Chrome is missing at the paths used by browser scripts");

const fetched = spawnSync("git", ["fetch", "origin"], { encoding: "utf8", timeout: 30_000 });
if (fetched.status !== 0) {
  console.log("WARN origin/main: git fetch failed; behind count unknown");
} else {
  const behind = spawnSync("git", ["rev-list", "--count", "HEAD..origin/main"], { encoding: "utf8" });
  const count = behind.stdout?.trim();
  if (behind.status !== 0 || !/^\d+$/.test(count ?? "")) {
    console.log("WARN origin/main: behind count unavailable");
  } else {
    console.log(`${Number(count) > 0 ? "WARN" : "PASS"} origin/main: ${count} commits behind after git fetch`);
  }
}

process.exitCode = failed ? 1 : 0;
