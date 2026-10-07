// Critly audit helper for Settings (and Library): full-page screenshots at 1280 and 390, the
// Critly inventory of distinct design values, keyboard focus order, and layout checks.
// Usage: node scripts/audit-settings.mjs <base> <profile> <password> <outDir> [tag]
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const [base, name, pw, outDir, tag = "before"] = process.argv.slice(2);
const inventory = readFileSync(new URL("../.claude/skills/critly/scripts/inventory.js", import.meta.url), "utf8");
const br = await chromium.launch({ channel: "chrome" });

for (const width of [1280, 390]) {
  const page = await (await br.newContext({ viewport: { width, height: width > 500 ? 800 : 844 } })).newPage();
  await page.goto(base);
  await page.getByRole("button", { name }).click();
  await page.fill("#password", pw);
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Krida home" }).waitFor();

  await page.goto(`${base}/settings`);
  await page.getByText("Home rows").waitFor();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${outDir}/a-${tag}-settings-${width}.png`, fullPage: true });
  if (width === 1280) {
    const report = JSON.parse(await page.evaluate(inventory));
    const brief = (k) => report[k].map((x) => `${x.value}×${x.uses}`).join("  ");
    for (const k of ["fontSizes", "fontWeights", "textColors", "backgrounds", "radii", "shadows", "spacing"])
      console.log(`${k}:`, brief(k));
    console.log("overflow:", report.horizontalOverflow);
    // Keyboard: what the first stops are, and whether focus is visible.
    const stops = [];
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press("Tab");
      stops.push(
        await page.evaluate(() => {
          const el = document.activeElement;
          const label = el?.getAttribute("aria-label") || el?.textContent?.trim().slice(0, 30) || el?.tagName;
          const style = el ? getComputedStyle(el) : null;
          return `${label}${style && style.outlineStyle !== "none" ? "" : " (no outline)"}`;
        }),
      );
    }
    console.log("tab order:", stops.join(" → "));
  } else {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    console.log("390 overflow:", overflow);
  }
  await page.goto(`${base}/library`);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${outDir}/a-${tag}-library-${width}.png` });
  await page.context().close();
}
await br.close();
