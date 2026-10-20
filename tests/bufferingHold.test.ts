import { expect, test } from "vitest";
import type { Member } from "../src/features/party";
import { bufferingHold } from "../src/features/player/together";

const member = (id: string, fields: Partial<Member> = {}) =>
  ({ _id: id, name: id, isMe: false, watching: true, buffering: false, ...fields }) as Member;

test("watching alone, a stall still holds the room's clock, but nobody is said to be waiting", () => {
  const { holdFor, iLead, together } = bufferingHold([member("me", { isMe: true })], "me", true);
  // Holding stops the clock where the picture stalled, so it doesn't jump ahead once it loads.
  expect(holdFor.map((x) => x._id)).toEqual(["me"]);
  expect(iLead).toBe(true);
  expect(together).toBe(false);
});

test("a friend who is only browsing doesn't make it a watch together", () => {
  const online = [member("me", { isMe: true }), member("sahir", { watching: false, buffering: true })];
  const { holdFor, together } = bufferingHold(online, "me", true);
  expect(holdFor.map((x) => x._id)).toEqual(["me"]);
  expect(together).toBe(false);
});

test("in a party, my stall holds the room and the other viewer leads", () => {
  const me = member("a-me", { isMe: true });
  const sahir = member("b-sahir");
  const { holdFor, iLead, together } = bufferingHold([me, sahir], "a-me", true);
  expect(holdFor.map((x) => x._id)).toEqual(["a-me"]);
  expect(iLead).toBe(false);
  expect(together).toBe(true);
});

test("in a party, their stall holds the room and I lead", () => {
  const me = member("a-me", { isMe: true });
  const sahir = member("b-sahir", { buffering: true });
  const { holdFor, iLead } = bufferingHold([me, sahir], "a-me", false);
  expect(holdFor.map((x) => x._id)).toEqual(["b-sahir"]);
  expect(iLead).toBe(true);
});
