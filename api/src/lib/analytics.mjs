import { setTimeout as delay } from "node:timers/promises";
import { json, requireAdmin } from "./http.mjs";
import { adminEmails } from "./auth.mjs";
import { getCategories, getProducts } from "./store.mjs";
import { readSearch } from "./search-report.mjs";

const sources = ["search", "direct", "social", "other"];
const actions = ["phone", "whatsapp", "cart-add", "cart-send"];
const catalogPath = /^(product|category)-([1-9]\d{0,8})$/;
const israel = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Jerusalem" });
const hour = 3600000;

function validOrigin(value) {
  return typeof value === "string" && value.length <= 261 &&
    /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value) &&
    !value.endsWith(".localhost") && URL.canParse(value) && new URL(value).origin === value;
}

function configuration() {
  const { ANALYTICS_ENABLED, ANALYTICS_STORE_ORIGIN, GOATCOUNTER_ORIGIN, GOATCOUNTER_COUNT_TOKEN, GOATCOUNTER_STATS_TOKEN } = process.env;
  if (ANALYTICS_ENABLED !== "1") return null;
  if (!validOrigin(ANALYTICS_STORE_ORIGIN) || !validOrigin(GOATCOUNTER_ORIGIN) ||
      !GOATCOUNTER_COUNT_TOKEN || !GOATCOUNTER_STATS_TOKEN) throw new Error("Configuration");
  return { store: ANALYTICS_STORE_ORIGIN, origin: GOATCOUNTER_ORIGIN, write: GOATCOUNTER_COUNT_TOKEN, read: GOATCOUNTER_STATS_TOKEN };
}

async function provider(config, path, body) {
  const url = `${config.origin}/api/v0/${path}`;
  const options = {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${body ? config.write : config.read}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(4000),
  };
  let response = await fetch(url, options);
  // GoatCounter c031008a can reject the first request after updating a
  // token's last-used timestamp, before processing hits. Never replay a
  // timeout, partial acceptance or other ambiguous write.
  if (response.status === 404 && /^\s*\{\s*"error"\s*:\s*"not found"\s*\}\s*$/.test(await response.text())) {
    response = await fetch(url, options);
  }
  if (!response.ok) throw new Error("Analytics unavailable");
  return response;
}

async function catalog() {
  const [products, categories] = await Promise.all([getProducts(), getCategories()]);
  return {
    product: new Map(products.map(p => [p.id, p])),
    category: new Map(categories.map(c => [c.id, c])),
  };
}

// Share a short-lived allowlist across public calls, never fetch per visitor.
let known, expires = 0;
async function allowed(page) {
  if (page === "page" || page === "lighting-product") return true;
  const match = catalogPath.exec(page);
  if (!match) return false;
  if (Date.now() >= expires) {
    expires = Date.now() + 300000;
    known = catalog();
  }
  return (await known)[match[1]].has(Number(match[2]));
}

// Coalesce bursts without retaining visitor context or relying on timers after
// the Function has returned. This is not a distributed billing limit.
let batch;
function enqueue(config, paths) {
  if (!batch) {
    const hits = [];
    const done = delay(350).then(() => {
      batch = null;
      return provider(config, "count", { no_sessions: true, filter: [], hits });
    });
    batch = { hits, done };
  }
  if (batch.hits.length + paths.length > 100) return null;
  batch.hits.push(...paths.map(path => ({ path, event: true })));
  return batch.done;
}

export async function countActivity(request) {
  let config;
  try {
    config = configuration();
  } catch {
    return json(503, { error: "Unavailable" });
  }
  if (!config) return json(404, { error: "Disabled" });
  if (request.headers.get("origin") !== config.store || request.headers.has("x-admin-token")) {
    return json(403, { error: "Forbidden" });
  }
  const headers = { "Access-Control-Allow-Origin": config.store, "Cache-Control": "no-store", Vary: "Origin" };
  const reply = status => ({ status, headers });
  if (!/^text\/plain(?:;\s*charset=utf-8)?$/i.test(request.headers.get("content-type")) ||
      Number(request.headers.get("content-length")) > 64 || request.query.size) return reply(400);
  try {
    const raw = await request.text();
    if (raw.length > 64) return reply(400);
    const paths = raw.split(" ");
    const [first, extra] = paths;
    if (paths.length > 2 || (paths.length === 2 && ![...sources, "cart-return"].includes(extra))) return reply(400);
    if (actions.includes(first) ? paths.length !== 1 : !(await allowed(first))) return reply(400);
    const pending = enqueue(config, paths);
    if (!pending) return reply(429);
    await pending;
    return reply(202);
  } catch {
    return reply(503);
  }
}

