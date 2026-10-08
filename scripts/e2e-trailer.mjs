// Trailer on the title page: the button, YouTube actually playing (not refusing the embed), Escape and
// the close button returning focus, and the phone layout. Uses a disposable dev profile.
// Usage: node scripts/e2e-trailer.mjs <base> <profile> <password> <screenshotDir>
import { chromium } from "playwright-core";

const [base, profile, pw, outDir] = process.argv.slice(2);
if (!base || !profile || !pw || !outDir) throw new Error("Usage: e2e-trailer.mjs <base> <profile> <password> <screenshotDir>");
const DUNE = "/title/movie/tt15239678";
const br = await chromium.launch({ channel: "chrome" });
const errors = [];
let failed = false;
const check = (ok, label) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failed = true;
};

async function open(width, height) {
  const page = await (await br.newContext({ viewport: { width, height } })).newPage();
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));
  await page.goto(base);
  await page.getByRole("button", { name: profile }).click();
  await page.fill("#password", pw);
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Krida home" }).waitFor();
  await page.goto(base + DUNE);
  await page.getByRole("button", { name: "Trailer", exact: true }).waitFor({ timeout: 30000 });
  return page;
}

/** Seconds YouTube's <video> has played, read from inside the embed. */
async function played(page) {
  const frame = page.frames().find((f) => f.url().includes("youtube-nocookie.com/embed/"));
  if (!frame) return { time: -1, error: "no embed" };
  return frame.evaluate(() => ({
    time: document.querySelector("video")?.currentTime ?? -1,
    error: document.querySelector(".ytp-error")?.textContent?.trim() ?? null,
  }));
}

// Desktop
{
  const page = await open(1280, 800);
  await page.screenshot({ path: `${outDir}/desktop-title.png` });
  const trailer = page.getByRole("button", { name: "Trailer", exact: true });
  await trailer.click();
  const dialog = page.getByRole("dialog", { name: "Dune: Part Two trailer" });
  await dialog.waitFor();
  const frame = dialog.locator("iframe");
  await frame.waitFor({ state: "attached" });
  check((await frame.getAttribute("referrerpolicy")) === "strict-origin-when-cross-origin", "embed sends a referrer");
  check(/^https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]{11}\?/.test((await frame.getAttribute("src")) ?? ""), "embed is youtube-nocookie with an id");
  let state = { time: -1, error: null };
  for (let i = 0; i < 20 && state.time <= 1; i++) {
    await page.waitForTimeout(1000);
    state = await played(page).catch(() => state);
    // Headless Chrome can block sound; start it the way a person would.
    if (i === 6 && state.time <= 0) await frame.click();
  }
  console.log("youtube:", JSON.stringify(state));
  check(state.time > 1 && !state.error, "trailer plays");
  check((await dialog.getByText("This trailer won’t play here").count()) === 0, "no error shown");
  await page.screenshot({ path: `${outDir}/desktop-trailer.png` });
  await dialog.getByRole("button", { name: "Close trailer" }).focus();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  check(await trailer.evaluate((el) => el === document.activeElement), "Escape closes and focus returns to Trailer");
  await trailer.click();
  await dialog.getByRole("button", { name: "Close trailer" }).click();
  await dialog.waitFor({ state: "detached" });
  check(await trailer.evaluate((el) => el === document.activeElement), "Close button closes and focus returns");
  await page.close();
}

// Phone
{
  const page = await open(390, 844);
  const play = page.getByRole("button", { name: /^(Play|Resume)/ }).first();
  const trailer = page.getByRole("button", { name: "Trailer", exact: true });
  const [p, t] = [await play.boundingBox(), await trailer.boundingBox()];
  check(!!p && !!t && Math.abs(p.y - t.y) < 2 && p.x < t.x, "phone: Play and Trailer share the first row");
  check(!!t && t.x + t.width <= 390 - 16 + 1, "phone: row fits the screen");
  await trailer.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${outDir}/phone-title.png` });
  await trailer.click();
  await page.getByRole("dialog").waitFor();
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${outDir}/phone-trailer.png` });
  await page.close();
}

await br.close();
if (errors.length) console.log("page errors:", errors);
if (failed || errors.length) process.exit(1);
