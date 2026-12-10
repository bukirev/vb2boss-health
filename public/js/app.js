/**
 * Клиентское приложение: опрос локального API, рендер, настройки,
 * уведомления и офлайн-поведение. Секретов не хранит.
 */

import {
  LOCAL_SERVER,
  getSummary,
  refreshSummary,
} from "./api.js";
import {
  clearLocalData,
  loadCache,
  loadHistory,
  loadSettings,
  pushHistory,
  saveCache,
  saveSettings,
  storageSummary,
} from "./store.js";
import {
  renderOverall,
  renderServices,
  renderTimeline,
  showToast,
  updateAgeLabels,
} from "./render.js";
import { initDialogs, openServiceDialog, openSettingsDialog } from "./dialogs.js";
import {
  fmtClock,
  fmtLatency,
  normalizeStatus,
  statusMeta,
  statusRank,
} from "./util.js";

const AGE_TICK_MS = 5_000;
const MIN_POLL_MS = 15_000;
const MAX_POLL_MS = 300_000;

const state = {
  settings: loadSettings(),
  summary: null,
  fetchedAt: 0,
  online: "checking",
  loading: false,
  inFlight: null,
  timer: null,
  lastStatuses: {},
  servicesById: new Map(),
  installPrompt: null,
};

const dom = {};

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}

function init() {
  dom.refreshBtn = document.getElementById("refresh-btn");
  dom.settingsBtn = document.getElementById("settings-btn");
  dom.installBtn = document.getElementById("install-btn");
  dom.retryBtn = document.getElementById("retry-btn");
  dom.banner = document.getElementById("offline-banner");
  dom.updatedText = document.getElementById("updated-text");
  dom.liveDot = document.getElementById("live-dot");
  dom.grid = document.getElementById("service-grid");
  dom.footerMeta = document.getElementById("footer-meta");

  applyAppearance();
  initDialogs();
  bindUi();

  const cache = loadCache();
  if (cache?.summary) {
    state.summary = cache.summary;
    state.fetchedAt = Date.parse(cache.summary.generatedAt) || cache.savedAt || 0;
    state.lastStatuses = cache.statuses || {};
    indexServices();
  }

  renderTimeline(loadHistory());
  renderAll();
  setMeta("Загружаю…", "is-loading");
  if (state.summary) showOfflineBanner(false);
  fetchSummary({ reason: "initial" });

  setInterval(updateAgeLabels, AGE_TICK_MS);
  document.addEventListener("visibilitychange", onVisibilityChange);
  watchColorScheme();
  registerServiceWorker();
}

function bindUi() {
  dom.refreshBtn?.addEventListener("click", manualRefresh);
  dom.retryBtn?.addEventListener("click", () => {
    fetchSummary({ reason: "retry" });
  });
  dom.settingsBtn?.addEventListener("click", openSettings);
  dom.installBtn?.addEventListener("click", promptInstall);

  dom.grid?.addEventListener("click", (event) => {
    const card = event.target.closest?.(".card[data-id]");
    if (!card) return;
    openDetails(card.dataset.id);
  });

  dom.grid?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const card = event.target.closest?.(".card[data-id]");
    if (!card) return;
    event.preventDefault();
    openDetails(card.dataset.id);
  });

  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    if (document.querySelector("dialog[open]")) return;
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest("input, select, textarea, [contenteditable='true']")
    ) {
      return;
    }
    if (event.key === "r" || event.key === "R" || event.key === "к" || event.key === "К") {
      event.preventDefault();
      manualRefresh();
    }
  });

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.installPrompt = event;
    if (dom.installBtn) dom.installBtn.hidden = false;
  });

  window.addEventListener("appinstalled", () => {
    state.installPrompt = null;
    if (dom.installBtn) dom.installBtn.hidden = true;
    showToast("Приложение установлено.", { kind: "success" });
  });
}

