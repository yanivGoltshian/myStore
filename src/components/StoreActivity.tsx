"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { useCart } from "@/lib/cart";
import { getCategory, getProduct, site, telLink, waLink } from "@/lib/data";

const storefront = site.deployUrl;
const admin = process.env.NEXT_PUBLIC_ANALYTICS_API_ORIGIN;

function pageEvent(path: string) {
  const product = /^\/product\/([1-9]\d{0,8})$/.exec(path);
  if (product && getProduct(Number(product[1]))) return `product-${product[1]}`;
  const category = /^\/category\/([1-9]\d{0,8})$/.exec(path);
  if (category && getCategory(Number(category[1])) && category[1] !== "9000") return `category-${category[1]}`;
  if (path === "/lighting/p") return "lighting-product";
  if (/^\/(?:about|accessibility|cart|contact|deals|faq|finder|lighting(?:\/c\/\d+)?|privacy|returns|search|terms|wishlist)?$/.test(path)) return "page";
  return null;
}

function entrySource() {
  const navigation = performance.getEntriesByType("navigation")[0];
  if (navigation && "type" in navigation && navigation.type !== "navigate") return null;
  if (!document.referrer) return "direct";
  const { hostname, origin } = new URL(document.referrer);
  if (origin === storefront || origin === admin) return null;
  if (/(^|\.)(google\.com|google\.co\.il|bing\.com|duckduckgo\.com|yahoo\.com)$/.test(hostname)) return "search";
  if (/(^|\.)(facebook\.com|instagram\.com|tiktok\.com|whatsapp\.com|x\.com|t\.co|youtube\.com)$/.test(hostname)) return "social";
  return "other";
}

function record(body: string) {
  void fetch(`${admin}/api/analytics-count`, {
    method: "POST", body, credentials: "omit", referrerPolicy: "no-referrer",
    keepalive: true, cache: "no-store", redirect: "error",
  }).then(response => {
    if (!response.ok) console.warn("Activity count unavailable", response.status);
  }).catch(() => console.warn("Activity count unavailable"));
}

export default function StoreActivity() {
  const path = usePathname().replace(/\/$/, "") || "/";
  const { count } = useCart();
  const previous = useRef("");
  const nonempty = useRef(false);
  const sent = useRef(false);
  const excluded = useRef(false);
  const pendingSource = useRef<string | null>(null);

  useEffect(() => {
    if (!admin || location.origin !== storefront ||
        location.hash === "#staff" || document.referrer.startsWith(`${admin}/`) ||
        path.startsWith("/admin") || navigator.doNotTrack === "1") excluded.current = true;
    if (excluded.current) return;

    const page = pageEvent(path);
    if (previous.current !== path) {
      const returned = previous.current === "/cart" && nonempty.current && !sent.current;
      pendingSource.current = previous.current ? (returned ? "cart-return" : null) : entrySource();
      if (page && page !== "lighting-product") viewed(page);
      previous.current = path;
      sent.current = false;
    }
    nonempty.current = count > 0;
    if (!page) return;

    function viewed(code: string) {
      record(pendingSource.current ? `${code} ${pendingSource.current}` : code);
      pendingSource.current = null;
    }
    function lighting() {
      if (page === "lighting-product") viewed(page);
    }
    function click(event: MouseEvent) {
      const link = event.target instanceof Element && event.target.closest("a");
      if (!link) return;
      if (link.href === telLink) record("phone");
      if (link.href === waLink || link.href.startsWith(`${waLink}?`)) {
        if (path === "/cart" && link.hasAttribute("data-cart-send")) {
          sent.current = true;
          record("cart-send");
        } else record("whatsapp");
      }
    }
    function added() { record("cart-add"); }
    document.addEventListener("click", click, true);
    window.addEventListener("hankin:cart-add", added);
    window.addEventListener("hankin:lighting-view", lighting);
    return () => {
      document.removeEventListener("click", click, true);
      window.removeEventListener("hankin:cart-add", added);
      window.removeEventListener("hankin:lighting-view", lighting);
    };
  }, [path, count]);
  return null;
}
