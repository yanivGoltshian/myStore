import { JWT } from "google-auth-library";

export async function readSearch(store, dates) {
  const { SEARCH_CONSOLE_EMAIL: email, SEARCH_CONSOLE_KEY: key } = process.env;
  if (!email && !key) return { status: "disabled" };
  if (!email || !key) return { status: "error" };
  const client = new JWT({
    email, key: key.replace(/\\n/g, "\n"),
    scopes: ["https://www.googleapis.com/auth/webmasters.readonly"],
  });
  const site = encodeURIComponent(`${store}/`);
  const { data } = await client.request({
    url: `https://www.googleapis.com/webmasters/v3/sites/${site}/searchAnalytics/query`,
    method: "POST", timeout: 5000, retry: false,
    data: { startDate: dates[0], endDate: dates.at(-1), dimensions: ["query"], rowLimit: 20 },
  });
  return searchTerms(data);
}

export function searchTerms(data) {
  if (!data.responseAggregationType && !Array.isArray(data.rows)) throw new Error("Invalid search data");
  const rows = [];
  for (const { keys, clicks, impressions } of data.rows ?? []) {
    const term = keys?.[0];
    if (!Number.isSafeInteger(clicks) || !Number.isSafeInteger(impressions) ||
        clicks < 0 || clicks > impressions || typeof term !== "string") throw new Error("Invalid search row");
    if (impressions < 10 || !/^[\p{L}\p{N} '"״׳-]{1,60}$/u.test(term) || /\d{7}/.test(term.replace(/\D/g, ""))) continue;
    rows.push({ term, clicks, impressions });
    if (rows.length === 5) break;
  }
  return rows.length ? { status: "ready", rows } : { status: "empty" };
}
