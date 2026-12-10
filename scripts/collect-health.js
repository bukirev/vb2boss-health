#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import { parseJson, requestText } from "../lib/http.js";
import { collectAll } from "../lib/providers/index.js";
import { buildSummary } from "../lib/summary.js";

const started = performance.now();
const services = await collectAll({ requestText, parseJson, now: Date.now });
const summary = buildSummary(services, {
  durationMs: Math.round(performance.now() - started),
});

const output = new URL("../public/data/", import.meta.url);
await mkdir(output, { recursive: true });
await writeFile(new URL("summary.json", output), JSON.stringify(summary, null, 2));
console.log(services.map(({ id, status }) => `${id}=${status}`).join(", "));
