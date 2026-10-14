import { describe, expect, test } from "vitest";
import { checkTicket, signTicket } from "../server/frameTicket";

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60_000;

describe("frame tickets", () => {
  test("a ticket reads the file it names for a day", async () => {
    const t = await signTicket("secret", 34_304_564_141, NOW);
    expect(t.expires).toBe(NOW + DAY);
    expect(t.ticket).toMatch(/^[0-9a-f]{64}$/);
    expect(await checkTicket("secret", 34_304_564_141, t.expires, t.ticket, NOW + 60_000)).toBe(true);
  });

  test("a fresh ticket passes where the checker's clock is a little behind the signer's", async () => {
    const t = await signTicket("secret", 7, NOW);
    expect(await checkTicket("secret", 7, t.expires, t.ticket, NOW - 2_000)).toBe(true);
  });

  test("refuses another file, another secret, a changed expiry, and a ticket that ran out", async () => {
    const t = await signTicket("secret", 34_304_564_141, NOW);
    expect(await checkTicket("secret", 34_304_564_142, t.expires, t.ticket, NOW)).toBe(false);
    expect(await checkTicket("other", 34_304_564_141, t.expires, t.ticket, NOW)).toBe(false);
    expect(await checkTicket("secret", 34_304_564_141, t.expires - 1, t.ticket, NOW)).toBe(false);
    expect(await checkTicket("secret", 34_304_564_141, t.expires, t.ticket, NOW + DAY + 1)).toBe(false);
  });

  test("refuses an expiry more than a day off, and anything that isn't a ticket", async () => {
    const later = await signTicket("secret", 7, NOW + DAY);
    // Further off than a day and the 5 minutes allowed for the two clocks.
    expect(await checkTicket("secret", 7, later.expires, later.ticket, NOW)).toBe(false);
    const t = await signTicket("secret", 7, NOW);
    expect(await checkTicket("secret", 7, t.expires, t.ticket.toUpperCase(), NOW)).toBe(false);
    expect(await checkTicket("secret", 7, t.expires, "", NOW)).toBe(false);
    expect(await checkTicket("secret", 7, Number.NaN, t.ticket, NOW)).toBe(false);
  });
});
