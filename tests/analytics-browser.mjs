// Run on the local static export. Chrome is offline; even public-host links
// and popup navigations resolve to local files or synthetic responses only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { chromium } from "playwright-core";
import { aggregate, period } from "../api/src/lib/analytics.mjs";

const store = JSON.parse(await readFile("src/data/site.json", "utf8")).deployUrl;
const local = "http://localhost:8787";
const preview = "https://preview.example.invalid";
const api = "https://analytics.example.invalid";
const disabled = process.env.ANALYTICS_TEST_DISABLED === "1";
const out = resolve("out");
const read = async file => JSON.parse(await readFile(`src/data/${file}.json`, "utf8"));
const products = await read("products");
const categories = await read("categories");
const product = products.find(p => p.inStock && p.price > 0 && p.categoryIds.length);
const category = categories.find(c => c.id === product.categoryIds[0]);
const rank = items => new Map(items.map(item => [item.id, item]));
const hit = (path, count) => ({ path, count, event: true });
const report = days => {
  const { dates } = period(days, new Date("2026-12-24T12:00Z"));
  const sources = ["search", "direct", "social", "other"].map((name, i) => {
    const stats = dates.map((day, index) => {
      const visits = [6, 4, 3, 2][i] + (i === 0 ? [-2, 1, -3, 5, -1, 3, -3][index % 7] : 0);
      return { day, hourly: Array(24).fill(0).fill(visits, 10, 11) };
    });
    return { ...hit(name, stats.reduce((sum, row) => sum + row.hourly[10], 0)), stats };
  });
  const traffic = aggregate([
    ...sources, hit("page", days * 30),
    ...products.filter(p => p.inStock && p.price > 0).slice(0, 4).map((p, i) => hit(`product-${p.id}`, 42 - i)),
    hit(`category-${category.id}`, 24), hit("cart-add", 25), hit("cart-return", 10),
    hit("cart-send", 7), hit("whatsapp", 11), hit("phone", 5),
  ], dates, { product: rank(products), category: rank(categories) });
  return { status: "ready", dates, ...traffic,
    search: { status: "ready", rows: [{ term: "מיקסר", impressions: 120, clicks: 9 }] } };
};