async function fetchSummary({ force = false, reason = "auto" } = {}) {
  if (state.inFlight) return state.inFlight;

  state.inFlight = (async () => {
    setLoading(true);
    try {
      const summary = force ? await refreshSummary() : await getSummary();
      if (!isSummary(summary)) {
        throw new Error("Источник вернул неожиданный ответ.");
      }
      applySummary(summary, reason);
      return summary;
    } catch (error) {
      handleFetchError(error, reason);
      return null;
    } finally {
      state.inFlight = null;
      setLoading(false);
      armTimer();
    }
  })();

  return state.inFlight;
}

function applySummary(summary, reason) {
  const previous = state.lastStatuses;
  const statuses = {};
  for (const service of summary.services) {
    statuses[service.id] = normalizeStatus(service.status);
  }

  state.summary = summary;
  state.fetchedAt = Date.parse(summary.generatedAt);
  state.online = true;
  state.lastStatuses = statuses;
  indexServices();

  saveCache(summary, statuses);
  const stale = snapshotIsStale();
  const history = stale ? loadHistory() : pushHistory(summary.overall.status, state.fetchedAt);

  renderAll();
  renderTimeline(history);
  showOfflineBanner(false);
  updateFooter(summary);
  updateTitle(stale ? "unknown" : summary.overall.status);
  renderMeta();
  if (!stale) handleTransitions(previous, statuses, reason);
}

function handleTransitions(previous, statuses, reason) {
  if (!previous || !Object.keys(previous).length) return;

  const worsened = [];
  for (const [id, status] of Object.entries(statuses)) {
    const before = previous[id];
    if (!before || before === status) continue;
    if (statusRank(status) <= statusRank(before)) continue;
    const service = state.servicesById.get(id);
    worsened.push({
      id,
      name: service?.name || id,
      before,
      status,
    });
  }
  if (!worsened.length) return;

  if (document.hidden) {
    if (
      reason !== "initial" &&
      state.settings.notifications &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      for (const item of worsened) raiseNotification(item);
    }
    return;
  }

  if (reason === "initial") return;
  const first = worsened[0];
  const extra =
    worsened.length > 1 ? ` и ещё ${worsened.length - 1}` : "";
  showToast(
    `${first.name}: ${statusMeta(first.status).label.toLowerCase()}${extra}.`,
    {
      kind: statusRank(first.status) >= 3 ? "error" : "warning",
      duration: 6_000,
    },
  );
}

function raiseNotification(item) {
  try {
    const notification = new Notification(
      `${item.name}: ${statusMeta(item.status).label}`,
      {
        body: `Было «${statusMeta(item.before).label.toLowerCase()}», стало «${statusMeta(item.status).label.toLowerCase()}».`,
        tag: `vb2health-${item.id}`,
        icon: "/icons/icon-192.png",
        badge: "/icons/icon-192.png",
        lang: "ru",
      },
    );
    notification.addEventListener("click", () => {
      window.focus();
      notification.close();
    });
  } catch {
    /* Браузер может запретить уведомление без видимой ошибки. */
  }
}

function handleFetchError(error, reason) {
  const firstFailure = state.online !== false;
  state.online = false;
  renderOverall(state.summary, { online: false, fetchedAt: state.fetchedAt });
  if (!state.summary) renderServices(null, { empty: true });
  showOfflineBanner(true);
  renderMeta();
  updateTitle("offline");

  if (firstFailure && reason !== "initial") {
    showToast(
      error?.code === "timeout"
        ? "Запрос не ответил вовремя. Показаны последние данные."
        : "Не удалось загрузить данные. Показаны последние данные, если они есть.",
      { kind: "warning", duration: 7_000 },
    );
  }
}

function setLoading(loading) {
  state.loading = loading;
  if (dom.refreshBtn) {
    dom.refreshBtn.setAttribute("aria-busy", loading ? "true" : "false");
  }
  renderMeta();
}

function snapshotIsStale() {
  return !LOCAL_SERVER && state.summary && Date.now() - state.fetchedAt > 10 * 60_000;
}

