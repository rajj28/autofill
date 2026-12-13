"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-renders the page while a background scan is running. Mount it only then. */
export function AutoRefresh() {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [router]);
  return null;
}
