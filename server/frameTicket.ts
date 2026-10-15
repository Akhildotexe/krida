/*
 * Tickets for the frames Worker (workers/frames): /api/frames?ticket gives a signed-in browser one per file, and the
 * Worker checks it without asking Convex. Both hold FRAMES_SECRET. A ticket names one file and lasts a day, so a leaked
 * one reads keyframes of that file only, until it runs out.
 */

const DAY_MS = 24 * 60 * 60_000;
/** Vercel signs and Cloudflare checks, each by its own clock: a fresh ticket may look a little more than a day off. */
const SKEW_MS = 5 * 60_000;

const key = (secret: string) =>
  crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
const message = (size: number, expires: number) => new TextEncoder().encode(`frames ${size} ${expires}`);

export type FrameTicket = { expires: number; ticket: string };

/** A ticket for the file that is `size` bytes, from now for a day. */
export async function signTicket(secret: string, size: number, now = Date.now()): Promise<FrameTicket> {
  const expires = now + DAY_MS;
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await key(secret), message(size, expires)));
  return { expires, ticket: [...signature].map((b) => b.toString(16).padStart(2, "0")).join("") };
}

/** Whether `ticket` was signed with `secret` for this file and hasn't run out. Compared in constant time. */
export async function checkTicket(secret: string, size: number, expires: number, ticket: string, now = Date.now()) {
  if (!Number.isSafeInteger(expires) || expires < now || expires > now + DAY_MS + SKEW_MS || !/^[0-9a-f]{64}$/.test(ticket)) return false;
  const signature = Uint8Array.from(ticket.match(/../g)!, (h) => parseInt(h, 16));
  return crypto.subtle.verify("HMAC", await key(secret), signature, message(size, expires));
}
