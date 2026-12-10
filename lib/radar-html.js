/**
 * Разбор публичной страницы https://radar.vb2tr.ru/status.
 * Страница отдаётся без токена и содержит выбранные проверки и переходы.
 * Парсер намеренно устойчив: если разметка изменится, возвращаем то, что
 * удалось распознать, а не падаем.
 */

const STATUS_PATTERNS = [
  { status: "critical", needles: ["критич", "авар"] },
  { status: "warning", needles: ["отклон", "вниман", "предупрежд"] },
  { status: "unknown", needles: ["нет актуальных", "неизвест"] },
  { status: "offline", needles: ["недоступ", "нет связи"] },
  { status: "ok", needles: ["в норме"] },
];

export function statusFromRadarText(text) {
  const normalized = String(text || "").trim().toLowerCase();
  if (!normalized) return "unknown";
  for (const rule of STATUS_PATTERNS) {
    if (rule.needles.some((needle) => normalized.includes(needle))) {
      return rule.status;
    }
  }
  return "unknown";
}

export function parseRadarHtml(html, nowMs = Date.now()) {
  const source = String(html || "");
  const headlineMatch = source.match(/<h2>([\s\S]*?)<\/h2>/i);
  const headline = headlineMatch ? stripTags(headlineMatch[1]) : "";

  const ageMatch = source.match(/Возраст снимка:\s*([\d.,]+)\s*сек/i);
  const ageSec = ageMatch ? Number(ageMatch[1].replace(",", ".")) : null;

  const lists = [...source.matchAll(/<ul>([\s\S]*?)<\/ul>/gi)].map((match) => match[1]);

  const checks = parseList(lists[0] || "").map(([label, statusText]) => ({
    key: label,
    label,
    status: statusFromRadarText(statusText),
    statusText,
  }));

  const events = parseList(lists[1] || "").map(([label, statusText]) => {
    const parsed = parseEventLabel(label, nowMs);
    return {
      at: parsed.at,
      check: parsed.check,
      label: parsed.check,
      from: null,
      to: statusFromRadarText(statusText),
      statusText,
    };
  });

  let status = statusFromRadarText(headline);
  if (!headline) {
    status = checks.length ? worst(checks.map((check) => check.status)) : "unknown";
  }

  return {
    headline,
    status,
    ageSec: Number.isFinite(ageSec) ? ageSec : null,
    checks,
    events,
  };
}

function parseList(listHtml) {
  const items = [];
  const pattern = /<li>\s*<span>([\s\S]*?)<\/span>\s*<strong>([\s\S]*?)<\/strong>\s*<\/li>/gi;
  for (const match of listHtml.matchAll(pattern)) {
    items.push([stripTags(match[1]), stripTags(match[2])]);
  }
  return items;
}

function parseEventLabel(label, nowMs) {
  const match = String(label).match(
    /^(\d{2})\.(\d{2})\s+(\d{2}):(\d{2})\s+UTC\s*·\s*(.+)$/i,
  );
  if (!match) return { at: null, check: String(label).trim() };

  const [, day, month, hour, minute, check] = match;
  const now = new Date(nowMs);
  let year = now.getUTCFullYear();
  let timestamp = Date.UTC(
    year,
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
  );

  if (timestamp > nowMs + 86_400_000) {
    year -= 1;
    timestamp = Date.UTC(
      year,
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
    );
  }

  return {
    at: new Date(timestamp).toISOString(),
    check: check.trim(),
  };
}

function stripTags(value) {
  return decodeEntities(String(value).replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function decodeEntities(value) {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function worst(statuses) {
  const rank = { ok: 0, unknown: 1, warning: 2, critical: 3, offline: 3 };
  return statuses.reduce(
    (acc, status) => (rank[status] > rank[acc] ? status : acc),
    "ok",
  );
}
