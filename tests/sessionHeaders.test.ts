import { ConvexHttpClient } from "convex/browser";
import { expect, test, vi } from "vitest";
import { requireSessionHeaders } from "../server/session";

test("a revoked session cannot reuse a previous authorization on the same server", async () => {
  const request = new Request("https://krida.test/api/ratings", {
    headers: { "x-krida-backend": "https://marvelous-hare-564.convex.cloud", "x-krida-session": "revocation-test" },
  });
  const query = vi.spyOn(ConvexHttpClient.prototype, "query")
    .mockResolvedValueOnce({ _id: "profile", name: "QA" })
    .mockResolvedValueOnce(null);
  try {
    await requireSessionHeaders(request);
    await expect(requireSessionHeaders(request)).rejects.toThrow("Sign in again");
    expect(query).toHaveBeenCalledTimes(2);
  } finally {
    query.mockRestore();
  }
});
