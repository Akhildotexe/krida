import { describe, expect, test } from "vitest";
import { arrivals, names } from "../src/features/party/presence";

const AT = Date.UTC(2026, 9, 20, 21, 0);
const member = (_id: string, name: string, lastSeenAt = AT, isMe = false) => ({ _id, name, lastSeenAt, isMe });
const ids = (list: { _id: string }[]) => new Set(list.map((m) => m._id));

describe("who joined", () => {
  const me = member("me", "Kausthubh", AT, true);
  const sahir = member("sahir", "Sahir");

  test("the first member list is who was already here", () => {
    expect(arrivals(null, [me, sahir])).toEqual([]);
  });

  test("a heartbeat that lapsed and came back isn't an arrival: Sahir locked his phone for a minute", () => {
    const before = [me, sahir];
    const after = [me, member("sahir", "Sahir", AT + 60_000)];
    expect(arrivals(ids(before), after)).toEqual([]);
  });

  test("someone new in the member list has arrived", () => {
    expect(arrivals(ids([me, sahir]), [me, sahir, member("ana", "Ana")])).toEqual(["Ana"]);
  });

  test("someone who left and joined again arrives again", () => {
    expect(arrivals(ids([me]), [me, sahir])).toEqual(["Sahir"]);
  });

  test("you never arrive in your own party", () => {
    expect(arrivals(ids([sahir]), [sahir, me])).toEqual([]);
  });
});

describe("a list of names in a sentence", () => {
  test("one other", () => {
    expect(names(["Sahir"])).toBe("Sahir");
  });
  test("two others", () => {
    expect(names(["Sahir", "Ana"])).toBe("Sahir and Ana");
  });
  test("three others get commas, not a chain of ands", () => {
    expect(names(["Sahir", "Ana", "Guest"])).toBe("Sahir, Ana and Guest");
  });
  test("nobody is an empty string, for the caller to word", () => {
    expect(names([])).toBe("");
  });
});
