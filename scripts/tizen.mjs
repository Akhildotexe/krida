// Build a clean unsigned widget for signing by the TV owner's installer.
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";

const out = resolve(".artifacts/tizen");
const widget = resolve(out, "Krida.wgt");
mkdirSync(out, { recursive: true });
copyFileSync("public/icon-512.png", resolve(out, "icon.png"));
rmSync(widget, { force: true });
execFileSync("zip", ["-qj", widget, "tizen/config.xml", "tizen/index.html", "tizen/widget.js", resolve(out, "icon.png")]);
console.log("Unsigned Samsung TV widget:", widget);
