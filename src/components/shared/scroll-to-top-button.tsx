"use client";

import { ChevronUp } from "lucide-react";
import { useEffect, useState } from "react";

export function ScrollToTopButton() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const updateVisibility = () => setVisible(window.scrollY > 320);
    const frame = window.requestAnimationFrame(updateVisibility);

    window.addEventListener("scroll", updateVisibility, { passive: true });

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", updateVisibility);
    };
  }, []);

  return (
    <button
      type="button"
      aria-label="返回頂部"
      title="返回頂部"
      aria-hidden={!visible}
      tabIndex={visible ? 0 : -1}
      onClick={() => {
        const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
        window.scrollTo({ top: 0, behavior });
      }}
      className={`fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-[70] flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-slate-900/90 text-white shadow-lg backdrop-blur transition sm:right-6 ${
        visible
          ? "translate-y-0 opacity-100 hover:bg-slate-700"
          : "pointer-events-none translate-y-2 opacity-0"
      } focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sky-300/60`}
    >
      <ChevronUp className="h-5 w-5" aria-hidden />
    </button>
  );
}
