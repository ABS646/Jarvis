import { afterEach, describe, expect, it, vi } from "vitest";
import { ensurePrivateBucket } from "./storage";

const jsonResponse = (status: number, value: unknown) => new Response(JSON.stringify(value), {
  status,
  headers: { "content-type": "application/json" },
});

afterEach(() => vi.unstubAllGlobals());

describe("private media bucket setup", () => {
  it("treats BucketAlreadyExists inside HTTP 400 as success, then enforces private access", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(400, { statusCode: "409", error: "Duplicate", message: "BucketAlreadyExists" }))
      .mockResolvedValueOnce(jsonResponse(200, { message: "updated" }))
      .mockResolvedValueOnce(jsonResponse(200, { id: "jarvis-media", public: false }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(ensurePrivateBucket("https://example.supabase.co", "service-role-secret")).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1][0]).toBe("https://example.supabase.co/storage/v1/bucket/jarvis-media");
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "PUT" });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body as string)).toMatchObject({ public: false });
  });

  it("recognizes statusCode 409 even when the HTTP response is 400", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(400, { statusCode: "409" }))
      .mockResolvedValueOnce(jsonResponse(200, { message: "updated" }))
      .mockResolvedValueOnce(jsonResponse(200, { id: "jarvis-media", public: false }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(ensurePrivateBucket("https://example.supabase.co", "service-role-secret")).resolves.toBeUndefined();
  });
  it("rejects an existing bucket if privacy cannot be enforced", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(409, { message: "Bucket already exists" }))
      .mockResolvedValueOnce(jsonResponse(500, { message: "update failed" }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(ensurePrivateBucket("https://example.supabase.co", "service-role-secret"))
      .rejects.toThrow("Private storage bucket could not be secured (500)");
  });

  it("rejects a bucket that reports public access after update", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(200, { id: "jarvis-media" }))
      .mockResolvedValueOnce(jsonResponse(200, { message: "updated" }))
      .mockResolvedValueOnce(jsonResponse(200, { id: "jarvis-media", public: true }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(ensurePrivateBucket("https://example.supabase.co", "service-role-secret"))
      .rejects.toThrow("the media bucket must be private");
  });
});
