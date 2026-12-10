/**
 * Диалоги подробностей и настроек. Содержимое строится DOM-узлами,
 * поэтому CSP с запретом inline-стилей и скриптов соблюдается.
 */

import {
  el,
  fmtAge,
  fmtClock,
  fmtEventTime,
  fmtLatency,
  icon,
  normalizeStatus,
  statusMeta,
} from "./util.js";
import { computeAgeText, renderMetric, showToast } from "./render.js";

const DETAIL_ID = "detail-dialog";
const SETTINGS_ID = "settings-dialog";

const RADAR_AUTH_LABELS = Object.freeze({
  token: "Токен принят",
  rejected: "Токен отклонён",
  missing: "Публичная страница",
  unavailable: "API недоступен",
});

export function initDialogs() {
  for (const id of [DETAIL_ID, SETTINGS_ID]) {
    const dialog = document.getElementById(id);
    if (!dialog) continue;
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) closeSheet(dialog);
      if (event.target.closest?.("[data-close]")) closeSheet(dialog);
    });
    dialog.addEventListener("close", syncOpenClass);
    dialog.addEventListener("cancel", () => {
      setTimeout(syncOpenClass, 0);
    });
  }
}

export function openServiceDialog(service, context = {}) {
  const dialog = document.getElementById(DETAIL_ID);
  if (!dialog || !service) return;

  const status = normalizeStatus(service.status);
  dialog.replaceChildren(
    detailHead(service, status),
    detailBody(service, status, context),
    detailFoot(service),
  );
  showSheet(dialog);
}

