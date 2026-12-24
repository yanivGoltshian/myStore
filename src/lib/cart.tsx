"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type CartItem = {
  id: number;
  name: string;
  model: string;
  price: number;
  image: string;
  qty: number;
};

type CartContextValue = {
  items: CartItem[];
  count: number;
  total: number;
  couponCode: string | null;
  addItem: (item: Omit<CartItem, "qty">, qty?: number) => void;
  removeItem: (id: number) => void;
  setQty: (id: number, qty: number) => void;
  setCoupon: (code: string) => void;
  clearCoupon: () => void;
  clear: () => void;
};

const CartContext = createContext<CartContextValue | null>(null);
const STORAGE_KEY = "hankin-cart-v1";
const COUPON_KEY = "hankin-coupon-v1";

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [couponCode, setCouponCode] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setItems(parsed);
      }
    } catch {
      /* ignore corrupt storage */
    }
    try {
      const code = localStorage.getItem(COUPON_KEY);
      if (code) setCouponCode(code);
    } catch {
      /* ignore */
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      /* ignore quota errors */
    }
  }, [items, loaded]);

  useEffect(() => {
    if (!loaded) return;
    try {
      if (couponCode) localStorage.setItem(COUPON_KEY, couponCode);
      else localStorage.removeItem(COUPON_KEY);
    } catch {
      /* ignore */
    }
  }, [couponCode, loaded]);

  const addItem = useCallback((item: Omit<CartItem, "qty">, qty = 1) => {
    if (process.env.NEXT_PUBLIC_STORE_ANALYTICS === "1") {
      window.dispatchEvent(new Event("hankin:cart-add"));
    }
    setItems((prev) => {
      const idx = prev.findIndex((p) => p.id === item.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], qty: next[idx].qty + qty };
        return next;
      }
      return [...prev, { ...item, qty }];
    });
  }, []);

  const removeItem = useCallback((id: number) => {
    setItems((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const setQty = useCallback((id: number, qty: number) => {
    setItems((prev) =>
      prev.map((p) => (p.id === id ? { ...p, qty: Math.max(1, Math.floor(qty) || 1) } : p)),
    );
  }, []);

  const setCoupon = useCallback((code: string) => {
    setCouponCode(code.trim().toUpperCase() || null);
  }, []);

  const clearCoupon = useCallback(() => setCouponCode(null), []);

  const clear = useCallback(() => {
    setItems([]);
    setCouponCode(null);
  }, []);

  const count = useMemo(() => items.reduce((n, p) => n + p.qty, 0), [items]);
  const total = useMemo(() => items.reduce((s, p) => s + p.price * p.qty, 0), [items]);

  const value = useMemo(
    () => ({
      items,
      count,
      total,
      couponCode,
      addItem,
      removeItem,
      setQty,
      setCoupon,
      clearCoupon,
      clear,
    }),
    [items, count, total, couponCode, addItem, removeItem, setQty, setCoupon, clearCoupon, clear],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within a CartProvider");
  return ctx;
}
