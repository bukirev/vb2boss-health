/**
 * Тонкая обёртка над локальным API. Токен Radar передаётся только в POST
 * и никогда не сохраняется на клиенте.
 */

const JSON_HEADERS = {
  accept: "application/json",
  "content-type": "application/json",
};

async function request(path, { method = "GET", body = null, timeout = 25_000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(path, {
      method,
      headers: JSON_HEADERS,
      body: body == null ? undefined : JSON.stringify(body),
      signal: controller.signal,
      cache: "no-store",
      credentials: "same-origin",
    });

    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }

    if (!response.ok) {
      const error = new Error(
        data?.message || `Локальный сервер ответил HTTP ${response.status}`,
      );
      error.status = response.status;
      error.code = data?.error || "http_error";
      throw error;
    }

    return data;
  } catch (error) {
    if (error?.name === "AbortError") {
      const timeoutError = new Error("Локальный сервер не ответил вовремя");
      timeoutError.code = "timeout";
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export function getSummary() {
  return request("/api/summary");
}

export function refreshSummary() {
  return request("/api/refresh", {
    method: "POST",
    body: {},
    timeout: 35_000,
  });
}

export function getServerConfig() {
  return request("/api/config", { timeout: 8_000 });
}
