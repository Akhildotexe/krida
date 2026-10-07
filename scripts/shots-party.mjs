// Screenshots of the party panel while something plays, at desktop and phone widths.
// Usage: node scripts/shots-party.mjs <base> <password> <screenshotDir>
import { chromium } from "playwright-core";

const [base, pw, outDir] = process.argv.slice(2);
const br = await chromium.launch({ channel: "chrome" });
for (const [width, height] of [
  [1280, 760],
  [390, 844],
]) {
  const page = await (await br.newContext({ viewport: { width, height } })).newPage();
  page.on("pageerror", (e) => console.log("PAGEERROR", String(e).slice(0, 300)));
  await page.goto(base);
  await page.getByRole("button", { name: "Kausthubh" }).click();
  await page.fill("#password", pw);
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Krida home" }).waitFor();
  const leave = page.getByRole("button", { name: "Leave party" });
  if (await leave.waitFor({ timeout: 4000 }).then(() => true, () => false)) {
    await leave.click();
    await page.getByRole("region", { name: "Your watch party" }).waitFor({ state: "detached" });
  }

  await page.goto(base + "/title/movie/tt0816692");
  await page.getByRole("button", { name: "Watch together" }).click();
  await page.getByRole("button", { name: /Start and invite/ }).click();
  await page.waitForFunction(() => {
    const v = document.querySelector("video");
    return v && v.readyState >= 3 && !v.paused;
  }, null, { timeout: 120000 });
  await page.mouse.move(200, 300);
  await page.mouse.move(220, 320);
  await page.getByRole("button", { name: /^Party:/ }).click();
  await page.getByRole("textbox", { name: "Search movies and shows" }).fill("dune part two");
  await page.getByText("Dune: Part Two", { exact: true }).first().click();
  await page.getByRole("button", { name: "Add to Up next" }).first().click();
  await page.keyboard.press("Escape");
  await page.getByRole("textbox", { name: "Search movies and shows" }).fill("");
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${outDir}/party-panel-${width}.png` });
  console.log("shot", width);
  await page.context().close();
}
await br.close();
