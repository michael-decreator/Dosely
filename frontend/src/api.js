/* All business requests go through Express. The browser never handles
   the session token directly: the HTTP-only cookie is sent automatically. */
export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function api(path, { method = "GET", body, signal } = {}) {
  if (!path.startsWith("/api/")) throw new Error("Invalid API path.");
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 20000);
  try {
    const response = await fetch(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
      ...(body === undefined ? {} : {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new ApiError(data?.message || "The request could not be completed.", response.status);
    }
    if (!data || typeof data !== "object") {
      throw new ApiError("Unexpected server response. Check the Express API and Vite proxy.", response.status);
    }
    return data;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (controller.signal.aborted) {
      throw new ApiError("The request was interrupted or timed out. Please try again.");
    }
    throw new ApiError("Cannot reach the local Dosely server. Check the backend terminal.");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export async function getSession(options) {
  try {
    const data = await api("/api/auth/me", options);
    if (!data.user?.id || !data.workspace?.id) {
      throw new ApiError("The server returned an incomplete session.");
    }
    return data;
  } catch (error) {
    if (error.status === 401) return null;
    throw error;
  }
}

export async function getCloudStatus(options) {
  try {
    const data = await api("/api/cloud-health", options);
    if (data.status === "success" || data.status === "ok" || data.connected === true) {
      return "online";
    }
    if (data.status === "error" || data.connected === false || data.status === "offline") {
      return "unavailable";
    }
    return "unknown";
  } catch (error) {
    if (error.status === 404) return "unknown";
    return "unavailable";
  }
}

export function passwordError(password) {
  if ([...password].length < 15) return "Use at least 15 characters.";
  if (new TextEncoder().encode(password).length > 72) return "Password must not exceed 72 UTF-8 bytes.";
  return "";
}