async function fixture(t) {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, serviceWorkers: "block", reducedMotion: "reduce" });
  const events = [], errors = [];
  const state = { report, events, searchRequests: 0 };
  context.on("page", p => p.on("pageerror", error => errors.push(error.message)));
  await context.route("**/*", async route => {
    const req = route.request();
    const { origin, pathname, searchParams } = new URL(req.url());
    if (origin === "https://search.google.com") state.searchRequests++;
    if (pathname === "/api/analytics-count") {
      events.push({ origin, body: req.postData(), ref: req.headers().referer, method: req.method() });
      return route.fulfill({ status: 202, headers: { "Access-Control-Allow-Origin": store } });
    }
    if (![store, local, preview].includes(origin)) return route.abort();
    if (pathname === "/api/analytics") {
      const data = await state.report(Number(searchParams.get("days")));
      return route.fulfill(data ? { json: data } : { status: 503, json: { error: "Unavailable" } });
    }
    if (pathname === "/api/products") return route.fulfill({ json: { products } });
    if (pathname === "/api/categories") return route.fulfill({ json: categories });
    if (pathname === "/api/homepage") return route.fulfill({ json: await read("homepage") });
    const file = resolve(out, `.${decodeURIComponent(pathname)}`, pathname.endsWith("/") ? "index.html" : "");
    if (!file.startsWith(out + sep)) return route.abort();
    try {
      await route.fulfill({ path: file, ...(file.endsWith(".txt") && { contentType: "text/x-component" }) });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await route.fulfill({ status: 404, body: "Not found" });
    }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  t.after(() => assert.deepEqual(errors, []));
  return { page, state };
}

const tab = page => page.getByRole("button", { name: "סטטיסטיקה" });
const choose = (page, name) => page.getByRole("radio", { name, exact: true }).check();
const entries = (page, n) => page.getByRole("region", { name: "תנועה בחנות ויצירת קשר" })
  .getByText(n, { exact: true }).waitFor();
const screenshot = async (page, name) => {
  if (!process.env.ANALYTICS_EVIDENCE) return;
  const label = await page.addStyleTag({ content: `main h1::after {
    content:"דוגמה · נתונים מלאכותיים"; background:#fff3d3; color:#744c0b;
    padding:3px 6px; margin-inline-start:8px; font-size:12px; border-radius:5px; white-space:nowrap;
  }` });
  await page.screenshot({
    path: resolve(process.env.ANALYTICS_EVIDENCE, `synthetic-${name}.png`), fullPage: true,
  });
  await label.evaluate(el => el.remove());
};

test("RTL report periods, ranking switch, mobile fit and native new-tab catalog links", async t => {
  const { page, state } = await fixture(t);
  await page.goto(`${local}/admin/`);
  await tab(page).click();
  await entries(page, "105");
  await page.getByText("7.5%").waitFor();
  assert.equal(await page.locator("main ol li").count(), 7);
  const link = page.getByRole("link", { name: product.name }).first();
  assert.equal(await link.getAttribute("href"), `${store}/product/${product.id}/#staff`);
  assert.equal(await link.getAttribute("target"), "_blank");
  assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
  assert.match(await link.getAttribute("aria-describedby"), /newtab/);
  await screenshot(page, "desktop");
  const [popup] = await Promise.all([page.waitForEvent("popup"), link.click()]);
  await popup.getByRole("heading", { level: 1, name: product.name }).waitFor();
  await popup.locator('header a[href="/cart/"]').click();
  await popup.waitForURL(`${store}/cart/`);
  await popup.close();
  await choose(page, "30 ימים");
  await entries(page, "449");
  assert.equal(await page.locator("main ol li").count(), 6);
  await choose(page, "90 ימים");
  await entries(page, "1,353");
  await page.getByText(/בכל 15 ימים/).waitFor();
  await choose(page, "קטגוריות");
  assert.equal(await page.getByRole("link", { name: category.name }).getAttribute("href"), `${store}/category/${category.id}/#staff`);
  await choose(page, "מוצרים");
  await choose(page, "7 ימים");
  await link.waitFor();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 840 });
    assert.ok(await page.locator("main").evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.ok((await link.boundingBox()).height >= 44);
    if (width === 390) await screenshot(page, "mobile");
  }
  assert.deepEqual(state.events, []);
});

test("loading, disabled, empty, partial, retry and out-of-order responses are distinct", async t => {
  const { page, state } = await fixture(t);
  let release;
  state.report = () => new Promise(resolve => { release = resolve; });
  await page.goto(`${local}/admin/`);
  await tab(page).click();
  await page.getByText(/טוען נתוני פעילות/).waitFor();
  state.report = () => ({ status: "disabled" });
  await choose(page, "30 ימים");
  await page.getByText(/מדידת הפעילות בחנות אינה מופעלת/).waitFor();
  release(report(7));
  const searchLink = page.getByRole("link", { name: /דוח ביצועי העמודים בגוגל.*בכרטיסייה חדשה/ });
  assert.equal(await searchLink.count(), 1);
  assert.equal(await searchLink.getAttribute("href"),
    `https://search.google.com/search-console/performance/search-analytics?resource_id=${encodeURIComponent(`${store}/`)}&breakdown=page`);
  assert.equal(await searchLink.getAttribute("target"), "_blank");
  assert.equal(await searchLink.getAttribute("rel"), "noopener noreferrer");
  await page.getByText(/נתוני החיפוש אינם מיובאים אוטומטית/).waitFor();
  await page.getByText(/חשבון גוגל מורשה/).waitFor();
  assert.equal(await page.getByText(/נדרש אימות בעלות/).count(), 0);
  state.report = days => ({ ...report(days), status: "empty", search: { status: "error" } });
  await choose(page, "7 ימים");
  await page.getByText(/לא נרשמה פעילות/).waitFor();
  await page.getByText(/לא ניתן לטעון את נתוני החיפוש/).waitFor();
  await searchLink.waitFor();
  state.report = days => ({ ...report(days), status: "partial" });
  await choose(page, "90 ימים");
  await page.getByText(/נתונים חלקיים/).waitFor();
  assert.equal(await page.locator("main ol").count(), 0);
  state.report = () => null;
  await choose(page, "7 ימים");
  await page.getByRole("alert").waitFor();
  await searchLink.waitFor();
  state.report = report;
  await page.getByRole("button", { name: "נסו שוב" }).click();
  await entries(page, "105");
  await searchLink.waitFor();
  assert.equal(state.searchRequests, 0);
});

