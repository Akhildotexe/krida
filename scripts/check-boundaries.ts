// node scripts/check-boundaries.ts [--fix]   (part of npm run check:ci)
//
// Keeps the vertical slices honest, so a change that looks right from one file is right for the whole app:
// - a feature (src/features/<name>/), and the app shell (src/app/, src/main.tsx), import a feature only through its
//   index.ts;
// - shared code (src/ui/, src/data/) never imports a feature;
// - shared/ and convex/lib/ never import React, the web app or Vercel code, so other platforms can reuse them.
// The folders not yet moved into features (src/routes, src/components, src/lib, src/party, src/player) aren't checked.
// --fix rewrites a deep import of another feature to its index.ts and adds the export there.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
process.chdir(repo);
const fix = process.argv.includes("--fix");

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "_generated") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(resolve(path));
  }
  return out;
}

function resolveImport(from: string, spec: string): string | undefined {
  const base = resolve(dirname(from), spec);
  const tries = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx"), base.replace(/\.js$/, ".ts")];
  return tries.find((p) => existsSync(p) && statSync(p).isFile());
}

const rel = (p: string) => relative(repo, p).split(sep).join("/");
const relSpec = (from: string, to: string) => {
  const r = relative(dirname(from), to).split(sep).join("/");
  return r.startsWith(".") ? r : `./${r}`;
};
const featureOf = (p: string) => /^src\/features\/([^/]+)\//.exec(rel(p))?.[1];
const IMPORT = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])([^"']+)\2/g;

const problems: string[] = [];
let fixed = 0;
for (const file of [resolve("src/main.tsx"), ...walk("src/app"), ...walk("src/features"), ...walk("src/ui"), ...walk("src/data"), ...walk("shared"), ...walk("convex/lib")]) {
  const source = readFileSync(file, "utf8");
  const here = rel(file);
  const mine = featureOf(file);
  const next = source.replace(IMPORT, (match, lead: string, quote: string, spec: string) => {
    if (here.startsWith("shared/") || here.startsWith("convex/lib/")) {
      if (/^(react|react-dom|react-router)(\/|$)/.test(spec) || /(^|\/)(src|server|api)\//.test(spec))
        problems.push(`${here} imports ${spec}: shared/ and convex/lib/ stay free of React, the web app and Vercel code. Move the code that needs it into src/ or server/.`);
      return match;
    }
    if (!spec.startsWith(".")) return match;
    const target = resolveImport(file, spec);
    const theirs = target && featureOf(target);
    if (!target || !theirs || theirs === mine) return match;
    if (!mine && !here.startsWith("src/app/") && here !== "src/main.tsx") {
      problems.push(`${here} imports ${rel(target)}: shared code (src/ui, src/data) can't depend on a feature. Move what both need into src/ui or src/data.`);
      return match;
    }
    if (/^src\/features\/[^/]+\/index\.tsx?$/.test(rel(target))) return match;
    if (!fix) {
      problems.push(`${here} imports ${rel(target)}: import features/${theirs} through its index.ts (export what you need there), not a file inside it. \`node scripts/check-boundaries.ts --fix\` does both.`);
      return match;
    }
    const folder = resolve(repo, "src/features", theirs);
    const index = join(folder, "index.ts");
    const line = `export * from "${relSpec(index, target).replace(/\.tsx?$/, "")}";`;
    const current = existsSync(index) ? readFileSync(index, "utf8") : "";
    if (!current.split("\n").includes(line)) writeFileSync(index, `${current}${line}\n`);
    fixed++;
    return `${lead}${quote}${relSpec(file, folder)}${quote}`;
  });
  if (next !== source) writeFileSync(file, next);
}

if (fixed) console.log(`Rewrote ${fixed} imports to go through a feature's index.ts.`);
if (problems.length) {
  for (const p of problems) console.log(`FAIL ${p}`);
  console.log(`\n${problems.length} boundary problems.`);
  process.exitCode = 1;
} else console.log("PASS feature boundaries");
