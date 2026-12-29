"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

declare global {
  interface Window {
    Nativine?: { isApp?: boolean; promptForPushNotifications?: () => void | Promise<void> };
    setDeviceToken?: (token: string) => void;
  }
}

const TOKEN_KEY = "qeixova:native-push-token";

export default function NativePushRegistration() {
  const pathname = usePathname();

  useEffect(() => {
    let active = true;
    const register = async (token: string) => {
      if (!token || token.length > 4096) return;
      try { window.localStorage.setItem(TOKEN_KEY, token); } catch { /* Storage can be disabled. */ }
      if (!active) return;
      await fetch("/api/push/native-device", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      }).catch(() => undefined);
    };

    window.setDeviceToken = (token) => { void register(token); };
    try {
      const savedToken = window.localStorage.getItem(TOKEN_KEY);
      if (savedToken) void register(savedToken);
    } catch { /* Storage can be disabled. */ }

    let prompted = false;
    const checkNativeBridge = () => {
      if (!window.Nativine?.isApp) return;
      if (pathname === "/") {
        window.location.replace("/app-start");
        return;
      }
      if (prompted || !window.Nativine.promptForPushNotifications) return;
      prompted = true;
      void Promise.resolve(window.Nativine.promptForPushNotifications()).catch(() => undefined);
    };
    checkNativeBridge();
    const bridgeTimer = window.setInterval(checkNativeBridge, 100);
    const stopPolling = window.setTimeout(() => window.clearInterval(bridgeTimer), 15_000);
    return () => {
      active = false;
      window.clearInterval(bridgeTimer);
      window.clearTimeout(stopPolling);
    };
  }, [pathname]);

  return null;
}
