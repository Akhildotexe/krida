// Muted trailers on Home: the banner's trailer playing (and pausing for a poster's), a poster resting
// under the pointer widening in place into its trailer without covering its neighbours, a poster at
// the row's end pulling the row along and giving it back, brushing past opening nothing, and phones
// getting neither. Records a video of the desktop run. Uses a disposable dev profile.
// Usage: node scripts/e2e-home-trailers.mjs <base> <profile> <password> <outDir>
import { chromium } from "playwright-core";

const [base, profile, pw, outDir] = process.argv.slice(2);
if (!base || !profile || !pw || !outDir) throw new Error("Usage: e2e-home-trailers.mjs <base> <profile> <password> <outDir>");
const br = await chromium.launch({ channel: "chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
const errors = [];
let failed = false;
const check = (ok, label) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failed = true;
};

async function open(width, height, video) {
  const context = await br.newContext({
    viewport: { width, height },
    ...(video && { recordVideo: { dir: outDir, size: { width, height } } }),
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));
  await page.goto(base);
  await page.getByRole("button", { name: profile }).click();
  await page.fill("#password", pw);
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Krida home" }).waitFor();
  await page.locator("[data-preview]").first().waitFor({ timeout: 60000 });
  return page;
}

/** The <video> inside the first YouTube embed under `root`: seconds played and whether it's paused. */
async function video(page, root) {
  const handle = await page.locator(`${root} iframe[src*="youtube-nocookie.com/embed/"]`).first().elementHandle({ timeout: 1000 }).catch(() => null);
  const frame = await handle?.contentFrame();
  if (!frame) return { time: -1, paused: true };
  return frame.evaluate(() => {
    const v = document.querySelector("video");
    return { time: v?.currentTime ?? -1, paused: v?.paused ?? true };
  });
}

const box = (loc) => loc.boundingBox();
const HERO = 'section[aria-label="Featured"]';

// Desktop
{
  const page = await open(1440, 900, true);
  // The banner rotates until a title slide's trailer plays (not "Continue watching").
  // The trailer shows (with its sound button) once YouTube's own overlay has faded.
  const heroSound = page.locator(HERO).getByRole("button", { name: "Turn sound on" });
  const heroShown = await heroSound.waitFor({ timeout: 45000 }).then(() => true, () => false);
  check(heroShown, "banner trailer shows, with Turn sound on");
  const hero = await video(page, HERO);
  console.log("hero:", JSON.stringify(hero));
  check(hero.time > 4 && !hero.paused, "banner trailer plays");
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${outDir}/hero-trailer.png` });

  // A poster in the first row of posters that aren't anime (Kitsu has few trailers), away from either end.
  const rail = page
    .locator("section", { has: page.locator("[data-preview]"), hasNot: page.getByRole("heading", { name: /anime/i }) })
    .locator("[data-rail]")
    .first();
  await rail.scrollIntoViewIfNeeded();
  await page.evaluate(() => scrollBy(0, -120));
  const cards = rail.locator("[data-preview]");
  const card = cards.nth(1);
  const before = await box(card);
  const nextBefore = await box(cards.nth(2));

  // Brushing past opens nothing.
  for (let i = 0; i < 5; i++) {
    const b = await box(cards.nth(i));
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 3, { steps: 3 });
    await page.waitForTimeout(120);
  }
  await page.mouse.move(before.x + before.width / 2, before.y - 200);
  await page.waitForTimeout(1200);
  check((await rail.locator('[data-preview="open"]').count()) === 0, "brushing past opens nothing");

  // Rest on it: it widens, and the row makes room instead of being covered.
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 3, { steps: 4 });
  await page.mouse.move(before.x + before.width / 2 + 4, before.y + before.height / 3 + 2);
  // Its width on every frame, from the page itself.
  const widths = await card.evaluate(
    (el) =>
      new Promise((done) => {
        const seen = [];
        const tick = () => {
          seen.push(Math.round(el.getBoundingClientRect().width));
          if (seen.length < 150) requestAnimationFrame(tick);
          else done(seen);
        };
        tick();
      }),
  );
  const moving = widths.filter((w, i) => w !== widths[i - 1]);
  console.log("widths:", moving.join(" "));
  const after = await box(card);
  const ratio = after.width / before.width;
  check(ratio > 2.5 && ratio < 2.8, `poster widens to the backdrop's shape (${ratio.toFixed(2)}x)`);
  check(Math.max(...widths) > after.width + 2, "the spring overshoots a little before settling");
  await page.screenshot({ path: `${outDir}/poster-open.png` });
  check(Math.abs(after.height - before.height) < 2, "row height doesn't change");
  const nextAfter = await box(cards.nth(2));
  check(nextAfter.x >= after.x + after.width, "the next poster moves aside, nothing is covered");
  check(Math.abs(nextAfter.x - nextBefore.x - (after.width - before.width)) < 3, "it moves by exactly the growth");

  const posterShown = await card
    .getByRole("button", { name: "Turn sound on" })
    .waitFor({ timeout: 20000 })
    .then(() => true, () => false);
  check(posterShown, "poster trailer shows, with Turn sound on");
  const poster = await video(page, '[data-preview="open"]');
  console.log("poster:", JSON.stringify(poster));
  check(poster.time > 4 && !poster.paused, "poster trailer plays");
  await page.waitForTimeout(400);
  const heroPaused = await video(page, HERO);
  check(heroPaused.paused, "banner pauses while a poster plays");
  await page.screenshot({ path: `${outDir}/poster-trailer.png` });

  // Leaving closes it back to a poster, and the banner carries on.
  await page.mouse.move(before.x + before.width / 2, before.y - 220, { steps: 4 });
  await page.waitForTimeout(900);
  const closed = await box(card);
  check(Math.abs(closed.width - before.width) < 1, "leaving closes it to its poster width");
  check((await rail.locator('[data-preview="open"]').count()) === 0, "no poster left open");

  // The last poster fully on screen: the row scrolls so it opens fully inside, then scrolls back.
  const scroller = await box(rail);
  const count = await cards.count();
  let edge = -1;
  for (let i = 0; i < count; i++) {
    const b = await box(cards.nth(i));
    if (b.x + b.width <= scroller.x + scroller.width - 48) edge = i;
  }
  const startScroll = await rail.evaluate((el) => el.scrollLeft);
  const e = await box(cards.nth(edge));
  await page.mouse.move(e.x + e.width / 2, e.y + e.height / 3, { steps: 4 });
  await page.mouse.move(e.x + e.width / 2 + 4, e.y + e.height / 3 + 2);
  await page.waitForTimeout(1800);
  const opened = await box(cards.nth(edge));
  check(opened.x + opened.width <= scroller.x + scroller.width - 47, "a poster at the row's end opens fully on screen");
  check(opened.x >= scroller.x + 47, "...without leaving the row's left edge");
  const pointerX = e.x + e.width / 2 + 4;
  check(pointerX > opened.x && pointerX < opened.x + opened.width, "...and stays under the pointer");
  await page.screenshot({ path: `${outDir}/poster-edge.png` });
  await page.mouse.move(e.x, e.y - 260, { steps: 4 });
  await page.waitForTimeout(1200);
  check(Math.abs((await rail.evaluate((el) => el.scrollLeft)) - startScroll) < 2, "the row scrolls back where it was");
  check((await rail.evaluate((el) => el.style.scrollSnapType)) === "", "snapping is back on");

  await page.context().close();
}

// Phone: no banner trailer, and posters stay posters.
{
  const page = await open(390, 844, false);
  await page.waitForTimeout(6000);
  check((await page.locator(`${HERO} iframe`).count()) === 0, "phone: no banner trailer");
  check((await page.locator('[data-preview="open"]').count()) === 0, "phone: no poster opens");
  await page.close();
}

await br.close();
if (errors.length) console.log("page errors:", errors);
check(errors.length === 0, "no page errors");
process.exit(failed ? 1 : 0);
