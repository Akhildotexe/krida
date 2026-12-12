// npm run qa -- up, then node scripts/e2e-streaming.mjs. A connection faster than the film
// still takes several seconds per segment. Play and a seek should show frames during the download.
import { launchBrowser } from "./lib/browser.ts";
import { checks, qaSession, signIn } from "./lib/qa.ts";

const { url, profiles } = qaSession();
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
const { check, finish } = checks(page);
try {
  await signIn(page, url, profiles[0]);
  await page.goto(url + "/title/movie/tt0107120", { waitUntil: "domcontentloaded" });
  const play = page.getByRole("button", { name: "Play", exact: true }).first();
  await play.waitFor();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditionsByRule", {
    offline: false,
    matchedNetworkConditions: [{ urlPattern: "http://127.0.0.1:*/stream/*/seg*.ts", latency: 0, downloadThroughput: 200_000, uploadThroughput: -1 }],
  });
  const downloading = new Set();
  const requests = [];
  const segment = (r) => r.url().match(/seg\d+\.ts$/)?.[0];
  page.on("request", (r) => {
    const name = segment(r);
    if (name) requests.push(name);
  });
  page.on("response", (r) => {
    const name = segment(r);
    if (name && r.ok()) downloading.add(name);
  });
  for (const event of ["requestfinished", "requestfailed"]) page.on(event, (r) => downloading.delete(segment(r)));
  async function playingAt(target) {
    await page.waitForFunction((t) => {
      const v = document.querySelector("video");
      return v && !v.paused && !v.seeking && v.readyState >= 3 && v.currentTime > t && v.currentTime < t + 1;
    }, target);
  }
  await play.click();
  await page.waitForURL(/\/watch\//);
  await playingAt(0.1);
  check("Play shows frames during the first download", downloading.has("seg00.ts"));
  await page.mouse.move(640, 380);
  const bar = await page.getByRole("slider", { name: "Seek" }).boundingBox();
  // The QA film is 60 seconds long with six-second segments.
  const seek = async (seconds) => {
    await page.mouse.click(bar.x + bar.width * seconds / 60, bar.y + bar.height / 2);
    await playingAt(seconds + 0.1);
  };
  requests.length = 0;
  await seek(42.25);
  check("seek shows frames during the target download", downloading.has("seg07.ts"));
  await seek(44);
  check("seek loads the requested segment once without backtracking", requests.join() === "seg07.ts", requests.join());
  await page.waitForFunction(() => document.querySelector("video").currentTime > 48.25);
  check("playback continues into the next segment", await page.evaluate(() => {
    const v = document.querySelector("video");
    return !v.error && !v.paused && v.videoWidth === 640 && v.videoHeight === 360;
  }));
  await page.mouse.move(640, 380);
  await seek(43);
  check("a buffered seek reuses the downloaded segment", requests.filter((name) => name === "seg07.ts").length === 1);
} finally {
  await browser.close();
  finish();
}
