/**
 * Локальное состояние клиента: настройки, последняя сводка и история.
 * Токены и секреты здесь не хранятся.
 */

const SETTINGS_KEY = "vb2health.settings.v1";
const CACHE_KEY = "vb2health.cache.v1";
const HISTORY_KEY = new URL("../", import.meta.url).pathname === "/"
  ? "vb2health.history.v1"
  : "vb2health.history.v2";
const HISTORY_LIMIT = 48;
const HISTORY_MERGE_MS = 15_000;

const THEMES = ["auto", "dark", "light"];
const DENSITIES = ["comfortable", "compact", "minimal"];
const STATUSES = new Set(["ok", "warning", "critical", "unknown", "offline"]);

export const DEFAULT_SETTINGS = Object.freeze({
  theme: "auto",
  density: "comfortable",
  pollSec: 30,
  notifications: false,
});

export function loadSettings() {
  const raw = read(SETTINGS_KEY);
  return normalizeSettings(raw);
}

export function saveSettings(settings) {
  return write(SETTINGS_KEY, normalizeSettings(settings));
}

export function loadCache() {
  const raw = read(CACHE_KEY);
  if (!raw || typeof raw !== "object") return null;
  if (!raw.summary || typeof raw.summary !== "object") return null;
  if (!Array.isArray(raw.summary.services)) return null;
  return {
    savedAt: Number(raw.savedAt) || null,
    summary: raw.summary,
    statuses: raw.statuses && typeof raw.statuses === "object" ? raw.statuses : {},
  };
}

export function saveCache(summary, statuses) {
  if (!summary || !Array.isArray(summary.services)) return false;
  return write(CACHE_KEY, {
    savedAt: Date.now(),
    summary,
    statuses: statuses || {},
  });
}

export function loadHistory() {
  const raw = read(HISTORY_KEY);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (entry) =>
        entry &&
        Number.isFinite(Number(entry.t)) &&
        STATUSES.has(String(entry.status)),
    )
    .map((entry) => ({ t: Number(entry.t), status: String(entry.status) }))
    .slice(-HISTORY_LIMIT);
}

export function pushHistory(status, sampledAt) {
  if (!STATUSES.has(String(status))) return loadHistory();
  const history = loadHistory();
  const next = [...history];
  const last = next[next.length - 1];
  if (last && sampledAt <= last.t) return history;
  if (last && sampledAt - last.t < HISTORY_MERGE_MS) next.pop();
  next.push({ t: sampledAt, status: String(status) });
  const capped = next.slice(-HISTORY_LIMIT);
  write(HISTORY_KEY, capped);
  return capped;
}

export function clearLocalData() {
  remove(CACHE_KEY);
  remove(HISTORY_KEY);
}

export function storageSummary() {
  const cache = loadCache();
  const history = loadHistory();
  return {
    historyCount: history.length,
    cacheSavedAt: cache?.savedAt || null,
  };
}

function normalizeSettings(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const poll = Number(source.pollSec);
  return {
    theme: THEMES.includes(source.theme) ? source.theme : DEFAULT_SETTINGS.theme,
    density: DENSITIES.includes(source.density)
      ? source.density
      : DEFAULT_SETTINGS.density,
    pollSec:
      Number.isFinite(poll) && poll >= 15 && poll <= 300
        ? Math.round(poll)
        : DEFAULT_SETTINGS.pollSec,
    notifications: source.notifications === true,
  };
}

function read(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function remove(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* Хранилище недоступно — очищать нечего. */
  }
}
