"use client";

import { useEffect, useState } from "react";

export const AMBASSADOR_ACTIVATED_EVENT = "qeixova:ambassador-activated";

export function useAmbassadorActive() {
  const [active, setActive] = useState(false);

  useEffect(() => {
    let mounted = true;
    const markActive = () => setActive(true);

    window.addEventListener(AMBASSADOR_ACTIVATED_EVENT, markActive);
    fetch("/api/ambassador")
      .then(async (response) => response.ok ? response.json() : null)
      .then((data) => {
        if (mounted) setActive(Boolean(data?.application));
      })
      .catch(() => {});

    return () => {
      mounted = false;
      window.removeEventListener(AMBASSADOR_ACTIVATED_EVENT, markActive);
    };
  }, []);

  return active;
}
