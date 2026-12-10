/**
 * Общие помощники клиента: состояния, форматирование, DOM-хелперы.
 * Никаких секретов и сетевых вызовов здесь нет.
 */

export const STATUS_META = Object.freeze({
  ok: { label: "В норме", short: "в норме", rank: 0, icon: "check" },
  warning: { label: "Отклонение", short: "отклонение", rank: 2, icon: "alert" },
  critical: { label: "Критично", short: "критично", rank: 3, icon: "critical" },
  unknown: { label: "Нет данных", short: "нет данных", rank: 1, icon: "unknown" },
  offline: { label: "Нет связи", short: "нет связи", rank: 3, icon: "offline" },
});

export const STATUS_ORDER = Object.freeze([
  "critical",
  "offline",
  "warning",
  "unknown",
  "ok",
]);

const SVG_NS = "http://www.w3.org/2000/svg";

export function normalizeStatus(value) {
  return value && value in STATUS_META ? value : "unknown";
}

export function statusMeta(value) {
  return STATUS_META[normalizeStatus(value)];
}

export function statusRank(value) {
  return STATUS_META[normalizeStatus(value)].rank;
}

export function plural(number, one, few, many) {
  const abs = Math.abs(Number(number)) % 100;
  const tail = abs % 10;
  if (abs > 10 && abs < 20) return many;
  if (tail > 1 && tail < 5) return few;
  if (tail === 1) return one;
  return many;
}

export function countLabel(status, count) {
  switch (normalizeStatus(status)) {
    case "ok":
      return "в норме";
    case "warning":
      return plural(count, "отклонение", "отклонения", "отклонений");
    case "critical":
      return "критично";
    case "offline":
      return "нет связи";
    default:
      return "нет данных";
  }
}

export function fmtNumber(value, digits = 1) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return number
    .toFixed(digits)
    .replace(/\.0+$/, "")
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(".", ",");
}

export function fmtPercent(value, digits = 1) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return `${fmtNumber(number, digits)}%`;
}

export function fmtAge(seconds, { short = false } = {}) {
  if (seconds == null || !Number.isFinite(Number(seconds))) return "—";
  const total = Math.max(0, Math.round(Number(seconds)));
  if (total < 2) return "только что";
  if (total < 60) return `${total} с`;
  if (total < 3600) {
    const minutes = Math.floor(total / 60);
    const rest = total % 60;
    return !short && rest > 0 && minutes < 10
      ? `${minutes} мин ${rest} с`
      : `${minutes} мин`;
  }
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return short ? `${days} д` : `${days} д ${hours} ч`;
  if (hours > 0) return short ? `${hours} ч` : `${hours} ч ${minutes} мин`;
  return `${minutes} мин`;
}

export function ageLabel(seconds, options) {
  const text = fmtAge(seconds, options);
  if (text === "—" || text === "только что") return text;
  return `${text} назад`;
}

export function fmtLatency(milliseconds) {
  const value = Number(milliseconds);
  if (!Number.isFinite(value)) return "—";
  if (value < 1000) return `${Math.round(value)} мс`;
  return `${fmtNumber(value / 1000, 2)} с`;
}

export function toDate(value) {
  if (value == null || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function fmtClock(value, { seconds = true } = {}) {
  const date = toDate(value);
  if (!date) return "—";
  const now = new Date();
  const time = date.toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}),
  });
  if (date.toDateString() === now.toDateString()) return time;
  const day = date.toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
  });
  return `${day} ${time}`;
}

export function fmtEventTime(value) {
  const date = toDate(value);
  if (!date) return "—";
  const time = date.toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  });
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return time;
  return `${date.toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
  })} ${time}`;
}

export function truncate(value, limit = 180) {
  const text = String(value ?? "");
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 1))}…`;
}

export function icon(name, className = "icon") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    switch (key) {
      case "class":
        node.className = value;
        break;
      case "text":
        node.textContent = String(value);
        break;
      case "title":
        node.title = String(value);
        break;
      case "attrs":
        for (const [name, attrValue] of Object.entries(value)) {
          if (attrValue == null || attrValue === false) continue;
          node.setAttribute(name, attrValue === true ? "" : String(attrValue));
        }
        break;
      case "dataset":
        for (const [name, dataValue] of Object.entries(value)) {
          if (dataValue == null) continue;
          node.dataset[name] = String(dataValue);
        }
        break;
      case "style":
        for (const [name, styleValue] of Object.entries(value)) {
          if (styleValue == null) continue;
          if (name.startsWith("--")) node.style.setProperty(name, String(styleValue));
          else node.style[name] = styleValue;
        }
        break;
      case "on":
        for (const [name, handler] of Object.entries(value)) {
          if (typeof handler === "function") node.addEventListener(name, handler);
        }
        break;
      default:
        if (key in node) node[key] = value;
        else node.setAttribute(key, String(value));
    }
  }
  appendChildren(node, children);
  return node;
}

function appendChildren(node, children) {
  for (const child of children) {
    if (child == null || child === false || child === "") continue;
    if (Array.isArray(child)) appendChildren(node, child);
    else if (child instanceof Node) node.append(child);
    else node.append(document.createTextNode(String(child)));
  }
}

export function clearNode(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}