test("storefront export without an approved target makes no measurement calls", { skip: !disabled }, async t => {
  const { page, state } = await fixture(t);
  await page.goto(`${store}/product/${product.id}/`);
  await page.getByRole("button", { name: /הוספה לסל/ }).first().click();
  await page.locator('header a[href="/cart/"]').click();
  await page.locator("[data-cart-send]").waitFor();
  assert.deepEqual(state.events, []);
});

test("only public storefront navigations count; query, reload, sharing and cart state stay separate", { skip: disabled }, async t => {
  const { page, state } = await fixture(t);
  const path = `/product/${product.id}/`;
  for (const host of [local, preview]) {
    await page.goto(host + path);
    await page.getByRole("heading", { level: 1, name: product.name }).waitFor();
  }
  assert.deepEqual(state.events, []);
  // Prevent OS phone handlers and messaging popups; still use real UI clicks.
  await page.addInitScript(() => {
    window.open = () => null;
    document.addEventListener("click", event => {
      if (event.target.closest('a[href^="tel:"], a[href^="https://wa.me/"]')) event.preventDefault();
    });
  });
  async function observed(action) {
    const sent = page.waitForResponse(`${api}/api/analytics-count`);
    await action();
    return (await sent).request().postData();
  }
  assert.equal(await observed(() => page.goto(`${store}${path}?q=private`, { referer: "https://www.google.co.il/private" })),
    `product-${product.id} search`);
  assert.equal(await observed(() => page.reload()), `product-${product.id}`);
  await page.getByRole("button", { name: "שיתוף בוואטסאפ" }).first().click();
  assert.equal(await observed(() => page.locator('header a[href^="tel:"]').first().click()), "phone");
  assert.equal(await observed(() => page.locator('header a[href^="https://wa.me/"]').first().click()), "whatsapp");
  assert.equal(await observed(() => page.getByRole("button", { name: /הוספה לסל/ }).first().click()), "cart-add");
  const cart = () => page.locator('header a[href="/cart/"]').click();
  assert.equal(await observed(cart), "page");
  const back = () => page.locator(`main a[href="${path}"]`).first().click();
  assert.equal(await observed(back), `product-${product.id} cart-return`);
  assert.equal(await observed(cart), "page");
  assert.equal(await observed(() => page.locator("[data-cart-send]").click()), "cart-send");
  assert.equal(await observed(back), `product-${product.id}`);
  assert.equal(await observed(() => page.locator(`main a[href="/category/${category.id}/"]`).first().click()), `category-${category.id}`);
  assert.equal(state.events.length, 11);
  assert.ok(state.events.every(e => e.origin === api && e.method === "POST" && !e.ref && !e.body.includes("private")));
});

test("lighting counts rendered products once per change, not missing IDs or query text", { skip: disabled }, async t => {
  const { page, state } = await fixture(t);
  const [first, second] = JSON.parse(await readFile("public/lighting/cat-5.json", "utf8"));
  await page.goto(`${store}/lighting/p/?c=5&id=0`);
  await page.getByRole("heading", { name: "המוצר לא נמצא" }).waitFor();
  assert.deepEqual(state.events, []);
  async function navigate(id, extra = "") {
    await page.evaluate(path => history.pushState(null, "", path), `/lighting/p/?c=5&id=${id}${extra}`);
  }
  for (const item of [first, second]) {
    const sent = page.waitForResponse(`${api}/api/analytics-count`);
    await navigate(item.id);
    await page.getByRole("heading", { level: 1, name: item.name }).waitFor();
    await sent;
    await navigate(item.id, "&q=private");
  }
  await navigate(0);
  await page.getByRole("heading", { name: "המוצר לא נמצא" }).waitFor();
  assert.deepEqual(state.events.map(e => e.body), ["lighting-product direct", "lighting-product"]);
});
