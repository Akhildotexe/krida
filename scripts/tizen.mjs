// Build a clean unsigned widget for signing by the TV owner's installer.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { zipSync } from "fflate";

const out = resolve(process.argv.includes("--site") ? "dist" : ".artifacts/tizen");
const widget = resolve(out, "Krida.wgt");
mkdirSync(out, { recursive: true });
// Use an explicit allowlist. Neither signing material nor local installer files belong on the site.
writeFileSync(widget, zipSync({
  "config.xml": readFileSync("tizen/config.xml"),
  "index.html": readFileSync("tizen/index.html"),
  "widget.css": readFileSync("tizen/widget.css"),
  "widget.js": readFileSync("tizen/widget.js"),
  "avplay.js": readFileSync("tizen/avplay.js"),
  "icon.png": readFileSync("public/icon-512.png"),
}, { mtime: new Date(2026, 0, 1) }));
console.log("Unsigned Samsung TV widget:", widget);
