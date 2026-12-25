import { afterEach, describe, expect, it } from "vitest";
import { ENV } from "./env";

const originalJarvisSecret = process.env.JARVIS_SESSION_SECRET;
const originalLegacySecret = process.env.MANUS_JWT_SECRET;

afterEach(() => {
  if (originalJarvisSecret === undefined) delete process.env.JARVIS_SESSION_SECRET;
  else process.env.JARVIS_SESSION_SECRET = originalJarvisSecret;
  if (originalLegacySecret === undefined) delete process.env.MANUS_JWT_SECRET;
  else process.env.MANUS_JWT_SECRET = originalLegacySecret;
});

describe("ENV.cookieSecret", () => {
  it("prefers a configured J.A.R.V.I.S session secret", () => {
    process.env.JARVIS_SESSION_SECRET = "jarvis-secret";
    process.env.MANUS_JWT_SECRET = "legacy-secret";
    expect(ENV.cookieSecret).toBe("jarvis-secret");
  });

  it("falls back to the legacy secret when the J.A.R.V.I.S value is empty", () => {
    process.env.JARVIS_SESSION_SECRET = "";
    process.env.MANUS_JWT_SECRET = "legacy-secret";
    expect(ENV.cookieSecret).toBe("legacy-secret");
  });

  it("falls back to the legacy secret when the J.A.R.V.I.S value is whitespace", () => {
    process.env.JARVIS_SESSION_SECRET = "   ";
    process.env.MANUS_JWT_SECRET = "legacy-secret";
    expect(ENV.cookieSecret).toBe("legacy-secret");
  });

  it("returns an empty string when neither secret is configured", () => {
    delete process.env.JARVIS_SESSION_SECRET;
    delete process.env.MANUS_JWT_SECRET;
    expect(ENV.cookieSecret).toBe("");
  });
});
