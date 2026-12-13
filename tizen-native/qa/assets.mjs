// Rasterize the app's Phosphor icons and reusable edge fades at build time.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdir, writeFile } from "node:fs/promises";
import * as icons from "@phosphor-icons/react";
import { launchBrowser } from "../../scripts/lib/browser.ts";

const folder = "tizen-native/res/";
await mkdir(folder, { recursive: true });
const browser = await launchBrowser();
try {
  const page = await browser.newPage();
  async function save(name, options) {
    const png = await page.evaluate(async ({ svg, name, hue }) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = hue ? 256 : svg ? 96 : 512;
      const size = canvas.width;
      const ctx = canvas.getContext("2d");
      if (hue) {
        const g = ctx.createLinearGradient(0, 0, size * .7, size);
        g.addColorStop(0, "hsl(" + hue + " 85% 66%)");
        g.addColorStop(1, "hsl(" + (hue + 28) + " 76% 38%)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, size, size);
      }
      if (svg) {
        const img = new Image();
        img.src = "data:image/svg+xml," + encodeURIComponent(svg);
        await img.decode();
        const inset = hue ? 48 : 0;
        ctx.drawImage(img, inset, inset, size-2*inset, size-2*inset);
      } else {
        const horizontal = name === "left";
        const g = ctx.createLinearGradient(0, name === "bottom" ? size : 0, horizontal ? size : 0, name === "top" ? size : 0);
        g.addColorStop(0, "rgba(5,5,7,.96)");
        g.addColorStop(.38, horizontal ? "rgba(5,5,7,.78)" : "rgba(5,5,7,.55)");
        g.addColorStop(1, "rgba(5,5,7,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, size, size);
      }
      return canvas.toDataURL().split(",")[1];
    }, { ...options, name });
    await writeFile(folder + name + ".png", Buffer.from(png, "base64"));
  }
  for (const name of ["left","top","bottom"]) await save(name, {});
  const icon = (name, color, weight = "regular") =>
    renderToStaticMarkup(createElement(icons[name + "Icon"], { color, weight, size: 96 }));
  for (const name of ["Play", "Pause", "Plus", "Check", "Stack", "FilmStrip", "ArrowLeft", "SkipForward", "GearSix", "LockSimple", "CaretDown","MagnifyingGlass","ArrowCounterClockwise"]) {
    for (const dark of [false, true]) await save(name + (dark ? "-ink" : ""), {
      svg: icon(name, dark ? "#101012" : "#fff", ["Play","Pause","SkipForward"].includes(name) ? "fill" : "bold")
    });
  }
  for (const [i,name] of ["Planet","Ghost","Lightning","Cat"].entries())
    await save("avatar" + i, { svg: icon(name,"white","duotone"), hue: [251,194,35,153][i] });
} finally { await browser.close(); }
