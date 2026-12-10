import {
  STATUS_ORDER,
  ageLabel,
  clearNode,
  countLabel,
  el,
  fmtClock,
  fmtLatency,
  icon,
  normalizeStatus,
  plural,
  statusMeta,
} from "./util.js";

const CARD_ICONS = new Set(["pulse", "radar", "drop", "map", "broadcast"]);
const CHECK_STATUSES = ["ok", "warning", "critical", "unknown", "offline"];

export function renderOverall(summary, { online = true, fetchedAt = 0, stale = false } = {}) {
  const block = document.getElementById("overall");
  if (!block) return;

  const overall = summary?.overall || null;
  let status = overall ? normalizeStatus(overall.status) : "unknown";
  let title = overall ? overall.label || statusMeta(status).label : "Проверяю источники";
  let hint = overall ? overall.hint || "" : "Первый сбор может занять несколько секунд.";
  const counts = overall?.counts || null;

  if (online === false) {
    status = "offline";
    title = "Нет связи с сервером";
    hint = summary
      ? `Показаны последние данные от ${fmtClock(fetchedAt)}.`
      : "Не удалось получить сводку. Нажмите «Повторить».";
  } else if (stale) {
    status = "unknown";
    title = "Сводка устарела";
    hint = `На карточках показаны данные от ${fmtClock(fetchedAt)}.`;
  } else if (online === "checking") {
    if (summary) {
      hint = `Проверяю актуальность · данные от ${fmtClock(fetchedAt)}`;
    } else {
      title = "Проверяю источники";
      hint = "Первый сбор может занять несколько секунд.";
    }
  }

  for (const key of STATUS_ORDER) block.classList.remove(`st-${key}`);
  block.classList.add(`st-${status}`);
  block.dataset.status = status;

  const titleNode = document.getElementById("overall-title");
  const hintNode = document.getElementById("overall-hint");
  if (titleNode) titleNode.textContent = title;
  if (hintNode) hintNode.textContent = hint;

  const countsNode = document.getElementById("overall-counts");
  if (countsNode) {
    countsNode.classList.toggle("is-stale", stale || online === false);
    clearNode(countsNode).append(
      ...(counts
        ? countChips(counts, summary ? null : "Нет данных")
        : [el("span", { class: "chip chip--empty", text: "Нет данных" })]),
    );
  }
}

export function countChips(counts, emptyLabel = "Нет данных") {
  const chips = [];
  for (const status of STATUS_ORDER) {
    const count = Number(counts?.[status]) || 0;
    if (count <= 0) continue;
    chips.push(
      el(
        "span",
        {
          class: `chip st-${status}`,
          title: `${count} ${countLabel(status, count)}`,
        },
        el("span", { class: "chip-dot" }),
        el("strong", { text: String(count) }),
        el("span", { text: countLabel(status, count) }),
      ),
    );
  }
  if (!chips.length) {
    chips.push(el("span", { class: "chip chip--empty", text: emptyLabel }));
  }
  return chips;
}

export function renderServices(summary, { fetchedAt = 0, empty = false } = {}) {
  const grid = document.getElementById("service-grid");
  if (!grid) return;

  if (!summary) {
    if (empty) {
      clearNode(grid).append(emptyCard());
    }
    return;
  }

  const services = Array.isArray(summary.services) ? summary.services : [];
  if (!services.length) {
    clearNode(grid).append(emptyCard("Нет ни одного источника"));
    return;
  }

  for (const node of [...grid.children]) {
    if (!node.dataset?.id) node.remove();
  }

  const existing = new Map();
  for (const node of [...grid.children]) {
    if (node.dataset?.id) existing.set(node.dataset.id, node);
  }

  const used = new Set();
  for (const service of services) {
    used.add(service.id);
    const card = existing.get(service.id) || createCard();
    updateCard(card, service, fetchedAt);
    grid.append(card);
  }

  for (const [id, node] of existing) {
    if (!used.has(id)) node.remove();
  }
}

function createCard() {
  const card = el(
    "article",
    {
      class: "card st-unknown",
      attrs: {
        tabindex: "0",
        role: "button",
        "aria-haspopup": "dialog",
      },
    },
    el(
      "div",
      { class: "card-head" },
      el("span", { class: "card-icon" }),
      el(
        "div",
        { class: "card-title" },
        el("h3"),
        el("p"),
      ),
      el(
        "span",
        { class: "pill" },
        el("span", { class: "pill-dot" }),
        el("span", { class: "pill-text" }),
      ),
    ),
    el("div", { class: "metrics" }),
    el("div", { class: "checkbar", attrs: { role: "img" } }),
    el(
      "div",
      { class: "card-foot" },
      el("span", { class: "card-age" }),
      el("span", { class: "card-latency" }),
      el("span", { class: "card-chevron" }, icon("chevron")),
    ),
  );
  return card;
}

