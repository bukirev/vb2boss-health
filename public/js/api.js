/**
 * Получение сводки из локального API или статического JSON.
 */

const APP_URL = new URL("../", import.meta.url);
export const LOCAL_SERVER = APP_URL.pathname === "/" &&
  ["127.0.0.1", "localhost", "[::1]"].includes(APP_URL.hostname);
const SUMMARY_URL = new URL(LOCAL_SERVER ? "api/summary" : "data/summary.json", APP_URL);

async function fetchWithTimeout(url, { timeout = 15_000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, {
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
      const error = new Error(`Failed to fetch ${url}: HTTP ${response.status}`);
      error.status = response.status;
      error.code = "http_error";
      throw error;
    }
    return data;
  } catch (error) {
    if (error?.name === "AbortError") {
      const timeoutError = new Error("Request timed out");
      timeoutError.code = "timeout";
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function getSummary() {
  return fetchWithTimeout(SUMMARY_URL);
}

export async function refreshSummary() {
  const url = new URL(SUMMARY_URL);
  if (LOCAL_SERVER) url.searchParams.set("refresh", "1");
  else url.searchParams.set("_", Date.now());
  return fetchWithTimeout(url, { timeout: 10_000 });
}

export async function getServerConfig() {
  if (LOCAL_SERVER) return fetchWithTimeout(new URL("api/config", APP_URL));
  return {
    tunnel: {
      vb2map: false,
      peer2per: false,
    },
  };
}