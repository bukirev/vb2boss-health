/**
 * Форматирование чисел, размеров, интервалов и ключей для человеческого вида.
 * Всё возвращает строки, чтобы сервер отдавал уже готовые подписи, а клиент
 * не дублировал правила округления.
 */

const UNITS = ["Б", "КиБ", "МиБ", "ГиБ", "ТиБ", "ПиБ"];

export function fmtNumber(value, digits = 1) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  const fixed = number.toFixed(digits);
  const trimmed = fixed.replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
  return trimmed.replace(".", ",");
}

export function fmtPercent(value, digits = 1) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return `${fmtNumber(number, digits)}%`;
}

export function fmtBytes(value) {
  let number = Number(value);
  if (!Number.isFinite(number) || number < 0) return "—";
  let unit = 0;
  while (number >= 1024 && unit < UNITS.length - 1) {
    number /= 1024;
    unit += 1;
  }
  const digits = unit === 0 ? 0 : number >= 100 ? 0 : number >= 10 ? 1 : 2;
  return `${fmtNumber(number, digits)} ${UNITS[unit]}`;
}

export function fmtDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds)));
  if (!Number.isFinite(total)) return "—";
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days} д ${hours} ч`;
  if (hours > 0) return `${hours} ч ${minutes} мин`;
  if (minutes > 0) return `${minutes} мин`;
  return `${total} с`;
}

export function fmtAge(seconds) {
  if (seconds == null || !Number.isFinite(Number(seconds))) return "—";
  const total = Math.max(0, Math.round(Number(seconds)));
  if (total < 2) return "только что";
  if (total < 60) return `${total} с`;
  if (total < 3600) {
    const minutes = Math.floor(total / 60);
    const rest = total % 60;
    return rest > 0 && minutes < 10 ? `${minutes} мин ${rest} с` : `${minutes} мин`;
  }
  return fmtDuration(total);
}

export function fmtLatency(milliseconds) {
  const value = Number(milliseconds);
  if (!Number.isFinite(value)) return "—";
  if (value < 1000) return `${Math.round(value)} мс`;
  return `${fmtNumber(value / 1000, 2)} с`;
}

export function prettifyKey(key) {
  const raw = String(key || "");
  return raw
    .replace(/^(unit|http|tls|listener|app):/i, "")
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^./, (letter) => letter.toUpperCase());
}

export function truncate(text, limit = 140) {
  const value = String(text ?? "");
  if (value.length <= limit) return value;
  return `${value.slice(0, Math.max(0, limit - 1))}…`;
}

export function jsonSummary(value, limit = 160) {
  if (value == null) return "—";
  if (typeof value === "string") return truncate(value, limit);
  if (typeof value === "number") return fmtNumber(value, 2);
  if (typeof value === "boolean") return value ? "да" : "нет";
  try {
    return truncate(JSON.stringify(value), limit);
  } catch {
    return "—";
  }
}