// The provider account must use UTC. Convert each hour separately across DST.
export function period(days, now = new Date()) {
  const today = Date.parse(israel.format(now));
  const dates = Array.from({ length: days }, (_, i) =>
    new Date(today - (days - i) * 24 * hour).toISOString().slice(0, 10));
  function midnight(date) {
    const utc = Date.parse(date);
    return utc - (israel.format(utc - 3 * hour) === date ? 3 : 2) * hour;
  }
  return {
    dates, start: new Date(midnight(dates[0])).toISOString(),
    end: new Date(midnight(israel.format(now)) - 1).toISOString(),
  };
}

function check(value) {
  if (!value) throw new Error("Invalid analytics response");
}

function validCount(n) {
  return Number.isSafeInteger(n) && n >= 0;
}

export function aggregate(hits, dates, items) {
  const daily = new Map(dates.map(d => [d, 0]));
  const channels = Object.fromEntries(sources.map(s => [s, 0]));
  const ranks = { product: [], category: [] };
  const totals = { entries: 0, views: 0, products: 0, whatsapp: 0, phone: 0, adds: 0, returns: 0, sends: 0 };
  for (const { path, count, stats, event } of hits) {
    if (!event) continue;
    check(validCount(count) && typeof path === "string");
    if (sources.includes(path)) {
      channels[path] += count;
      totals.entries += count;
      let sum = 0;
      for (const { day, hourly } of stats) {
        check(/^\d{4}-\d\d-\d\d$/.test(day) && hourly.length === 24 && hourly.every(validCount));
        hourly.forEach((n, h) => {
          if (!n) return;
          const local = israel.format(Date.parse(day) + h * hour);
          check(daily.has(local));
          daily.set(local, daily.get(local) + n);
          sum += n;
        });
      }
      check(sum === count);
    } else if (path === "cart-add") totals.adds += count;
    else if (path === "cart-return") totals.returns += count;
    else if (path === "cart-send") {
      totals.sends += count;
      totals.whatsapp += count;
    } else if (path === "whatsapp" || path === "phone") totals[path] += count;
    else {
      const match = catalogPath.exec(path);
      if (!match && path !== "page" && path !== "lighting-product") continue;
      totals.views += count;
      if (match?.[1] === "product" || path === "lighting-product") totals.products += count;
      if (!match) continue;
      const kind = match[1], id = Number(match[2]);
      const item = items[kind].get(id);
      if (!count || !item?.name || item.disabled || item.active === false || item.hidden ||
          item.inStock === false || (kind === "category" && (item.parent === 9000 || id === 9000))) continue;
      ranks[kind].push({ id, name: item.name, model: item.model || "", count });
    }
  }
  for (const list of Object.values(ranks)) {
    list.sort((a, b) => b.count - a.count || a.id - b.id);
    list.splice(4);
  }
  return { totals, channels, daily: Array.from(daily.values()), ranks };
}

async function traffic(config, range) {
  const params = new URLSearchParams({ start: range.start, end: range.end, limit: "100" });
  const hits = new Map();
  for (let page = 0; page < 8; page++) {
    if (page) {
      params.set("exclude_paths", [...hits.keys()].join(","));
      await delay(300);
    }
    const data = await (await provider(config, `stats/hits?${params}`)).json();
    check(typeof data.more === "boolean" && (Array.isArray(data.hits) || data.hits === null));
    for (const hit of data.hits ?? []) {
      check(validCount(hit.path_id) && !hits.has(hit.path_id));
      hits.set(hit.path_id, hit);
    }
    if (!data.more) {
      const items = [...hits.values()].some(h => catalogPath.test(h.path)) ? await catalog() : null;
      const report = aggregate(hits.values(), range.dates, items);
      return Object.values(report.totals).some(Boolean) ? { status: "ready", ...report } : { status: "empty" };
    }
    check(data.hits?.length);
  }
  // Never display incomplete totals as if they covered the selected period.
  return { status: "partial" };
}

export async function getAnalytics(request) {
  // Reports must not fall back to a legacy role or the local dev bypass.
  if (!request.headers.get("x-admin-token") || process.env.ADMIN_DEV === "1" ||
      !process.env.GOOGLE_CLIENT_ID || !adminEmails().length) return json(403, { error: "Forbidden" });
  const denied = await requireAdmin(request);
  if (denied) return denied;
  const days = request.query.get("days");
  if (request.query.size !== 1 || !["7", "30", "90"].includes(days)) return json(400, { error: "Invalid period" });
  const range = period(Number(days));
  let config;
  try {
    config = configuration();
  } catch {
    return json(503, { error: "Incomplete analytics configuration" });
  }
  if (!config) return json(200, { status: "disabled" });
  const [report, search] = await Promise.all([
    traffic(config, range).catch(() => ({ status: "error" })),
    readSearch(config.store, range.dates).catch(() => ({ status: "error" })),
  ]);
  return json(200, { ...report, dates: range.dates, search });
}
