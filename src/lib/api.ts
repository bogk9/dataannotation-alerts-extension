import { API_BASE_URL } from "../config.js";
export interface Status {
  setupStep?: "install" | "enable" | null;
  isLinked: boolean;
}

export async function apiRequest<T = unknown>(
  endpoint: string,
  body: Record<string, unknown>,
): Promise<{ success: boolean; message: string; data?: T }> {
  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  let result;
  try { result = await response.json(); }
  catch (error) {
    if (error instanceof SyntaxError) throw new Error(`API returned invalid JSON (${response.status})`);
    throw error;
  }
  if (!result || typeof result.success !== "boolean") throw new Error("API returned an invalid response");
  if (!response.ok || !result.success) throw new Error(result.message || `Request failed (${response.status})`);
  return result;
}
