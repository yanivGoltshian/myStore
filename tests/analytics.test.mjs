import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { aggregate, countActivity, getAnalytics, period } from "../api/src/lib/analytics.mjs";
import { searchTerms } from "../api/src/lib/search-report.mjs";

const requireApi = createRequire(new URL("../api/package.json", import.meta.url));
const { OAuth2Client, JWT } = requireApi("google-auth-library");
const origin = "https://store.example.invalid";
const admin = "admin@example.invalid";
const provider = "https://counter.example.invalid";
const request = (query = "days=7", token = "approved") => ({
  headers: new Headers(token ? { "X-Admin-Token": token } : {}),
  query: new URLSearchParams(query),
});
const post = (body, overrides = {}) => ({
  headers: new Headers({ origin, "content-type": "text/plain;charset=UTF-8", ...overrides }),
  query: new URLSearchParams(), text: async () => body,
});
const hit = (path, count, path_id = 1) => ({ path, count, path_id, event: true });

beforeEach(t => {
  for (const key of ["ADMIN_DEV", "GITHUB_TOKEN", "GITHUB_REPO", "REPO_ROOT", "SEARCH_CONSOLE_EMAIL", "SEARCH_CONSOLE_KEY"]) {
    delete process.env[key];
  }
  Object.assign(process.env, {
    GOOGLE_CLIENT_ID: "fixture", ADMIN_EMAILS: admin,
    ANALYTICS_ENABLED: "1", ANALYTICS_STORE_ORIGIN: origin, GOATCOUNTER_ORIGIN: provider,
    GOATCOUNTER_COUNT_TOKEN: "count-only", GOATCOUNTER_STATS_TOKEN: "read-only",
  });
  t.mock.method(OAuth2Client.prototype, "verifyIdToken", async ({ idToken, audience }) => {
    assert.equal(audience, "fixture");
    if (idToken === "expired") throw new Error("expired");
    return { getPayload: () => ({ email: idToken === "other" ? "other@example.invalid" : admin, email_verified: idToken !== "unverified" }) };
  });
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected fetch"); });
});

test("reports require a verified allowlisted X-Admin-Token even with dev or legacy flags", async () => {
  for (const token of ["", "other", "unverified", "expired"]) {
    const req = request("days=7", token);
    req.headers.set("x-ms-client-principal", Buffer.from('{"userRoles":["admin"]}').toString("base64"));
    assert.equal((await getAnalytics(req)).status, 403);
  }
  process.env.ADMIN_DEV = "1";
  assert.equal((await getAnalytics(request())).status, 403);
  assert.equal(fetch.mock.callCount(), 0);
});