function renderAll() {
  renderOverall(state.summary, {
    online: state.online,
    stale: snapshotIsStale(),
    fetchedAt: state.fetchedAt,
  });
  renderServices(state.summary, {
    fetchedAt: state.fetchedAt,
    empty: !state.summary,
  });
}

function renderMeta() {
  if (!dom.updatedText || !dom.liveDot) return;

  if (state.loading) {
    dom.updatedText.textContent = state.summary ? "Проверяю…" : "Подключаюсь…";
    setLiveDot("is-loading");
    return;
  }

  if (state.online === false) {
    dom.updatedText.textContent = "Нет связи с сервером";
    setLiveDot("is-err");
    return;
  }

  if (!state.summary) {
    dom.updatedText.textContent = "Ожидаю данные";
    setLiveDot("");
    return;
  }

  if (snapshotIsStale()) {
    setMeta(`Сводка устарела · ${fmtClock(state.fetchedAt)}`, "is-warn");
    return;
  }

  dom.updatedText.textContent = `Обновлено ${fmtClock(state.fetchedAt)}`;
  const overall = normalizeStatus(state.summary.overall?.status);
  setLiveDot(
    overall === "critical" || overall === "offline"
      ? "is-err"
      : overall === "warning" || overall === "unknown"
        ? "is-warn"
        : "is-ok",
  );
}

function setLiveDot(className) {
  if (!dom.liveDot) return;
  for (const name of ["is-ok", "is-warn", "is-err", "is-loading"]) {
    dom.liveDot.classList.remove(name);
  }
  if (className) dom.liveDot.classList.add(className);
}

function setMeta(text, dotClass) {
  if (dom.updatedText) dom.updatedText.textContent = text;
  setLiveDot(dotClass || "");
}

function showOfflineBanner(visible) {
  if (!dom.banner) return;
  dom.banner.hidden = !visible;
  if (!visible) return;
  const text = document.getElementById("offline-text");
  if (!text) return;
  text.textContent = state.fetchedAt
    ? `Данные недоступны. Показаны данные от ${fmtClock(state.fetchedAt)}.`
    : "Данные недоступны. Проверьте подключение к интернету.";
}

function updateFooter(summary) {
  if (!dom.footerMeta) return;
  const parts = [LOCAL_SERVER ? "Локальный сервер" : "GitHub Actions"];
  if (summary?.generatedAt) {
    parts.push(`обновлено ${fmtClock(new Date(summary.generatedAt).getTime())}`);
  }
  dom.footerMeta.textContent = parts.join(" · ");
}

function updateTitle(status) {
  const titles = {
    ok: "VB2BOSS Health",
    warning: "VB2BOSS Health — отклонения",
    critical: "VB2BOSS Health — критично",
    unknown: "VB2BOSS Health — нет данных",
    offline: "VB2BOSS Health — нет связи",
  };
  document.title = titles[normalizeStatus(status)] || "VB2BOSS Health";
}

function indexServices() {
  state.servicesById = new Map(
    (state.summary?.services || []).map((service) => [service.id, service]),
  );
}

function openDetails(serviceId) {
  const service = state.servicesById.get(serviceId);
  if (!service) return;
  openServiceDialog(service, { fetchedAt: state.fetchedAt });
}

async function manualRefresh() {
  if (state.loading) return;
  const summary = await fetchSummary({ force: true, reason: "manual" });
  if (summary) {
    showToast("Сводка обновлена.", { kind: "success", duration: 2_500 });
  }
}

async function promptInstall() {
  const prompt = state.installPrompt;
  if (!prompt || !dom.installBtn) return;
  state.installPrompt = null;
  dom.installBtn.hidden = true;
  try {
    prompt.prompt();
    await prompt.userChoice;
  } catch {
    /* Пользователь мог отменить установку — это нормально. */
  }
}

function openSettings() {
  openSettingsDialog({
    settings: state.settings,
    onSettingsChange: applySettings,
    onNotificationsChange: changeNotifications,
    onClearData: clearData,
    getStorageInfo: storageSummary,
  });
}

