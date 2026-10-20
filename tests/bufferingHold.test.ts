import { expect, test } from "vitest";
import type { Member } from "../src/features/party";
import { bufferingHold } from "../src/features/player/together";

const member = (id: string, fields: Partial<Member> = {}) =>
  ({ _id: id, name: id, isMe: false, watching: true, buffering: false, ...fields }) as Member;

test("watching alone, a stall holds no one: there's no one to wait for", () => {
  const { holdFor } = bufferingHold([member("me", { isMe: true })], "me", true);
  expect(holdFor).toEqual([]);
});

test("alone with a friend who is only browsing, a stall still holds no one", () => {
  const online = [member("me", { isMe: true }), member("sahir", { watching: false, buffering: true })];
  expect(bufferingHold(online, "me", true).holdFor).toEqual([]);
});

test("in a party, my stall holds the room and the other viewer leads", () => {
  const me = member("a-me", { isMe: true });
  const sahir = member("b-sahir");
  const { holdFor, iLead } = bufferingHold([me, sahir], "a-me", true);
  expect(holdFor.map((x) => x._id)).toEqual(["a-me"]);
  expect(iLead).toBe(false);
});

test("in a party, their stall holds the room and I lead", () => {
  const me = member("a-me", { isMe: true });
  const sahir = member("b-sahir", { buffering: true });
  const { holdFor, iLead } = bufferingHold([me, sahir], "a-me", false);
  expect(holdFor.map((x) => x._id)).toEqual(["b-sahir"]);
  expect(iLead).toBe(true);
});
