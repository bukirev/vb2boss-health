import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { loadConfig } from "./lib/config.js";
import { parseJson, requestText } from "./lib/http.js";
import { collectAll } from "./lib/providers/index.js";
import { buildSummary } from "./lib/summary.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, "public");
const RADAR_API = "https://radar.vb2tr.ru/api/v1/vps-health?events_limit=100";
const MAX_BODY_BYTES = 8 * 1024;

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join("; ");

const MIME = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".webmanifest", "application/manifest+json; charset=utf-8"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".ico", "image/x-icon"],
  [".txt", "text/plain; charset=utf-8"],
]);

class ApiError extends Error {
  constructor(status, message, code = "error") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function createHealthServer({
  config,
  rootDir = PUBLIC_DIR,
  logger = console,
  collect = collectAll,
  now = () => Date.now(),
} = {}) {
  if (!config) throw new Error("config обязателен");

  const state = {
    cache: null,
    inFlight: null,
    refreshes: 0,
    radarCursor: {
      instanceId: null,
      sinceId: null,
    },
  };

  const server = http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const status = error instanceof ApiError ? error.status : 500;
      const message =
        error instanceof ApiError
          ? error.message
          : "Внутренняя ошибка локального сервера";
      if (!(error instanceof ApiError)) {
        logger.error("[server] unhandled:", sanitize(error?.message || String(error)));
      }
      sendJson(req, res, status, { error: error.code || "internal", message });
    });
  });

  server.on("listening", () => {
    const address = server.address();
    logger.info(
      `[server] http://127.0.0.1:${address.port}/ · кэш ${config.cacheSeconds} с · таймаут ${Math.round(
        config.requestTimeoutMs / 1000,
      )} с`,
    );
    logger.info(
      `[server] туннели: VB2Map ${config.vb2mapTunnelUrl ? "да" : "нет"}, peer2per ${
        config.peer2perTunnelUrl ? "да" : "нет"
      }`,
    );
  });

  async function getSummary(force = false) {
    const current = now();
    if (
      !force &&
      state.cache &&
      current - state.cache.at < config.cacheSeconds * 1000
    ) {
      return {
        summary: state.cache.value,
        cached: true,
        cacheAgeMs: Math.max(0, current - state.cache.at),
      };
    }

    if (state.inFlight) {
      const summary = await state.inFlight;
      return { summary, cached: false, cacheAgeMs: 0 };
    }

    state.inFlight = (async () => {
      const started = now();
      const ctx = {
        requestText,
        parseJson,
        now,
        config,
        radarCursor: state.radarCursor,
      };
      const services = await collect(ctx);
      const summary = buildSummary(services, {
        settings: publicSettings(),
        durationMs: Math.max(0, Math.round(now() - started)),
      });

      // Update Radar event cursor from the radar service response
      const radarService = services.find((s) => s.id === "radar");
      if (radarService?.extra?.journal?.totalEvents != null) {
        const newInstanceId = radarService.extra.journal.instanceId || null;
        const events = radarService.events || [];
        if (events.length > 0) {
          const maxEventId = Math.max(...events.map((e) => Number(e.id || 0)).filter((n) => n > 0));
          if (maxEventId > 0) {
            // Reset cursor if instanceId changed
            if (state.radarCursor.instanceId && state.radarCursor.instanceId !== newInstanceId) {
              state.radarCursor.sinceId = null;
              logger.info("[server] Radar journal instanceId changed, resetting event cursor");
            }
            state.radarCursor.instanceId = newInstanceId;
            state.radarCursor.sinceId = maxEventId;
          }
        }
      }

      state.cache = { at: now(), value: summary };
      state.refreshes += 1;
      logger.info(
        `[summary] #${state.refreshes} ${services
          .map((service) => `${service.id}=${service.status}`)
          .join(" ")} · ${summary.durationMs} мс`,
      );
      return summary;
    })().finally(() => {
      state.inFlight = null;
    });

    const summary = await state.inFlight;
    return { summary, cached: false, cacheAgeMs: 0 };
  }

  function publicSettings() {
    return {
      tunnels: {
        vb2map: Boolean(config.vb2mapTunnelUrl),
        peer2per: Boolean(config.peer2perTunnelUrl),
      },
      cacheSeconds: config.cacheSeconds,
      requestTimeoutMs: config.requestTimeoutMs,
      poll: { minSec: 15, defaultSec: 30, maxSec: 300 },
    };
  }

  async function handle(req, res) {
    setSecurityHeaders(res);
    const host = String(req.headers.host || "").toLowerCase();
    if (!isAllowedHost(host, server, config)) {
      throw new ApiError(403, "Доступ разрешён только с 127.0.0.1 или localhost", "forbidden_host");
    }
    if (!isSameOrigin(req, host)) {
      throw new ApiError(403, "Запрос с другого origin отклонён", "forbidden_origin");
    }

    const url = new URL(req.url || "/", `http://${host || "127.0.0.1"}`);
    const pathname = url.pathname;

    if (pathname.startsWith("/api/")) {
      await handleApi(req, res, url, pathname);
      return;
    }

    await handleStatic(req, res, pathname, rootDir);
  }

  async function handleApi(req, res, url, pathname) {
    if (pathname === "/api/summary") {
      requireMethod(req, ["GET", "HEAD"]);
      const force = url.searchParams.get("refresh") === "1";
      const result = await getSummary(force);
      sendJson(req, res, 200, {
        ...result.summary,
        serverTime: new Date(now()).toISOString(),
        cached: result.cached,
        cacheAgeMs: Math.round(result.cacheAgeMs),
      });
      return;
    }

    if (pathname === "/api/config") {
      requireMethod(req, ["GET", "HEAD"]);
      sendJson(req, res, 200, publicSettings());
      return;
    }

    if (pathname === "/api/refresh") {
      requireMethod(req, ["POST"]);
      await readJsonBody(req);
      const result = await getSummary(true);
      sendJson(req, res, 200, {
        ...result.summary,
        serverTime: new Date(now()).toISOString(),
        cached: false,
        cacheAgeMs: 0,
      });
      return;
    }

    throw new ApiError(404, "API-метод не найден", "not_found");
  }

  async function handleStatic(req, res, pathname, root) {
    requireMethod(req, ["GET", "HEAD"]);
    const filePath = resolveStaticPath(root, pathname);
    if (!filePath) throw new ApiError(404, "Файл не найден", "not_found");

    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch {
      throw new ApiError(404, "Файл не найден", "not_found");
    }
    if (!stat.isFile()) throw new ApiError(404, "Файл не найден", "not_found");

    const extension = path.extname(filePath).toLowerCase();
    const contentType = MIME.get(extension) || "application/octet-stream";
    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Length", stat.size);
    res.setHeader("Cache-Control", "no-cache");
    if (path.basename(filePath) === "sw.js") {
      res.setHeader("Service-Worker-Allowed", "/");
    }
    res.statusCode = 200;
    if (req.method === "HEAD") {
      res.end();
      return;
    }

    const data = await fs.readFile(filePath);
    res.end(data);
  }

  return {
    server,
    getSummary,
    state,
    publicSettings,
  };
}

