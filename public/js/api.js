/**
 * Получение сводки из статического JSON (GitHub Pages).
 * Никакого локального сервера не требуется.
 */

const SUMMARY_URL = "/data/summary.json";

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
  // На GitHub Pages обновление происходит через GitHub Actions (каждые 2 мин)
  // Здесь просто перезагружаем JSON с bust-кэшем
  const url = `${SUMMARY_URL}?_=${Date.now()}`;
  return fetchWithTimeout(url, { timeout: 10_000 });
}

export async function getServerConfig() {
  // Конфиг теперь не нужен (нет локального сервера, нет туннелей, нет токенов)
  return {
    tunnel: {
      vb2map: false,
      peer2per: false,
    },
  };
}