export function openSettingsDialog(context = {}) {
  const dialog = document.getElementById(SETTINGS_ID);
  if (!dialog) return;

  const settings = context.settings || {};

  const notifyToggle = el("input", {
    class: "switch-input",
    type: "checkbox",
    checked: Boolean(settings.notifications),
    attrs: { role: "switch" },
  });
  notifyToggle.addEventListener("change", async () => {
    const accepted = await context.onNotificationsChange?.(notifyToggle.checked);
    notifyToggle.checked = Boolean(accepted);
  });

  const pollSelect = el("select", { id: "poll-interval" });
  for (const seconds of [15, 30, 60, 120, 300]) {
    pollSelect.append(
      el("option", {
        value: String(seconds),
        text: `${seconds} ${seconds === 15 ? "секунд" : "секунд"}`,
        selected: Number(settings.pollSec) === seconds,
      }),
    );
  }
  pollSelect.addEventListener("change", () => {
    context.onSettingsChange?.({ pollSec: Number(pollSelect.value) });
  });

  const storageInfo = el("p", { class: "tiny" });
  const paintStorage = (info = context.getStorageInfo?.()) => {
    const count = Number(info?.historyCount) || 0;
    const savedAt = info?.cacheSavedAt
      ? `последняя копия — ${fmtClock(info.cacheSavedAt)}`
      : "сохранённой копии нет";
    storageInfo.textContent = `Локально: ${count} наблюдений · ${savedAt}.`;
  };
  paintStorage();

  const clearDataButton = el("button", {
    class: "btn btn--ghost",
    type: "button",
    text: "Очистить локальные данные",
  });
  clearDataButton.addEventListener("click", () => {
    context.onClearData?.();
    paintStorage(context.getStorageInfo?.());
    showToast("Сохранённая сводка и история очищены.", { kind: "success" });
  });

  const checkUpdateButton = document.getElementById("check-sw-update");
  checkUpdateButton?.addEventListener("click", () => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.ready.then((reg) => {
        if (reg && typeof reg.update === "function") {
          reg.update().catch(() => {
            showToast("Не удалось проверить обновления.", { kind: "error" });
          });
        }
      });
    }
  });

  const head = el(
    "div",
    { class: "sheet-head" },
    el("span", { class: "sheet-icon" }, icon("settings")),
    el(
      "div",
      { class: "sheet-title" },
      el("p", { class: "eyebrow", text: "Локальные настройки" }),
      el("h2", { id: "settings-title", text: "Настройки" }),
      el("p", {
        class: "sheet-sub",
        text: "Хранятся только в этом браузере и не передаются наружу",
      }),
    ),
    closeButton(),
  );

  const body = el(
    "div",
    { class: "sheet-body settings-form" },
    section(
      "Внешний вид",
      segmented("theme", [
        { value: "auto", label: "Авто" },
        { value: "dark", label: "Тёмная" },
        { value: "light", label: "Светлая" },
      ], settings.theme || "auto", (value) => {
        context.onSettingsChange?.({ theme: value });
      }),
      segmented("density", [
        { value: "comfortable", label: "Комфортно" },
        { value: "compact", label: "Компактно" },
        { value: "minimal", label: "В одну строку" },
      ], settings.density || "comfortable", (value) => {
        context.onSettingsChange?.({ density: value });
      }),
    ),
    section(
      "Обновление",
      el(
        "label",
        { class: "field", attrs: { for: "poll-interval" } },
        el("span", { text: "Интервал проверки" }),
        pollSelect,
      ),
      el("p", {
        class: "hint",
        text:  'Данные обновляются через GitHub Actions каждые 2 минуты. В фоновой вкладке опрос приостанавливается.',
      }),
      el(
        "button",
        {
          class: "btn btn--ghost",
          type: "button",
          text: "Проверить обновления приложения",
          attrs: { id: "check-sw-update" },
        },
      ),
    ),
    section(
      "Уведомления",
      el(
        "label",
        { class: "switch-row" },
        el(
          "span",
          { class: "switch-copy" },
          el("strong", { text: "Уведомлять об ухудшении" }),
          el("small", {
            text: "Только когда вкладка скрыта и состояние контура стало хуже.",
          }),
        ),
        notifyToggle,
        el("span", { class: "switch", attrs: { "aria-hidden": "true" } }),
      ),
    ),
    section(
      "Данные",
      el("p", {
        class: "hint",
        text: "В браузере хранятся последняя сводка, история состояний и настройки.",
      }),
      el("div", { class: "row" }, clearDataButton),
      storageInfo,
    ),
  );

  const foot = el(
    "div",
    { class: "sheet-foot" },
    el("span", { class: "tiny", text: "VB2BOSS Health · локальный монитор" }),
    el("button", {
      class: "text-btn",
      type: "button",
      text: "Готово",
      dataset: { close: "1" },
    }),
  );

  dialog.replaceChildren(head, body, foot);
  showSheet(dialog);
}

function detailHead(service, status) {
  return el(
    "div",
    { class: `sheet-head st-${status}` },
    el(
      "span",
      { class: "sheet-icon" },
      icon(["pulse", "radar", "drop", "map", "broadcast"].includes(service.icon)
        ? service.icon
        : "pulse"),
    ),
    el(
      "div",
      { class: "sheet-title" },
      el("p", {
        class: "eyebrow",
        text: service.source || "Источник состояния",
      }),
      el("h2", { id: "detail-title", text: service.name || service.id || "Контур" }),
      el("p", { class: "sheet-sub", text: service.subtitle || "" }),
    ),
    el(
      "span",
      { class: `pill st-${status}` },
      el("span", { class: "pill-dot" }),
      el("span", { text: statusMeta(status).label }),
    ),
    closeButton(),
  );
}

