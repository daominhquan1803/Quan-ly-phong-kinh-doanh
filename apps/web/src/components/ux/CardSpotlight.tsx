"use client";

import { useEffect } from "react";

/** Một listener chung: ghi vị trí chuột vào --mx/--my của thẻ đang rê (CSS ở globals.css vẽ đèn rọi). */
export function CardSpotlight() {
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const move = (e: PointerEvent) => {
      const card = (e.target as Element | null)?.closest<HTMLElement>('.kpi-card, .relative[class*="rounded-2xl"][class*="backdrop-blur"]');
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${e.clientX - r.left}px`);
      card.style.setProperty("--my", `${e.clientY - r.top}px`);
    };
    document.addEventListener("pointermove", move, { passive: true });
    return () => document.removeEventListener("pointermove", move);
  }, []);
  return null;
}