export function resolveStaticPath(root, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (!decoded || decoded === "/") decoded = "/index.html";
  if (decoded.includes("\0") || decoded.includes("\\")) return null;

  const normalized = path.posix.normalize(decoded);
  if (normalized.includes("..")) return null;

  const relative = normalized.replace(/^\/+/, "");
  if (!relative) return null;
  const segments = relative.split("/");
  if (segments.some((segment) => !segment || segment.startsWith("."))) return null;

  const rootPath = path.resolve(root);
  const full = path.resolve(rootPath, ...segments);
  if (!isInside(rootPath, full)) return null;
  return full;
}

function isInside(rootPath, candidate) {
  const normalizedRoot = rootPath.endsWith(path.sep) ? rootPath : `${rootPath}${path.sep}`;
  const left = process.platform === "win32" ? normalizedRoot.toLowerCase() : normalizedRoot;
  const right = process.platform === "win32" ? candidate.toLowerCase() : candidate;
  return right.startsWith(left);
}

function isAllowedHost(host, server, config) {
  const address = server.address();
  const port =
    address && typeof address === "object" && address.port
      ? address.port
      : config.port;
  const allowed = new Set([
    `127.0.0.1:${port}`,
    `localhost:${port}`,
  ]);
  if (port === 80) {
    allowed.add("127.0.0.1");
    allowed.add("localhost");
  }
  return allowed.has(host);
}