function detailBody(service, status, context) {
  const meta = statusMeta(status);
  const note =
    service.error?.message ||
    service.note ||
    (service.stale
      ? "Снимок устарел: данные могут не отражать текущее состояние."
      : "Источник ответил, проверки доступны.");

  const summary = service.summary || {};
  const cells = [];
  cells.push(metaCell("Источник", service.source || "—"));
  if (service.httpStatus != null || service.latencyMs != null) {
    cells.push(
      metaCell(
        "Ответ",
        [
          service.httpStatus != null ? `HTTP ${service.httpStatus}` : null,
          service.latencyMs != null ? fmtLatency(service.latencyMs) : null,
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    );
  }
  cells.push(
    metaCell(
      "Снимок",
      [
        computeAgeText(service, context.fetchedAt),
        service.maxAgeSec ? `порог ${fmtAge(service.maxAgeSec)}` : null,
      ]
        .filter(Boolean)
        .join(" · "),
    ),
  );
  cells.push(metaCell("Проверено", fmtClock(service.checkedAt)));
  cells.push(
    metaCell(
      "Проверки",
      `${Number(summary.ok) || 0} из ${Number(summary.total) || 0} в норме`,
    ),
  );
  if (service.extra?.radarAuth) {
    cells.push(
      metaCell(
        "Radar API",
        RADAR_AUTH_LABELS[service.extra.radarAuth] || "—",
      ),
    );
  }
  if (service.extra?.stream) {
    cells.push(
      metaCell(
        "Поток",
        [
          service.extra.stream.label,
          service.extra.stream.manifestAgeSec != null
            ? `манифест ${fmtAge(service.extra.stream.manifestAgeSec)}`
            : null,
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    );
  }
  if (service.extra?.journal?.totalEvents != null) {
    cells.push(
      metaCell("Журнал", `${service.extra.journal.totalEvents} событий`),
    );
  }

  const nodes = [
    el(
      "div",
      { class: `detail-status st-${status}` },
      el("span", { class: "status-orb" }, el("span")),
      el(
        "div",
        {},
        el("strong", { text: meta.label }),
        el("p", { text: note }),
      ),
    ),
    el("div", { class: "detail-meta" }, cells.map((cell) => cell)),
  ];

  if (Array.isArray(service.metrics) && service.metrics.length) {
    nodes.push(
      el(
        "section",
        { class: "detail-section" },
        el("h3", { text: "Метрики" }),
        el(
          "div",
          { class: "metric-row" },
          service.metrics.slice(0, 6).map((metric) => renderMetric(metric)),
        ),
      ),
    );
  }

  const checks = Array.isArray(service.checks) ? service.checks : [];
  if (checks.length) {
    nodes.push(
      el(
        "section",
        { class: "detail-section" },
        el(
          "h3",
          {},
          "Проверки",
          el("span", { class: "group-count", text: String(checks.length) }),
        ),
        el("div", { class: "check-groups" }, checkGroups(checks)),
      ),
    );
  }

  const events = Array.isArray(service.events) ? service.events : [];
  if (events.length) {
    nodes.push(
      el(
        "section",
        { class: "detail-section" },
        el("h3", { text: "Журнал наблюдений" }),
        el(
          "ul",
          { class: "event-list" },
          events.slice(0, 14).map((event) => eventItem(event)),
        ),
      ),
    );
  }

  const links = (Array.isArray(service.links) ? service.links : []).filter(
    (link) => isHttpUrl(link?.url),
  );
  if (links.length) {
    nodes.push(
      el(
        "section",
        { class: "detail-section" },
        el("h3", { text: "Ссылки" }),
        el(
          "div",
          { class: "link-list" },
          links.map((link) =>
            el(
              "a",
              {
                class: "link-btn",
                href: link.url,
                attrs: {
                  target: "_blank",
                  rel: "noopener noreferrer",
                },
              },
              el("span", { text: link.label || link.url }),
              icon("external"),
            ),
          ),
        ),
      ),
    );
  }

  return el("div", { class: "sheet-body" }, nodes);
}

function detailFoot(service) {
  return el(
    "div",
    { class: "sheet-foot" },
    el("span", {
      class: "tiny",
      text: `${service.id || "контур"} · только чтение`,
    }),
    el("button", {
      class: "text-btn",
      type: "button",
      text: "Закрыть",
      dataset: { close: "1" },
    }),
  );
}

function checkGroups(checks) {
  const groups = new Map();
  for (const check of checks) {
    const name = check.group || "Прочее";
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(check);
  }

  const nodes = [];
  for (const [name, items] of groups) {
    const ok = items.filter((check) => check.status === "ok").length;
    const details = el(
      "details",
      { class: "check-group", open: true },
      el(
        "summary",
        {},
        el("span", { class: "group-name", text: name }),
        el("span", {
          class: "group-count",
          text: `${ok}/${items.length}`,
          title: `${ok} из ${items.length} в норме`,
        }),
      ),
      el(
        "ul",
        { class: "check-list" },
        items.map((check) =>
          el(
            "li",
            {
              class: `check-item st-${normalizeStatus(check.status)}`,
              title: `${check.label || check.key} · ${statusMeta(check.status).label}`,
            },
            el("span", { class: "check-dot" }),
            el("span", { class: "check-label", text: check.label || check.key }),
            el("span", { class: "check-value", text: check.display || "—" }),
          ),
        ),
      ),
    );
    nodes.push(details);
  }
  return nodes;
}

function eventItem(event) {
  const to = normalizeStatus(event.to);
  const from = event.from ? normalizeStatus(event.from) : null;
  const transition = from
    ? `${statusMeta(from).short} → ${statusMeta(to).short}`
    : statusMeta(to).label;
  const text = [transition, event.note].filter(Boolean).join(" · ");

  return el(
    "li",
    { class: "event-item" },
    el("span", { class: "event-time", text: fmtEventTime(event.at) }),
    el("span", { class: `event-dot st-${to}` }),
    el(
      "span",
      { class: "event-text" },
      el("strong", { text: event.label || event.check || "Событие" }),
      ` — ${text}`,
    ),
  );
}

function metaCell(label, value) {
  return el(
    "div",
    {},
    el("span", { text: label }),
    el("strong", { text: value || "—", title: value || null }),
  );
}

function section(title, ...children) {
  return el(
    "section",
    { class: "settings-section" },
    el("h3", { text: title }),
    children,
  );
}

function segmented(name, options, current, onChange) {
  const wrap = el("div", {
    class: "segmented",
    attrs: { role: "radiogroup", "aria-label": name },
  });
  for (const option of options) {
    const input = el("input", {
      type: "radio",
      name,
      value: option.value,
      checked: option.value === current,
    });
    input.addEventListener("change", () => {
      if (input.checked) onChange(option.value);
    });
    wrap.append(
      el("label", {}, input, el("span", { text: option.label })),
    );
  }
  return wrap;
}

function closeButton() {
  return el(
    "button",
    {
      class: "icon-btn sheet-close",
      type: "button",
      dataset: { close: "1" },
      attrs: { "aria-label": "Закрыть окно" },
    },
    icon("close"),
  );
}

function showSheet(dialog) {
  if (!dialog.open) {
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }
  document.documentElement.classList.add("dialog-open");
  mountToasts(dialog);
  const body = dialog.querySelector(".sheet-body");
  if (body) body.scrollTop = 0;
}

/**
 * Модальный <dialog> попадает в top layer и перекрывает любые элементы body,
 * включая уведомления. Переносим общий live-region внутрь открытого диалога:
 * position: fixed оставляет его в правом нижнем углу экрана, но теперь он
 * рисуется поверх диалога. При закрытии возвращаем контейнер в body.
 */
function mountToasts(dialog) {
  const host = document.getElementById("toasts");
  if (host && dialog && host.parentElement !== dialog) dialog.append(host);
}

function unmountToasts() {
  const host = document.getElementById("toasts");
  if (!host || host.parentElement === document.body) return;
  for (const id of [DETAIL_ID, SETTINGS_ID]) {
    const dialog = document.getElementById(id);
    if (dialog?.open) {
      mountToasts(dialog);
      return;
    }
  }
  document.body.append(host);
}

function closeSheet(dialog) {
  if (!dialog) return;
  if (dialog.open && typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
  syncOpenClass();
}

function syncOpenClass() {
  const anyOpen = [DETAIL_ID, SETTINGS_ID].some((id) => {
    const dialog = document.getElementById(id);
    return dialog?.open;
  });
  document.documentElement.classList.toggle("dialog-open", anyOpen);
  unmountToasts();
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
