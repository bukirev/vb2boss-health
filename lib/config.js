import fs from "node:fs";
import path from "node:path";

const DEFAULT_PORT = 8787;
const DEFAULT_CACHE_SECONDS = 8;
const DEFAULT_TIMEOUT_MS = 10_000;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function loadConfig({ rootDir, env = process.env } = {}) {
  const base = rootDir || process.cwd();
  const configPath = env.VB2BOSS_HEALTH_CONFIG
    ? path.resolve(base, env.VB2BOSS_HEALTH_CONFIG)
    : path.join(base, "config.local.json");

  const warnings = [];
  const fileConfig = readConfigFile(configPath, warnings);
  const port = normalizePort(env.VB2BOSS_HEALTH_PORT ?? fileConfig.port, warnings);
  const cacheSeconds = normalizeCacheSeconds(
    env.VB2BOSS_HEALTH_CACHE_SECONDS ?? fileConfig.cacheSeconds,
    warnings,
  );
  const timeoutMs = normalizeTimeout(
    env.VB2BOSS_HEALTH_TIMEOUT_MS ?? fileConfig.requestTimeoutMs,
    warnings,
  );

  const vb2mapTunnelUrl = normalizeLoopbackUrl(
    env.VB2MAP_TUNNEL_URL ?? fileConfig.vb2mapTunnelUrl,
    "VB2MAP_TUNNEL_URL",
    warnings,
  );
  const peer2perTunnelUrl = normalizeLoopbackUrl(
    env.PEER2PER_TUNNEL_URL ?? fileConfig.peer2perTunnelUrl,
    "PEER2PER_TUNNEL_URL",
    warnings,
  );

  return {
    port,
    cacheSeconds,
    requestTimeoutMs: timeoutMs,
    vb2mapTunnelUrl,
    peer2perTunnelUrl,
    configPath,
    warnings,
  };
}

function readConfigFile(configPath, warnings) {
  try {
    const text = fs.readFileSync(configPath, "utf8").replace(/^\uFEFF/, "");
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("корневой элемент должен быть объектом");
    }
    return parsed;
  } catch (error) {
    if (error?.code === "ENOENT") return {};
    throw new Error(
      `Не удалось прочитать ${path.basename(configPath)}: ${sanitize(error.message)}`,
    );
  }
}

function normalizePort(raw, warnings) {
  if (raw == null || raw === "") return DEFAULT_PORT;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1024 || value > 65535) {
    warnings.push("Порт должен быть целым числом от 1024 до 65535. Использую 8787.");
    return DEFAULT_PORT;
  }
  return value;
}

function normalizeCacheSeconds(raw, warnings) {
  if (raw == null || raw === "") return DEFAULT_CACHE_SECONDS;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 5 || value > 60) {
    warnings.push("Кэш сервера должен быть от 5 до 60 секунд. Использую 8 с.");
    return DEFAULT_CACHE_SECONDS;
  }
  return Math.round(value);
}

function normalizeTimeout(raw, warnings) {
  if (raw == null || raw === "") return DEFAULT_TIMEOUT_MS;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 3_000 || value > 30_000) {
    warnings.push("Таймаут источников должен быть от 3 до 30 секунд. Использую 10 с.");
    return DEFAULT_TIMEOUT_MS;
  }
  return Math.round(value);
}

function normalizeLoopbackUrl(raw, source, warnings) {
  if (raw == null || raw === "") return null;
  const value = String(raw).trim();
  if (!value) return null;

  let url;
  try {
    url = new URL(value);
  } catch {
    warnings.push(`${source} не является корректным URL. Значение проигнорировано.`);
    return null;
  }

  if (url.protocol !== "http:") {
    warnings.push(`${source} должен использовать http:// (локальный туннель).`);
    return null;
  }
  if (!LOOPBACK_HOSTS.has(url.hostname.toLowerCase())) {
    warnings.push(`${source} должен указывать на 127.0.0.1 или localhost.`);
    return null;
  }
  if (url.username || url.password) {
    warnings.push(`${source} не должен содержать логин или пароль в URL.`);
    return null;
  }
  if ((url.pathname && url.pathname !== "/") || url.search || url.hash) {
    warnings.push(`${source} должен быть базовым адресом без пути, параметров и якоря.`);
    return null;
  }

  return url.origin;
}

function sanitize(message) {
  return String(message || "неизвестная ошибка").replace(/\s+/g, " ").slice(0, 300);
}
