import test from "node:test";
import assert from "node:assert/strict";

import {
  fmtAge,
  fmtBytes,
  fmtDuration,
  fmtLatency,
  fmtNumber,
  fmtPercent,
  jsonSummary,
  prettifyKey,
  truncate,
} from "../lib/format.js";

test("fmtNumber использует запятую и убирает лишние нули", () => {
  assert.equal(fmtNumber(1234.5, 1), "1234,5");
  assert.equal(fmtNumber(1.0, 1), "1");
  assert.equal(fmtNumber(0.107, 2), "0,11");
  assert.equal(fmtNumber("31.25", 1), "31,3");
  assert.equal(fmtNumber("nope"), "—");
  assert.equal(fmtNumber(undefined), "—");
});

test("fmtPercent добавляет знак процента", () => {
  assert.equal(fmtPercent(31.1), "31,1%");
  assert.equal(fmtPercent(50, 0), "50%");
  assert.equal(fmtPercent(undefined), "—");
});

test("fmtBytes выбирает двоичные единицы", () => {
  assert.equal(fmtBytes(0), "0 Б");
  assert.equal(fmtBytes(1024), "1 КиБ");
  assert.equal(fmtBytes(1536), "1,5 КиБ");
  assert.equal(fmtBytes(10 * 1024 * 1024), "10 МиБ");
  assert.equal(fmtBytes(64 * 1024 * 1024 * 1024), "64 ГиБ");
  assert.equal(fmtBytes(-1), "—");
  assert.equal(fmtBytes("nope"), "—");
});

test("fmtDuration и fmtAge округляют и склоняют по-русски", () => {
  assert.equal(fmtDuration(0), "0 с");
  assert.equal(fmtDuration(90), "1 мин");
  assert.equal(fmtDuration(3600), "1 ч 0 мин");
  assert.equal(fmtDuration(90_000), "1 д 1 ч");

  assert.equal(fmtAge(null), "—");
  assert.equal(fmtAge(0), "только что");
  assert.equal(fmtAge(1), "только что");
  assert.equal(fmtAge(5), "5 с");
  assert.equal(fmtAge(61), "1 мин 1 с");
  assert.equal(fmtAge(600), "10 мин");
  assert.equal(fmtAge(3600), "1 ч 0 мин");
});

test("fmtLatency переключается на секунды после 1000 мс", () => {
  assert.equal(fmtLatency(85), "85 мс");
  assert.equal(fmtLatency(999), "999 мс");
  assert.equal(fmtLatency(1250), "1,25 с");
  assert.equal(fmtLatency("nope"), "—");
});

test("prettifyKey убирает технические префиксы", () => {
  assert.equal(prettifyKey("unit:nginx.service"), "Nginx service");
  assert.equal(prettifyKey("listener:8090"), "8090");
  assert.equal(prettifyKey("http:vb2deltapulse"), "Vb2deltapulse");
  assert.equal(prettifyKey("disk_root"), "Disk root");
  assert.equal(prettifyKey(""), "");
  assert.equal(prettifyKey(null), "");
});

test("truncate обрезает длинный текст и сохраняет короткий", () => {
  assert.equal(truncate("коротко", 10), "коротко");
  assert.equal(truncate("abcdef", 4), "abc…");
  assert.equal(truncate(null), "");
});

test("jsonSummary форматирует простые значения и объекты", () => {
  assert.equal(jsonSummary(null), "—");
  assert.equal(jsonSummary(true), "да");
  assert.equal(jsonSummary(false), "нет");
  assert.equal(jsonSummary(1.5), "1,5");
  assert.equal(jsonSummary("ok"), "ok");
  assert.equal(jsonSummary({ a: 1 }), '{"a":1}');
  assert.ok(jsonSummary({ a: "x".repeat(300) }).length <= 160);
});
