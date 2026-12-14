// Run against a fresh local QA app. Each page has its own cookies and storage.
import { strict as assert } from "node:assert";
import { mkdirSync } from "node:fs";
import { launchBrowser } from "./lib/browser.ts";
import { qaSession, signIn } from "./lib/qa.ts";

const { url, profiles } = qaSession();
const out = ".artifacts/guest";
mkdirSync(out, { recursive: true });
const browser = await launchBrowser();
const host = await browser.newPage({ permissions: ["clipboard-write"] });
const guest = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const other = await browser.newPage();
const errors: string[] = [];
for (const page of [host, guest, other]) {
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => errors.push(error.message));
}
const panel = host.getByRole("complementary", { name: "Party" });
const invite = panel.getByRole("button", { name: "Invite guest by link" });
const sheet = host.getByRole("dialog", { name: "Invite guest by link" });
const create = sheet.getByRole("button", { name: "Create one-time link" });
const name = sheet.getByLabel("Guest name");
try {
  await signIn(host, url, profiles[0]);
  await host.getByRole("button", { name: /^Watch (together|with)/ }).click();
  await invite.waitFor();
  await host.waitForTimeout(500);
  await panel.screenshot({ path: `${out}/after.png` });
  await invite.click();
  await name.waitFor();
  await host.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await panel.getByRole("button", { name: "Start without inviting anyone" }).waitFor();
  await invite.click();
  await name.fill("  ");
  assert.equal(await create.isDisabled(), true);
  await name.fill("Riya");
  await host.waitForTimeout(400);
  await sheet.screenshot({ path: `${out}/create.png` });
  await create.click();
  const link = await sheet.getByLabel("Join link", { exact: true }).inputValue();
  assert.equal(link.startsWith(url + "/join#code="), true);
  await sheet.getByRole("button", { name: "Copy join link" }).click();
  await sheet.getByRole("button", { name: "Copied" }).waitFor();
  await host.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  console.log("Cancelling starts nothing. Created and copied a one-time link from the Party panel.");
  await guest.goto(link);
  await guest.getByRole("button", { name: "Join the party" }).waitFor();
  await guest.screenshot({ path: `${out}/join.png` });
  await guest.getByRole("button", { name: "Join the party" }).click();
  await panel.getByText("You and Riya are here").waitFor();
  const guestPanel = guest.getByRole("complementary", { name: "Party" });
  await guestPanel.getByRole("textbox", { name: "Message" }).fill("Hello from the phone");
  await guestPanel.getByRole("button", { name: "Send" }).click();
  await panel.getByText("Hello from the phone").waitFor();
  assert.equal(await guestPanel.getByRole("button", { name: "Invite guest by link" }).count(), 0);
  await host.waitForTimeout(450);
  await panel.screenshot({ path: `${out}/joined.png` });
  console.log("Guest joined on mobile without a password and sent a message to the host.");
  await other.goto(link);
  await other.getByRole("heading", { name: "This join link doesn’t work anymore" }).waitFor();
  await other.screenshot({ path: `${out}/used.png` });
  await invite.click();
  assert.equal(await name.inputValue(), "");
  await name.fill("Alex");
  await create.click();
  assert.equal(await sheet.getByLabel("Join link", { exact: true }).inputValue() !== link, true);
  assert.deepEqual(errors, []);
  console.log("Another browser could not reuse the link. The host created a new link in the same party.");
} finally {
  await browser.close();
}