function applySettings(partial) {
  saveSettings({ ...state.settings, ...partial });
  state.settings = loadSettings();
  applyAppearance();
  if ("density" in partial) updateAgeLabels();
  if ("pollSec" in partial) armTimer();
}

function applyAppearance() {
  const root = document.documentElement;
  root.dataset.theme = state.settings.theme;
  root.dataset.density = state.settings.density;
  updateThemeColor();
}

function updateThemeColor() {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  const dark =
    state.settings.theme === "dark" ||
    (state.settings.theme === "auto" &&
      window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  meta.setAttribute("content", dark ? "#0b1220" : "#eef3fa");
}

function watchColorScheme() {
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  media?.addEventListener?.("change", () => {
    if (state.settings.theme === "auto") updateThemeColor();
  });
}

async function changeNotifications(enabled) {
  if (!enabled) {
    applySettings({ notifications: false });
    return false;
  }

  if (!("Notification" in window)) {
    showToast("Этот браузер не поддерживает уведомления.", { kind: "warning" });
    applySettings({ notifications: false });
    return false;
  }

  let permission = Notification.permission;
  if (permission === "default") {
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = "denied";
    }
  }

  if (permission !== "granted") {
    showToast("Разрешение на уведомления не выдано.", { kind: "warning" });
    applySettings({ notifications: false });
    return false;
  }

  applySettings({ notifications: true });
  showToast(
    "Уведомления включены. Сообщу, если состояние контура ухудшится, пока вкладка скрыта.",
    { kind: "success" },
  );
  return true;
}

function clearData() {
  clearLocalData();
  renderTimeline([]);
}

function armTimer(delay = null) {
  clearTimeout(state.timer);
  state.timer = null;
  if (document.hidden) return;

  const configured = Number(state.settings.pollSec) * 1000;
  const milliseconds = Math.min(
    MAX_POLL_MS,
    Math.max(MIN_POLL_MS, Number(delay ?? configured) || configured),
  );
  state.timer = setTimeout(() => {
    state.timer = null;
    if (document.hidden) return;
    fetchSummary({ reason: "poll" });
  }, milliseconds);
}

function onVisibilityChange() {
  if (document.hidden) {
    clearTimeout(state.timer);
    state.timer = null;
    return;
  }
  fetchSummary({ reason: "visible" });
  checkForServiceWorkerUpdate();
}

function checkForServiceWorkerUpdate() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.ready.then((reg) => {
    if (reg && typeof reg.update === "function") {
      reg.update().catch(() => {
        /* ignore update check errors */;
      });
    }
  });
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;

  const register = async () => {
    try {
      const reg = await navigator.serviceWorker.register(new URL("../sw.js", import.meta.url));

      // Detect waiting SW (update available)
      if (reg.waiting) {
        showUpdateNotification(reg.waiting);
      }
      reg.addEventListener("updatefound", () => {
        const newWorker = reg.installing;
        if (!newWorker) return;
        newWorker.addEventListener("statechange", () => {
          if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
            showUpdateNotification(newWorker);
          }
        });
      });

      // Detect controller change (new SW took over)
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (window.__swReloaded) return;
        window.__swReloaded = true;
        window.location.reload();
      });
    } catch (error) {
      console.warn(
        `[sw] регистрация не удалась: ${String(error?.message || error).slice(0, 160)}`,
      );
    }
  };

  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

function showUpdateNotification(worker) {
  const toast = showToast(
    "Доступна новая версия приложения. Нажмите для обновления.",
    {
      kind: "info",
      duration: 0,
      action: {
        label: "Обновить",
        onClick: () => {
          worker.postMessage("skip-waiting");
        },
      },
    },
  );
  // Keep reference to dismiss on reload
  window.__swUpdateToast = toast;
}

function isSummary(value) {
  return Boolean(
    value &&
      typeof value === "object" &&
      Array.isArray(value.services) &&
      Number.isFinite(Date.parse(value.generatedAt)) &&
      value.overall &&
      typeof value.overall === "object",
  );
}
