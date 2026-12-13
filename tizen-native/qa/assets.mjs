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
      } else if (!hue) {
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
  for (const name of ["Backspace", "Play", "Pause", "Plus", "Check", "Stack", "FilmStrip", "ArrowLeft", "SkipForward", "GearSix", "LockSimple", "CaretDown","MagnifyingGlass","ArrowCounterClockwise","Info","Star","Subtitles"]) {
    for (const dark of [false, true]) await save(name + (dark ? "-ink" : ""), {
      svg: icon(name, dark ? "#101012" : "#fff", ["Play","Pause","SkipForward","Star"].includes(name) ? "fill" : "bold")
    });
  }
  for (const dark of [false, true]) await save("Space" + (dark ? "-ink" : ""), {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><path d="M7 33v24h82V33" fill="none" stroke="${dark ? "#101012" : "#fff"}" stroke-width="8" stroke-linejoin="round"/></svg>`
  });
  for (const [i,hue] of [251,194,35,153].entries()) await save("avatar" + i, { hue });
} finally { await browser.close(); }