function isSameOrigin(req, host) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return parsed.host.toLowerCase() === host;
  } catch {
    return false;
  }
}

function requireMethod(req, allowed) {
  if (!allowed.includes(req.method)) {
    throw new ApiError(405, "Метод не поддерживается", "method_not_allowed");
  }
}

async function readJsonBody(req) {
  const type = String(req.headers["content-type"] || "").toLowerCase();
  if (!type.startsWith("application/json")) {
    throw new ApiError(415, "Ожидается Content-Type: application/json", "unsupported_media_type");
  }

  req.setTimeout(5_000, () => req.destroy());
  let total = 0;
  const chunks = [];
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      throw new ApiError(413, "Тело запроса слишком большое", "payload_too_large");
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ApiError(400, "Некорректный JSON", "invalid_json");
  }
}

function enforceTokenRateLimit(attempts, current) {
  const windowMs = 5 * 60 * 1000;
  const recent = attempts.filter((timestamp) => current - timestamp < windowMs);
  if (recent.length >= 5) {
    throw new ApiError(
      429,
      "Слишком много попыток проверки токена. Подождите несколько минут.",
      "rate_limited",
    );
  }
  recent.push(current);
  attempts.splice(0, attempts.length, ...recent);
}

function setSecurityHeaders(res) {
  res.setHeader("Content-Security-Policy", CSP);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
}

function sendJson(req, res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Length", body.length);
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  res.end(body);
}

function logRefreshError(logger, error) {
  logger.warn(`[summary] фоновое обновление не удалось: ${sanitize(error?.message || error)}`);
}

function sanitize(message) {
  return String(message || "неизвестно").replace(/\s+/g, " ").slice(0, 300);
}

async function main() {
  const config = loadConfig({ rootDir: ROOT });
  for (const warning of config.warnings) console.warn(`[config] ${warning}`);

  const app = createHealthServer({ config, rootDir: PUBLIC_DIR, logger: console });
  app.server.on("error", (error) => {
    if (error?.code === "EADDRINUSE") {
      console.error(
        `Порт ${config.port} уже занят. Закройте старый процесс или укажите другой порт в config.local.json.`,
      );
    } else {
      console.error(`Сервер не запустился: ${error?.message || error}`);
    }
    process.exitCode = 1;
  });

  app.server.listen(config.port, "127.0.0.1", () => {
    console.log("");
    console.log("  VB2BOSS Health запущен.");
    console.log(`  Откройте: http://127.0.0.1:${config.port}/`);
    console.log("  Остановка: Ctrl+C");
    console.log("");
    app.getSummary(true).catch((error) => {
      console.warn(`[summary] первичный сбор не удался: ${sanitize(error?.message || error)}`);
    });
  });

  const shutdown = () => {
    console.log("\n[server] остановка...");
    app.server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3_000).unref();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

const isEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntry) {
  main().catch((error) => {
    console.error(`Ошибка запуска: ${sanitize(error?.message || error)}`);
    process.exitCode = 1;
  });
}

export { ROOT, PUBLIC_DIR, RADAR_API, CSP };
