import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publicPlatformConfig, publicPlatformScript } from "./_core/publicConfig";
import { getSessionCookieOptions } from "./_core/cookies";
import { sdk } from "./_core/sdk";
import { listLLMModels } from "./_core/llm";
import { COOKIE_NAME } from "../shared/const";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
beforeEach(() => {
  for (const name of [
    "OPENROUTER_API_KEY",
    "OPENAI_API_KEY",
    "AI_GATEWAY_API_KEY",
    "VERCEL_OIDC_TOKEN",
    "GEMINI_API_KEY",
    "MANUS_API_URL",
    "MANUS_API_KEY",
    "LLM_PROVIDER",
  ]) vi.stubEnv(name, "");
});
describe("current platform integration", () => {
  it("exposes only named public runtime configuration", () => {
    const env = { JARVIS_APP_ID: "project-test", OPENROUTER_API_KEY: "server-only-test", JARVIS_SESSION_SECRET: "signing-only-test", DATABASE_URL: "db-only-test", SUPABASE_SERVICE_ROLE_KEY: "service-only-test", PUBLIC_ANALYTICS_ENDPOINT: "https://analytics.example", PUBLIC_ANALYTICS_WEBSITE_ID: "site-test", MANUS_API_BROWSER_KEY: "public-browser-test" };
    expect(publicPlatformConfig(env)).toMatchObject({ projectId: "project-test", apiBrowserKey: "public-browser-test" });
    const script = publicPlatformScript(env);
    for (const value of [env.OPENROUTER_API_KEY, env.JARVIS_SESSION_SECRET, env.SUPABASE_SERVICE_ROLE_KEY, env.DATABASE_URL]) expect(script).not.toContain(value);
    const appended: unknown[] = [];
    const fakeDocument = { createElement: () => ({ setAttribute() {} }), head: { appendChild: (node: unknown) => appended.push(node) } };
    new Function("window", "document", script)({}, fakeDocument);
    expect(appended).toHaveLength(0);
    new Function("window", "document", publicPlatformScript({}))({}, fakeDocument);
    expect(appended).toHaveLength(0);
  });
  it("does not guess a production API when the project environment is absent", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", ""); vi.stubEnv("LLM_PROVIDER", "");
    const request = vi.fn(); vi.stubGlobal("fetch", request);
    await expect(listLLMModels()).rejects.toThrow("OPENROUTER_API_KEY");
    expect(request).not.toHaveBeenCalled();
  });
  it("uses a distinct secure app cookie behind the HTTPS Preview proxy", () => {
    expect(COOKIE_NAME).not.toBe("app_session_id");
    expect(getSessionCookieOptions({ protocol: "http", headers: {} } as never)).toMatchObject({ secure: true, httpOnly: true, sameSite: "none" });
  });
  it("binds signed app sessions to this project and accepts an empty display name", async () => {
    vi.stubEnv("JARVIS_APP_ID", "project-test");
    vi.stubEnv("JARVIS_SESSION_SECRET", "unit-test-signing-key-never-deployed");
    const token = await sdk.signSession({ openId: "user-test", appId: "project-test", name: "" });
    expect(await sdk.verifySession(token)).toMatchObject({ openId: "user-test" });
    vi.stubEnv("JARVIS_APP_ID", "different-project");
    expect(await sdk.verifySession(token)).toBeNull();
  });
});
