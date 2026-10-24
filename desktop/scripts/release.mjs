// Releases Krida for Windows: builds the installer signed for updates, writes the latest.json every installed app
// reads (desktop/src-tauri/src/update.rs), and publishes both to the public krida-releases repo, where installed apps
// find it within 6 hours or at their next start. Bump the version first (docs/desktop.md).
// Usage: node scripts/release.mjs "What's new, one line"   (from desktop/; needs gh, 7z, and the key in ~/.krida)
// On a Mac it cross-builds the Windows app with tauri's cargo-xwin runner: brew install rustup llvm nsis p7zip, then
// rustup toolchain install stable --target x86_64-pc-windows-msvc and cargo install cargo-xwin.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";

const REPO = "kausthubh-coder/krida-releases";
const desktop = resolve(import.meta.dirname, "..");
const key = resolve(homedir(), ".krida", "krida-updater.key");
const notes = process.argv[2];
if (!notes) throw new Error('Say what changed: node scripts/release.mjs "Smoother colour in dark scenes"');
if (!existsSync(key)) throw new Error(`The update signing key isn't at ${key}. Without it no installed app takes the update.`);

const { version } = JSON.parse(readFileSync(resolve(desktop, "src-tauri/tauri.conf.json"), "utf8"));
const tag = `desktop-v${version}`;
const run = (cmd, args, env = {}) => execFileSync(cmd, args, { cwd: desktop, stdio: "inherit", shell: process.platform === "win32", env: { ...process.env, ...env } });
const mac = process.platform === "darwin";

// CI: tauri reads an unset password as "ask", and waits for an answer; in CI it takes an empty one. Windows shells
// drop an empty variable, so CI is what keeps the build from hanging there.
const signing = { TAURI_SIGNING_PRIVATE_KEY: readFileSync(key, "utf8"), TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "", CI: "true" };
if (mac) {
  // rustup's cargo (Homebrew's rust has no Windows target), llvm's clang-cl and lld, and cargo-xwin.
  const PATH = ["/opt/homebrew/opt/rustup/bin", "/opt/homebrew/opt/llvm/bin", resolve(homedir(), ".cargo/bin"), process.env.PATH].join(":");
  run("node", ["scripts/fetch-mpv.mjs", "--windows"]);
  // makensis dies with std::bad_alloc under the C locale.
  const utf8 = { LANG: "en_US.UTF-8", LC_ALL: "en_US.UTF-8" };
  run("npx", ["tauri", "build", "--runner", "cargo-xwin", "--target", "x86_64-pc-windows-msvc"], { ...signing, ...utf8, PATH, RUSTUP_TOOLCHAIN: "stable" });
} else {
  run("npm", ["run", "build"], signing);
}

const bundle = resolve(desktop, `src-tauri/target/${mac ? "x86_64-pc-windows-msvc/" : ""}release/bundle/nsis`);
const installer = resolve(bundle, `Krida_${version}_x64-setup.exe`);
const manifest = resolve(bundle, "latest.json");
writeFileSync(
  manifest,
  JSON.stringify(
    {
      version,
      notes,
      pub_date: new Date().toISOString(),
      platforms: {
        "windows-x86_64": {
          signature: readFileSync(`${installer}.sig`, "utf8"),
          url: `https://github.com/${REPO}/releases/download/${tag}/Krida_${version}_x64-setup.exe`,
        },
      },
    },
    null,
    2,
  ),
);
run("gh", ["release", "create", tag, installer, `${installer}.sig`, manifest, "--repo", REPO, "--title", `Krida for Windows ${version}`, "--notes", notes]);
console.log(`Released ${tag}. Installed apps update from 0.1.3 on; older ones need this installer once.`);
