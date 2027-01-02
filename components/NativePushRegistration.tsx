"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

declare global {
  interface Window {
    Nativine?: {
      isApp?: boolean;
      promptForPushNotifications?: () => void | Promise<void>;
      onesignal?: {
        login?: (id: string) => void | Promise<void>;
        logout?: () => void | Promise<void>;
        setExternalUserId?: (id: string) => void | Promise<void>;
        removeExternalUserId?: () => void | Promise<void>;
      };
    };
    nativine?: {
      isApp?: boolean;
      promptForPushNotifications?: () => void | Promise<void>;
      onesignal?: {
        login?: (id: string) => void | Promise<void>;
        logout?: () => void | Promise<void>;
        setExternalUserId?: (id: string) => void | Promise<void>;
        removeExternalUserId?: () => void | Promise<void>;
      };
    };
    setDeviceToken?: (token: string) => void;
  }
}

const TOKEN_KEY = "qeixova:native-push-token";

async function getSignedInPushIdentity(): Promise<string | null | undefined> {
  const businessResponse = await fetch("/api/business/me", { credentials: "same-origin", cache: "no-store" }).catch(() => null);
  if (!businessResponse) return undefined;
  if (businessResponse.ok) {
    const data = await businessResponse.json().catch(() => ({}));
    const id = Number(data?.business?.id);
    return Number.isSafeInteger(id) && id > 0 ? `qeixova:business:${id}` : undefined;
  }
  if (businessResponse.status !== 401) return undefined;

  const contributorResponse = await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" }).catch(() => null);
  if (!contributorResponse) return undefined;
  if (contributorResponse.ok) {
    const data = await contributorResponse.json().catch(() => ({}));
    const id = Number(data?.user?.id);
    return Number.isSafeInteger(id) && id > 0 ? `qeixova:contributor:${id}` : undefined;
  }
  return contributorResponse.status === 401 ? null : undefined;
}

export default function NativePushRegistration() {
  const pathname = usePathname();
  const identifiedUser = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    let identityResolved = false;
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
    let identifying = false;
    const identifyNativeUser = async () => {
      const bridge = window.Nativine?.onesignal ?? window.nativine?.onesignal;
      if (!(window.Nativine?.isApp || window.nativine?.isApp) || (!bridge?.login && !bridge?.setExternalUserId) || identifying || identityResolved) return;
      identifying = true;
      try {
        const externalId = await getSignedInPushIdentity();
        if (externalId === undefined) return;
        if (externalId === identifiedUser.current) {
          identityResolved = true;
          return;
        }
        if (externalId) {
          if (bridge.login) await bridge.login(externalId);
          else await bridge.setExternalUserId?.(externalId);
        } else if (bridge.logout) await bridge.logout();
        else await bridge.removeExternalUserId?.();
        identifiedUser.current = externalId;
        identityResolved = true;
      } catch {
        // Keep the last known OneSignal identity if session lookup or the native bridge is temporarily unavailable.
      } finally {
        identifying = false;
      }
    };
    const checkNativeBridge = () => {
      if (!(window.Nativine?.isApp || window.nativine?.isApp)) return;
      if (pathname === "/") {
        window.location.replace("/app-start");
        return;
      }
      void identifyNativeUser();
      if (prompted) return;
      if (window.Nativine?.promptForPushNotifications) {
        prompted = true;
        void Promise.resolve(window.Nativine.promptForPushNotifications()).catch(() => undefined);
      } else if (window.nativine?.promptForPushNotifications) {
        prompted = true;
        void Promise.resolve(window.nativine.promptForPushNotifications()).catch(() => undefined);
      }
    };
    checkNativeBridge();
    const bridgeTimer = window.setInterval(checkNativeBridge, 100);
    const stopPolling = window.setTimeout(() => window.clearInterval(bridgeTimer), 15_000);
    const retryIdentification = () => {
      if (document.visibilityState === "visible") {
        identityResolved = false;
        checkNativeBridge();
      }
    };
    window.addEventListener("focus", retryIdentification);
    window.addEventListener("pageshow", retryIdentification);
    document.addEventListener("visibilitychange", retryIdentification);
    return () => {
      active = false;
      window.clearInterval(bridgeTimer);
      window.clearTimeout(stopPolling);
      window.removeEventListener("focus", retryIdentification);
      window.removeEventListener("pageshow", retryIdentification);
      document.removeEventListener("visibilitychange", retryIdentification);
    };
  }, [pathname]);

  return null;
}