function updateCard(card, service, fetchedAt) {
  const status = normalizeStatus(service.status);

  for (const key of STATUS_ORDER) card.classList.remove(`st-${key}`);
  card.classList.add(`st-${status}`);
  card.dataset.id = service.id;
  card.dataset.offline = service.error ? "1" : "0";
  card.dataset.sampledMs = service.sampledAt
    ? String(Date.parse(service.sampledAt) || "")
    : "";
  card.dataset.age = service.ageSec == null ? "" : String(service.ageSec);
  card.dataset.received = String(fetchedAt || Date.now());
  card.setAttribute(
    "aria-label",
    `${service.name || service.id} — ${statusMeta(status).label}. Открыть подробности`,
  );

  const iconNode = card.querySelector(".card-icon");
  if (iconNode) {
    clearNode(iconNode).append(
      icon(CARD_ICONS.has(service.icon) ? service.icon : "pulse"),
    );
  }

  const name = card.querySelector(".card-title h3");
  const subtitle = card.querySelector(".card-title p");
  if (name) {
    name.textContent = service.name || service.id;
    name.title = service.name || service.id;
  }
  if (subtitle) {
    subtitle.textContent = service.subtitle || "";
    subtitle.title = service.subtitle || "";
  }

  const pill = card.querySelector(".pill");
  if (pill) {
    for (const key of STATUS_ORDER) pill.classList.remove(`st-${key}`);
    pill.classList.add(`st-${status}`);
    const pillText = pill.querySelector(".pill-text");
    if (pillText) pillText.textContent = statusMeta(status).label;
  }

  const metricsNode = card.querySelector(".metrics");
  if (metricsNode) {
    clearNode(metricsNode);
    const metrics = Array.isArray(service.metrics)
      ? service.metrics.slice(0, 3)
      : [];
    if (metrics.length) {
      for (const metric of metrics) metricsNode.append(renderMetric(metric));
    } else {
      const message =
        service.error?.message ||
        (service.stale ? "Снимок устарел" : "Источник не отдал метрики");
      metricsNode.append(
        renderMetric({
          label: "Источник",
          value: statusMeta(status).label,
          tone: status,
          sub: message,
        }),
      );
    }
  }

  renderCheckBar(card, service);
  renderCardFoot(card, service);
  updateCardAge(card);
}

function renderCheckBar(card, service) {
  const bar = card.querySelector(".checkbar");
  if (!bar) return;
  clearNode(bar);

  const summary = service.summary || {};
  const total = Number(summary.total) || (service.checks?.length ?? 0);

  if (!total) {
    const message = service.error
      ? "Проверки недоступны"
      : "Источник не вернул проверок";
    bar.title = message;
    bar.setAttribute("aria-label", message);
    bar.append(el("span", { class: "seg st-unknown", style: { flexGrow: "1" } }));
    return;
  }

  const parts = [];
  for (const status of CHECK_STATUSES) {
    const count = Number(summary[status]) || 0;
    if (count <= 0) continue;
    parts.push(`${count} ${countLabel(status, count)}`);
    const segment = el("span", {
      class: `seg st-${status}`,
      title: `${count} ${countLabel(status, count)}`,
      style: { flexGrow: String(count) },
    });
    bar.append(segment);
  }

  const label = `Проверки: ${parts.join(", ")}`;
  bar.title = label;
  bar.setAttribute("aria-label", label);
}

function renderCardFoot(card, service) {
  const latency = card.querySelector(".card-latency");
  if (!latency) return;

  const http = service.httpStatus != null ? `HTTP ${service.httpStatus}` : null;
  const value =
    service.latencyMs != null ? fmtLatency(service.latencyMs) : "—";
  latency.textContent = value;
  latency.title = [http, value].filter(Boolean).join(" · ");
}

export function updateAgeLabels() {
  for (const card of document.querySelectorAll(".card[data-id]")) {
    updateCardAge(card);
  }
}

function updateCardAge(card) {
  const node = card.querySelector(".card-age");
  if (!node) return;

  if (card.dataset.offline === "1") {
    node.textContent = "нет связи";
    node.title = "Источник недоступен";
    return;
  }

  let age = null;
  const sampledMs = Number(card.dataset.sampledMs);
  if (card.dataset.sampledMs && Number.isFinite(sampledMs)) {
    age = Math.max(0, (Date.now() - sampledMs) / 1000);
  } else if (card.dataset.age !== "") {
    const base = Number(card.dataset.age);
    const received = Number(card.dataset.received);
    if (Number.isFinite(base)) {
      age = base + Math.max(0, (Date.now() - received) / 1000);
    }
  }

  const short = document.documentElement.dataset.density === "minimal";
  node.textContent = ageLabel(age, { short });
  node.title = age == null ? "Возраст снимка неизвестен" : ageLabel(age);
}

