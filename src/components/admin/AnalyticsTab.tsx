"use client";

import { useEffect, useState } from "react";
import { site } from "@/lib/data";
import { apiGet } from "./lib";
import styles from "./AnalyticsTab.module.css";

type Rank = { id: number; name: string; model: string; count: number };
type Search = { status: "disabled" | "empty" | "error" } | {
  status: "ready";
  rows: { term: string; clicks: number; impressions: number }[];
};
const channels = { search: "מנועי חיפוש", direct: "ישיר או לא ידוע", social: "רשתות חברתיות", other: "אתרים אחרים" };
type Traffic = {
  totals: Record<"entries" | "views" | "products" | "phone" | "whatsapp" | "adds" | "returns" | "sends", number>;
  daily: number[];
  channels: Record<keyof typeof channels, number>;
  ranks: Record<"product" | "category", Rank[]>;
};
type Report = { status: "disabled" } | ({ dates: string[]; search: Search } &
  ({ status: "empty" | "partial" | "error" } | ({ status: "ready" } & Traffic)));

const format = new Intl.NumberFormat("he-IL").format;
const shortDate = new Intl.DateTimeFormat("he-IL", { day: "numeric", month: "numeric", timeZone: "UTC" });
const longDate = new Intl.DateTimeFormat("he-IL", { dateStyle: "long", timeZone: "UTC" });

function Bars({ rows }: { rows: [string, number][] }) {
  const max = Math.max(1, ...rows.map(([, n]) => n));
  return (
    <ul className={styles.bars}>
      {rows.map(([label, n]) => (
        <li key={label}>
          <span>{label}</span>
          <span aria-hidden="true"><i style={{ width: `${100 * n / max}%` }} /></span>
          <strong>{format(n)}</strong>
        </li>
      ))}
    </ul>
  );
}

function Trend({ daily, dates }: { daily: number[]; dates: string[] }) {
  const size = daily.length === 7 ? 1 : daily.length / 6;
  const buckets = dates.filter((_, i) => i % size === 0).map((date, i) => ({
    date, total: daily.slice(i * size, (i + 1) * size).reduce((sum, n) => sum + n, 0),
  }));
  const max = Math.max(1, ...buckets.map(b => b.total));
  return (
    <>
      <h3>{size === 1 ? "כניסות לפי יום" : `כניסות בכל ${size} ימים, לפי תאריך התחלה`}</h3>
      <ol className={styles.trend}>
        {buckets.map(({ date, total }) => (
          <li key={date}>
            <bdi>{format(total)}</bdi>
            <i style={{ height: `${73 * total / max}px` }} />
            <bdi dir="ltr">{shortDate.format(new Date(date))}</bdi>
          </li>
        ))}
      </ol>
    </>
  );
}

function Rankings({ ranks }: { ranks: Traffic["ranks"] }) {
  const [kind, setKind] = useState<keyof typeof ranks>("product");
  return (
    <section className={`${styles.panel} ${styles.content}`} aria-label="העמודים הנצפים ביותר">
      <div className={styles.row}>
        <fieldset className={styles.toggle} aria-label="דירוג צפיות">
          {(["product", "category"] as const).map(option => (
            <label key={option}>
              <input type="radio" name="ranking" checked={kind === option} onChange={() => setKind(option)} />
              <span>{option === "product" ? "מוצרים" : "קטגוריות"}</span>
            </label>
          ))}
        </fieldset>
        <small>צפיות בעמוד</small>
      </div>
      {ranks[kind].length ? (
        <>
          <ul className={styles.ranking}>
            {ranks[kind].map(({ id, name, model, count }) => (
              <li className={styles.row} key={id}>
                <a href={`${site.deployUrl}/${kind}/${id}/#staff`} target="_blank" rel="noopener noreferrer" aria-describedby="newtab">
                  <span><bdi>{name}</bdi> <span aria-hidden="true">↗</span></span>
                  {model && !name.includes(model) && <small dir="ltr">{model}</small>}
                </a>
                <strong>{format(count)}</strong>
              </li>
            ))}
          </ul>
          <p id="newtab">לחיצה על שם תפתח את העמוד בחנות בכרטיסייה חדשה.</p>
        </>
      ) : <p>אין צפיות להצגה בקטלוג הפעיל בתקופה זו.</p>}
      <small>הדירוג כולל את הקטלוג הראשי הפעיל בלבד. צפיות בתאורה נכללות בסיכום הכללי.</small>
    </section>
  );
}

