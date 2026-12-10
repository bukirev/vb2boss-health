/**
 * HTTP-клиент для серверной части: таймауты, ограничение размера ответа и
 * аккуратные ошибки без утечки заголовков и токенов.
 */

export class HttpError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "HttpError";
    this.code = code;
    Object.assign(this, details);
  }
}

const DEFAULT_HEADERS = {
  "user-agent": "vb2boss-health/1.0 (local monitor)",
  accept: "*/*",
};

export async function requestText(url, options = {}) {
  const {
    timeoutMs = 10_000,
    headers = {},
    maxBytes = 1_500_000,
    method = "GET",
  } = options;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = performance.now();

  try {
    const response = await fetch(url, {
      method,
      headers: { ...DEFAULT_HEADERS, ...headers },
      signal: controller.signal,
      redirect: "follow",
      cache: "no-store",
    });

    const text = await readLimited(response, maxBytes);
    return {
      url: response.url || url,
      status: response.status,
      ok: response.ok,
      contentType: response.headers.get("content-type") || "",
      text,
      latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
    };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error?.name === "AbortError") {
      throw new HttpError("timeout", `Таймаут ${Math.round(timeoutMs / 1000)} с`, {
        url,
      });
    }
    throw new HttpError("network", describeNetworkError(error), {
      url,
      cause: error?.cause?.code || error?.message || String(error),
    });
  } finally {
    clearTimeout(timer);
  }
}

async function readLimited(response, maxBytes) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new HttpError("toolarge", "Ответ источника слишком большой", {
          maxBytes,
        });
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock?.();
  }

  return Buffer.concat(chunks).toString("utf8").replace(/^\uFEFF/, "");
}

export function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function describeNetworkError(error) {
  const code = error?.cause?.code || error?.code || "";
  switch (code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return "DNS-имя не разрешается";
    case "ECONNREFUSED":
      return "Соединение отклонено";
    case "ECONNRESET":
      return "Соединение сброшено";
    case "ETIMEDOUT":
    case "UND_ERR_CONNECT_TIMEOUT":
      return "Истёк таймаут соединения";
    case "CERT_HAS_EXPIRED":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
      return "Ошибка проверки TLS-сертификата";
    default:
      return "Сетевая ошибка или TLS не прошёл проверку";
  }
}
