// Start QA with VITE_KRIDA_COMMIT=local npm run qa -- up --shared-viewers.
import assert from "node:assert/strict";
import { launchBrowser } from "./lib/browser.ts";
import { baseUrl, qaProfiles } from "./lib/qa.ts";

const base = baseUrl();
const [profile] = qaProfiles([undefined]);
const browser = await launchBrowser();
try {
  const tv = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await tv.clock.install();
  let loads = 0;
  let checks = 0;
  tv.on("request", request => {
    if (request.isNavigationRequest() && request.url() === base + "/tv") loads++;
  });
  await tv.route("**/version.json", route => {
    checks++;
    return route.fulfill({ json: { commit: "2".repeat(40) } });
  });
  await tv.goto(base + "/tv");
  const viewer = tv.getByRole("button", { name: profile.name, exact: true });
  await viewer.click();
  await tv.getByLabel("Password", { exact: true }).waitFor();
  await tv.clock.fastForward(130_000);
  assert.equal(checks, 0);
  await tv.keyboard.press("Escape");
  await viewer.waitFor();
  await tv.clock.fastForward(45_000);
  await tv.keyboard.press("ArrowRight");
  await tv.clock.fastForward(45_000);
  assert.equal(checks, 0);
  const reload = tv.waitForRequest(r => r.isNavigationRequest() && r.url() === base + "/tv", { timeout: 8000 });
  await tv.clock.fastForward(125_000);
  await reload;
  await tv.waitForLoadState("domcontentloaded");
  await tv.waitForFunction(() => document.querySelector("[data-tv-picker]") && sessionStorage.getItem("krida.tv.update") === "2".repeat(40));
  await viewer.waitFor();
  assert.equal(checks, 1);
  assert.equal(loads, 2);
  await tv.clock.fastForward(125_000);
  await tv.waitForTimeout(300);
  assert.equal(checks, 2);
  assert.equal(loads, 2);
  console.log("PASS idle TV updates once, keeps TV mode and waits through sign-in and remote activity");
} finally {
  await browser.close();
}