test("disabled and incomplete configuration never contacts providers; reject unbounded periods", async () => {
  delete process.env.ANALYTICS_ENABLED;
  const res = await getAnalytics(request());
  assert.match(res.headers["Cache-Control"], /no-store/);
  assert.deepEqual(JSON.parse(res.body), { status: "disabled" });
  assert.equal((await countActivity(post("page"))).status, 404);
  process.env.ANALYTICS_ENABLED = "1";
  delete process.env.GOATCOUNTER_STATS_TOKEN;
  assert.equal((await getAnalytics(request())).status, 503);
  assert.equal((await countActivity(post("page"))).status, 503);
  for (const query of ["", "days=07", "days=91", "days=7&days=30", "days=7&site=other"]) {
    assert.equal((await getAnalytics(request(query))).status, 400);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("ingestion requires preconfigured HTTPS origins, not host or forwarding headers", async () => {
  const forged = post("page", { origin: "https://preview.example.invalid", host: "preview.example.invalid", "x-forwarded-host": "store.example.invalid" });
  assert.equal((await countActivity(forged)).status, 403);
  delete process.env.ANALYTICS_STORE_ORIGIN;
  assert.equal((await countActivity(post("page"))).status, 503);
  for (const name of ["ANALYTICS_STORE_ORIGIN", "GOATCOUNTER_ORIGIN"]) {
    for (const value of ["http://example.invalid", "https://localhost", "https://127.0.0.1",
      "https://x..invalid", "https://user@store.example.invalid", `${origin}/path`, `${origin}?x=1`, `${origin}#hash`]) {
      process.env[name] = value;
      assert.equal((await countActivity(post("page"))).status, 503);
      assert.equal((await getAnalytics(request())).status, 503);
    }
    process.env[name] = name === "ANALYTICS_STORE_ORIGIN" ? origin : provider;
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("public route rejects foreign origins, private fields, unknown IDs and arbitrary paths", async () => {
  for (const other of ["", "http://localhost:3000", "https://preview.vercel.app", `${origin}.invalid`]) {
    assert.equal((await countActivity(post("page", { origin: other }))).status, 403);
  }
  assert.equal((await countActivity(post("phone", { "x-admin-token": "fixture" }))).status, 403);
  assert.equal((await countActivity(post("page", { "content-type": "application/json" }))).status, 400);
  for (const value of ["", "/admin", "/search/?q=private", "page http://example.invalid", "phone other",
    "cart-send whatsapp", "cart-return", "product-999999999", "page social other", "page\n", "x".repeat(65)]) {
    assert.equal((await countActivity(post(value))).status, 400, value);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("bursts send only allowlisted sessionless events with the count-only token", async () => {
  fetch.mock.mockImplementation(async () => new Response(null, { status: 202 }));
  const events = ["product-38011 search", "cart-add", "category-746 cart-return", "phone", "cart-send"];
  const results = await Promise.all(events.map(value => countActivity(post(value, {
    referer: "https://example.invalid/private", "user-agent": "private", cookie: "private",
  }))));
  for (const result of results) {
    assert.equal(result.status, 202);
    assert.equal(result.headers["Access-Control-Allow-Origin"], origin);
  }
  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, `${provider}/api/v0/count`);
  assert.deepEqual(options.headers, { Authorization: "Bearer count-only", "Content-Type": "application/json" });
  const body = JSON.parse(options.body);
  assert.deepEqual(body, { no_sessions: true, filter: [], hits: body.hits });
  assert.deepEqual(body.hits.sort((a, b) => a.path.localeCompare(b.path)),
    events.join(" ").split(" ").sort().map(path => ({ path, event: true })));
});

test("complete Israel calendar days account for both DST transitions and local midnight", () => {
  const spring = period(7, new Date("2026-03-30T21:01Z"));
  assert.equal(spring.start, "2026-03-23T22:00:00.000Z");
  assert.equal(spring.end, "2026-03-30T20:59:59.999Z");
  const fall = period(7, new Date("2026-10-27T22:01Z"));
  assert.equal(fall.start, "2026-10-20T21:00:00.000Z");
  assert.equal(fall.end, "2026-10-27T21:59:59.999Z");
  for (const days of [7, 30, 90]) {
    const range = period(days, new Date("2026-12-24T16:00Z"));
    assert.equal(range.dates.length, days);
    assert.equal(range.dates.at(-1), "2026-12-23");
  }
});

test("entries re-bucket hourly UTC counts; contacts count cart once; rankings use active catalog only", () => {
  const hourly = Array(24).fill(0);
  hourly[20] = 4;
  hourly[21] = 7;
  const data = aggregate([
    { ...hit("social", 11), stats: [{ day: "2026-03-27", hourly }] },
    hit("page", 10), hit("product-12", 5), hit("product-13", 4), hit("product-14", 3),
    hit("product-15", 8), hit("lighting-product", 2), hit("category-2", 3), hit("whatsapp", 2),
    hit("cart-add", 8), hit("cart-send", 3), hit("cart-return", 1), hit("phone", 2),
    hit("/private?q=ignore", 100), hit("share", 6),
  ], ["2026-03-27", "2026-03-28"], {
    product: new Map([[12, { name: "test" }], [13, { name: "hidden", disabled: true }], [15, { name: "old", inStock: false }]]),
    category: new Map([[2, { name: "category" }]]),
  });
  assert.deepEqual(data.daily, [4, 7]);
  assert.deepEqual(data.totals, { entries: 11, views: 35, products: 22, whatsapp: 5, phone: 2, adds: 8, sends: 3, returns: 1 });
  assert.deepEqual(data.ranks.product, [{ id: 12, name: "test", model: "", count: 5 }]);
  assert.equal(data.ranks.category[0].name, "category");
  assert.throws(() => aggregate([{ ...hit("social", 12), stats: [] }], [], {}));
});

test("authenticated report follows bounded provider pagination without echoing raw provider text", async () => {
  fetch.mock.mockImplementation(async () => Response.json(fetch.mock.callCount() ?
    { hits: [hit("phone", 2, 18)], more: false } :
    { hits: [{ ...hit("product-38011", 6, 17), title: "private" }], more: true }));
  const res = await getAnalytics(request("days=30"));
  const data = JSON.parse(res.body);
  assert.equal(data.status, "ready");
  assert.equal(data.totals.phone, 2);
  assert.equal(data.ranks.product[0].id, 38011);
  assert.equal(data.search.status, "disabled");
  assert.doesNotMatch(res.body, /private|read-only/);
  const [url, options] = fetch.mock.calls[1].arguments;
  assert.equal(new URL(url).searchParams.get("exclude_paths"), "17");
  assert.equal(options.headers.Authorization, "Bearer read-only");
});

test("only GoatCounter's first-use not-found rejection is retried once per request", async () => {
  const missing = () => Response.json({ error: "not found" }, { status: 404 });
  const responses = [missing(), new Response(null, { status: 202 }), missing(), Response.json({ hits: [hit("page", 2)], more: false })];
  fetch.mock.mockImplementation(async () => responses.shift());
  assert.equal((await countActivity(post("page"))).status, 202);
  assert.equal(JSON.parse((await getAnalytics(request())).body).totals.views, 2);
  assert.equal(fetch.mock.callCount(), 4);
  fetch.mock.mockImplementation(async () => missing());
  assert.equal((await countActivity(post("page"))).status, 503);
  assert.equal(fetch.mock.callCount(), 6);
  for (const failure of [() => { throw new Error("timeout"); }, () => new Response("no route", { status: 404 }),
    () => Response.json({ error: "not found" }, { status: 429 })]) {
    fetch.mock.mockImplementation(failure);
    const before = fetch.mock.callCount();
    assert.equal((await countActivity(post("page"))).status, 503);
    assert.equal(fetch.mock.callCount(), before + 1);
  }
});

test("missing, failed and inconsistent traffic never become fabricated zero totals", async () => {
  for (const [body, status] of [[{ hits: null, more: false }, "empty"], [{}, "error"],
    [{ hits: [hit("phone", -1)], more: false }, "error"], [null, "error"]]) {
    fetch.mock.mockImplementation(async () => body ? Response.json(body) : new Response("private", { status: 429 }));
    const res = await getAnalytics(request());
    assert.equal(JSON.parse(res.body).status, status);
    assert.doesNotMatch(res.body, /totals|private/);
  }
  assert.equal((await countActivity(post("page"))).status, 503);
});

test("optional Search Console is read-only, bounded, independent and suppresses low-volume/private terms", async t => {
  process.env.SEARCH_CONSOLE_EMAIL = admin;
  process.env.SEARCH_CONSOLE_KEY = "synthetic";
  const query = t.mock.method(JWT.prototype, "request", async function (options) {
    assert.deepEqual(this.scopes, ["https://www.googleapis.com/auth/webmasters.readonly"]);
    assert.equal(options.data.rowLimit, 20);
    assert.ok(options.url.includes(encodeURIComponent(`${origin}/`)));
    return { data: { rows: ["מיקסר", "person@example.invalid", "050 123 4567"].map(term =>
      ({ keys: [term], impressions: 100, clicks: 7 })) } };
  });
  const result = JSON.parse((await getAnalytics(request())).body);
  assert.equal(result.status, "error");
  assert.deepEqual(result.search.rows, [{ term: "מיקסר", impressions: 100, clicks: 7 }]);
  assert.equal(searchTerms({ rows: [{ keys: ["rare"], impressions: 2, clicks: 1 }] }).status, "empty");
  query.mock.mockImplementation(async () => { throw new Error("sensitive"); });
  fetch.mock.mockImplementation(async () => Response.json({ hits: [hit("page", 4)], more: false }));
  const partial = JSON.parse((await getAnalytics(request())).body);
  assert.equal(partial.status, "ready");
  assert.deepEqual(partial.search, { status: "error" });
});