export function renderMetric(metric) {
  const tone = normalizeStatus(metric?.tone);
  return el(
    "div",
    {
      class: `metric st-${tone}`,
      title: metric?.sub || null,
    },
    el(
      "span",
      { class: "metric-label" },
      el("span", { class: "metric-dot" }),
      el("span", { class: "metric-label-text", text: metric?.label || "—" }),
    ),
    el("span", { class: "metric-value", text: metric?.value ?? "—" }),
    metric?.sub ? el("span", { class: "metric-sub", text: metric.sub }) : null,
  );
}

export function renderTimeline(history) {
  const track = document.getElementById("timeline");
  const label = document.getElementById("timeline-label");
  if (!track) return;

  const entries = Array.isArray(history) ? history.slice(-48) : [];
  clearNode(track);

  if (!entries.length) {
    track.append(
      el("span", {
        class: "timeline-empty",
        text: "История появится после первых проверок",
      }),
    );
    track.setAttribute("aria-label", "История общего состояния пока пуста");
    if (label) label.textContent = "пока пусто";
    return;
  }

  for (const entry of entries) {
    const status = normalizeStatus(entry.status);
    track.append(
      el("span", {
        class: `tl-bar st-${status}`,
        title: `${fmtClock(entry.t)} · ${statusMeta(status).label}`,
      }),
    );
  }

  const lastStatus = normalizeStatus(entries[entries.length - 1].status);
  track.setAttribute(
    "aria-label",
    `История общего состояния: ${entries.length} ${plural(
      entries.length,
      "наблюдение",
      "наблюдения",
      "наблюдений",
    )}; последнее — ${statusMeta(lastStatus).label}`,
  );
  if (label) {
    label.textContent = `${entries.length} ${plural(
      entries.length,
      "наблюдение",
      "наблюдения",
      "наблюдений",
    )}`;
  }
}

export function computeAgeText(service, fetchedAt) {
  if (service?.error) return "—";
  if (service?.sampledAt) {
    const parsed = Date.parse(service.sampledAt);
    if (Number.isFinite(parsed)) {
      return ageLabel(Math.max(0, (Date.now() - parsed) / 1000));
    }
  }
  if (service?.ageSec != null) {
    const elapsed = fetchedAt ? Math.max(0, (Date.now() - fetchedAt) / 1000) : 0;
    return ageLabel(Number(service.ageSec) + elapsed);
  }
  return "—";
}

export function showToast(message, { kind = "info", duration = 4500, action = null } = {}) {
  const host = document.getElementById("toasts");
  if (!host) return () => {};

  const iconName =
    kind === "error"
      ? "critical"
      : kind === "success"
        ? "check"
        : kind === "warning"
          ? "alert"
          : "info";

  const toast = el(
    "div",
    {
      class: `toast is-${kind}`,
      attrs: { role: kind === "error" ? "alert" : "status" },
    },
    el("span", { class: "toast-icon" }, icon(iconName)),
    el("span", { class: "toast-text", text: message }),
    action
      ? el("button", {
          class: "toast-action",
          type: "button",
          text: action.label,
          attrs: { "aria-label": action.label },
        })
      : null,
    el("button", {
      class: "toast-close",
      type: "button",
      text: "×",
      attrs: { "aria-label": "Закрыть уведомление" },
    }),
  );

  const dismiss = () => {
    if (!toast.isConnected) return;
    toast.classList.add("is-leaving");
    setTimeout(() => toast.remove(), 220);
  };

  if (action) {
    toast.querySelector(".toast-action").addEventListener("click", () => {
      action.onClick?.();
      dismiss();
    });
  }
  toast.querySelector(".toast-close").addEventListener("click", dismiss);
  host.append(toast);
  while (host.children.length > 4) host.firstElementChild.remove();
  if (duration > 0) setTimeout(dismiss, duration);
  return dismiss;
}

function emptyCard(customTitle) {
  return el(
    "div",
    { class: "empty-card" },
    icon("offline"),
    el("h3", { text: customTitle || "Локальный сервер недоступен" }),
    el("p", {
      text:
        "Не удалось получить сводку. Запустите start.cmd в папке vb2boss-health и нажмите «Повторить».",
    }),
    el("p", {
      class: "tiny",
      text: "Без сервера доступна только сохранённая копия интерфейса.",
    }),
  );
}