function Overview({ report }: { report: Traffic & { dates: string[] } }) {
  const { totals, daily, dates, ranks } = report;
  const sources: [string, number][] = (Object.keys(channels) as (keyof typeof channels)[])
    .map(key => [channels[key], report.channels[key]]);
  return (
    <>
      <section className={`${styles.panel} ${styles.summary}`} aria-label="תנועה בחנות ויצירת קשר">
        <div>
          <div className={styles.totals}>
            <div>כניסות לחנות<strong>{format(totals.entries)}</strong></div>
            <div>צפיות בעמודים<strong>{format(totals.views)}</strong></div>
            <div>צפיות במוצרים<strong>{format(totals.products)}</strong></div>
          </div>
          <Trend dates={dates} daily={daily} />
        </div>
        <div className={styles.contact}>
          <h2>לחיצות ליצירת קשר</h2>
          <ul>
            <li className={styles.row}><span>וואטסאפ</span><strong>{format(totals.whatsapp)}</strong></li>
            <li className={styles.row}><span>טלפון</span><strong>{format(totals.phone)}</strong></li>
          </ul>
          <p>כולל לחיצות לשליחת הסל לחנות, ללא שיתוף מוצר עם חברים. לחיצה לא מעידה שהתקיימה שיחה או שהושלמה הזמנה.</p>
        </div>
      </section>
      <section className={`${styles.panel} ${styles.cart}`}>
        <div className={styles.row}><h2>פעילות בסל הקניות</h2><small>כל פעולה נספרת בנפרד</small></div>
        <Bars rows={[["הוספות לסל", totals.adds], ["חזרות מהסל לחנות", totals.returns], ["לחיצות לשליחת הסל", totals.sends]]} />
        <p>חזרה נספרת במעבר מסל שאינו ריק לעמוד אחר בחנות בלי לחיצה על שליחה באותו מסך. ייתכן שחזרו לסל אחר כך. סגירת הדפדפן לא נספרת.</p>
      </section>
      <div className={styles.pair}>
        <section className={`${styles.panel} ${styles.origin}`}>
          <div className={styles.row}><h2>מאיפה הגיעו לחנות?</h2><small>כניסות</small></div>
          <Bars rows={sources.sort((a, b) => b[1] - a[1])} />
          <p>כניסות הן אומדן לפתיחות מקישור חיצוני או ממקור לא ידוע, ולא מספר אנשים. אותו אדם יכול להיכנס כמה פעמים.</p>
        </section>
        <Rankings ranks={ranks} />
      </div>
    </>
  );
}

function SearchReport({ search }: { search?: Search }) {
  const property = encodeURIComponent(`${site.deployUrl.replace(/\/+$/, "")}/`);
  return (
    <section className={styles.panel}>
      <h2>חיפושים בגוגל</h2>
      {search?.status === "disabled" && <p>נתוני החיפוש אינם מיובאים אוטומטית למערכת הניהול.</p>}
      {search?.status === "empty" && <p>אין מספיק נתוני חיפוש להצגה בתקופה זו.</p>}
      {search?.status === "error" && <p role="alert">לא ניתן לטעון את נתוני החיפוש כעת.</p>}
      {search?.status === "ready" && <>
        <small>ביטויים מובילים לפי שעון החוף המערבי בארצות הברית. הנתונים עשויים להתעדכן באיחור.</small>
        <table>
          <thead><tr><th>מה חיפשו</th><th>חשיפות</th><th>לחיצות</th><th>שיעור לחיצות</th></tr></thead>
          <tbody>{search.rows.map(({ term, impressions, clicks }) => (
            <tr key={term}><td><bdi>{term}</bdi></td><td>{format(impressions)}</td><td>{format(clicks)}</td>
              <td><bdi dir="ltr">{(100 * clicks / impressions).toFixed(1)}%</bdi></td></tr>
          ))}</tbody>
        </table>
      </>}
      <div className="mt-2 flex flex-wrap items-center gap-x-3">
        <a
          href={`https://search.google.com/search-console/performance/search-analytics?resource_id=${property}&breakdown=page`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center font-bold text-brand-blue underline underline-offset-4"
        >
          דוח ביצועי העמודים בגוגל <span aria-hidden="true">↗</span>
          <span className="sr-only">נפתח בכרטיסייה חדשה</span>
        </a>
        <small>לצפייה נדרש חשבון גוגל מורשה.</small>
      </div>
    </section>
  );
}

export default function AnalyticsTab() {
  const [days, setDays] = useState(7);
  const [attempt, setAttempt] = useState(0);
  const [report, setReport] = useState<Report | "failed" | null>(null);
  useEffect(() => {
    let active = true;
    apiGet<Report>(`/api/analytics?days=${days}`).then(data => {
      if (active) setReport(data);
    }).catch(() => { if (active) setReport("failed"); });
    return () => { active = false; };
  }, [days, attempt]);
  const result = report && report !== "failed" && report.status !== "disabled" ? report : null;
  return (
    <div className={styles.report}>
      <div className={`${styles.row} ${styles.intro}`}>
        <div>
          <h1>פעילות בחנות</h1>
          {result && <p>{longDate.formatRange(new Date(result.dates[0]), new Date(result.dates[days - 1]))}, לפי שעון ישראל</p>}
        </div>
        <fieldset className={styles.dates} aria-label="תקופת הדוח">
          {[7, 30, 90].map(n => (
            <label key={n}>
              <input type="radio" name="period" checked={days === n} onChange={() => { setReport(null); setDays(n); }} />
              <span>{n} ימים</span>
            </label>
          ))}
        </fieldset>
      </div>
      {!report && <p className={styles.panel} role="status">טוען נתוני פעילות…</p>}
      {report && report !== "failed" && report.status === "disabled" &&
        <p className={styles.panel} role="status">מדידת הפעילות בחנות אינה מופעלת. הספירה תתחיל רק לאחר חיבור והפעלה.</p>}
      {result?.status === "empty" && <p className={styles.panel} role="status">לא נרשמה פעילות בימים המלאים שנבחרו.</p>}
      {result?.status === "partial" && <p className={styles.panel} role="status">התקבלו נתונים חלקיים בלבד. בחרו תקופה קצרה יותר כדי לראות סיכום מלא.</p>}
      {(report === "failed" || result?.status === "error") && (
        <div className={styles.panel} role="alert">
          לא ניתן לטעון את נתוני הפעילות.{" "}
          <button className="font-bold text-brand-blue underline" onClick={() => { setReport(null); setAttempt(n => n + 1); }}>נסו שוב</button>
        </div>
      )}
      {result?.status === "ready" && <Overview report={result} />}
      {report && <SearchReport search={report === "failed" ? undefined : report.status === "disabled" ? report : report.search} />}
    </div>
  );
}
