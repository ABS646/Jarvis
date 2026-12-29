export async function readJsonResponse<T>(response: Response, source: string): Promise<T> {
  const body = await response.text();
  if (!response.ok) {
    const detail = body.replace(/\s+/g, " ").trim().slice(0, 240);
    throw new Error(`${source} returned HTTP ${response.status}${detail ? `: ${detail}` : "."}`);
  }
  try {
    return JSON.parse(body) as T;
  } catch {
    const preview = body.replace(/\s+/g, " ").trim().slice(0, 160);
    throw new Error(
      `${source} returned a non-JSON response (HTTP ${response.status}).${preview ? ` Response: ${preview}` : " The response body was empty."}`
    );
  }
}
