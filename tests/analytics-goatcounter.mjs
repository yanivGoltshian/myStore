// Opt-in, isolated integration test. No external endpoint, database or account
// can be supplied: the only input is a local GoatCounter executable.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { request } from "node:http";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { countActivity, getAnalytics, period } from "../api/src/lib/analytics.mjs";

const host = "counter.example.invalid";
const origin = "https://store.example.invalid";
const binary = process.env.GOATCOUNTER_TEST_BIN;
const loopback = "127.0.0.1";

function transport(port, url, options) {
  const { origin, pathname, search } = new URL(url);
  assert.equal(origin, `https://${host}`);
  return new Promise((accept, reject) => {
    const req = request({
      hostname: loopback, port, path: pathname + search, method: options.method,
      headers: { ...options.headers, Host: host }, signal: options.signal, agent: false,
    }, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => accept(new Response(Buffer.concat(chunks), { status: res.statusCode })));
    });
    req.on("error", reject);
    req.end(options.body);
  });
}

test("real sessionless GoatCounter preserves repeats and Israel day boundaries in admin reports",
  { skip: !binary, timeout: 30000 }, async t => {
    const { DatabaseSync } = await import("node:sqlite");
    const { OAuth2Client } = createRequire(new URL("../api/package.json", import.meta.url))("google-auth-library");
    const cwd = await mkdtemp(join(tmpdir(), "store-analytics-"));
    const file = join(cwd, "fixture.sqlite3");
    const dbArg = ["-db", `sqlite+${file}`];
    const env = { HOME: cwd, TZ: "UTC" };
    let db, server;
    t.after(async () => {
      if (server?.pid && server.exitCode === null && !server.signalCode) {
        const closed = once(server, "exit");
        server.kill("SIGTERM");
        const stop = setTimeout(() => server.kill("SIGKILL"), 3000);
        await closed;
        clearTimeout(stop);
      }
      db?.close();
      await rm(cwd, { recursive: true });
    });

    execFileSync(resolve(binary), ["db", "create", "site", ...dbArg, "-createdb",
      "-vhost", host, "-user.email", "fixture@example.invalid", "-user.password", "-"],
    { cwd, env, input: randomBytes(24).toString("hex"), timeout: 5000, stdio: ["pipe", "ignore", "ignore"] });
    db = new DatabaseSync(file);
    // Pinned schema: CollectNothing=1; session=128, individual hits=256.
    // The CLI doesn't support the stats permission. Seed only this fresh fixture.
    db.exec("UPDATE sites SET settings=CAST(json_set(settings, '$.collect', 1) AS BLOB)");
    assert.equal(db.prepare("SELECT json_extract(settings,'$.timezone') AS tz FROM users").get().tz, ".UTC");
    for (const name of ["count", "stats"]) {
      execFileSync(resolve(binary), ["db", "create", "apitoken", ...dbArg, "-user", "1", "-name", name, "-perm", "count"],
        { cwd, env, stdio: "ignore", timeout: 5000 });
    }
    db.exec("UPDATE api_tokens SET permissions='64' WHERE name='stats'");
    const token = name => db.prepare("SELECT token FROM api_tokens WHERE name=?").get(name).token;
    for (const name of ["GITHUB_TOKEN", "GITHUB_REPO", "REPO_ROOT", "ADMIN_DEV", "SEARCH_CONSOLE_EMAIL", "SEARCH_CONSOLE_KEY"]) {
      delete process.env[name];
    }
    Object.assign(process.env, {
      ANALYTICS_ENABLED: "1", ANALYTICS_STORE_ORIGIN: origin, GOATCOUNTER_ORIGIN: `https://${host}`,
      GOATCOUNTER_COUNT_TOKEN: token("count"), GOATCOUNTER_STATS_TOKEN: token("stats"),
      GOOGLE_CLIENT_ID: "fixture", ADMIN_EMAILS: "admin@example.invalid",
    });
    const socket = createServer();
    socket.listen(0, loopback);
    await once(socket, "listening");
    const { port } = socket.address();
    socket.close();
    await once(socket, "close");
    server = spawn(resolve(binary), ["serve", ...dbArg, "-listen", `${loopback}:${port}`,
      "-tls", "http", "-store-every", "1", "-smtp", "stdout"], { cwd, env, stdio: "ignore" });
    const url = `https://${host}/api/v0/count`;
    for (let i = 0; ; i++) {
      try {
        const res = await transport(port, url, { method: "POST", signal: AbortSignal.timeout(1000) });
        assert.equal(res.status, 401);
        break;
      } catch (err) {
        if (err.code !== "ECONNREFUSED" || i >= 50 || server.exitCode !== null) throw err;
        await delay(100);
      }
    }
    t.mock.method(globalThis, "fetch", (url, options) => transport(port, url, options));
    t.mock.method(OAuth2Client.prototype, "verifyIdToken", async ({ idToken }) => ({
      getPayload: () => ({ email_verified: idToken === "fixture", email: "admin@example.invalid" }),
    }));
    const report = async token => getAnalytics({
      headers: new Headers({ "X-Admin-Token": token }), query: new URLSearchParams("days=7"),
    });
    assert.equal((await report("denied")).status, 403);
    assert.equal(fetch.mock.callCount(), 0);

    const events = ["page search", "page search", "cart-add", "cart-add", "cart-send", "whatsapp", "phone"];
    const results = await Promise.all(events.map(body => countActivity({
      headers: new Headers({ origin, "Content-Type": "text/plain" }), query: new URLSearchParams(),
      text: async () => body,
    })));
    assert.deepEqual(results.map(r => r.status), events.map(() => 202));
    const range = period(7);
    const start = Date.parse(range.start), end = Date.parse(range.end);
    const boundary = await transport(port, url, {
      method: "POST", signal: AbortSignal.timeout(3000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.GOATCOUNTER_COUNT_TOKEN}` },
      body: JSON.stringify({ no_sessions: true, filter: [], hits: [start - 1000, start, end - 999].map(ms => ({
        event: true, path: "direct", created_at: new Date(ms).toISOString(),
      })) }),
    });
    assert.equal(boundary.status, 202);
    const total = () => db.prepare("SELECT coalesce(sum(total),0) AS n FROM hit_counts").get().n;
    for (let i = 0; i < 50 && total() < 12; i++) await delay(100);
    assert.equal(total(), 12);
    assert.equal(db.prepare("SELECT count(*) AS n FROM hits").get().n, 0);
    assert.equal(db.prepare("SELECT json_extract(settings,'$.collect') AS flags FROM sites").get().flags, 1);
    const today = JSON.parse((await report("fixture")).body);
    assert.equal(today.status, "ready");
    assert.deepEqual(today.daily, [1, 0, 0, 0, 0, 0, 1]);
    assert.equal(today.totals.views, 0);
    // Advance the report clock only, so today's real count requests are now
    // included without changing their payload or the provider's clock.
    t.mock.timers.enable({ apis: ["Date"], now: end + 36 * 3600000 });
    const tomorrow = JSON.parse((await report("fixture")).body);
    assert.equal(tomorrow.status, "ready");
    assert.deepEqual(tomorrow.daily, [0, 0, 0, 0, 0, 1, 2]);
    assert.deepEqual(tomorrow.totals, {
      entries: 3, views: 2, products: 0, adds: 2, sends: 1, returns: 0, whatsapp: 2, phone: 1,
    });
  });
