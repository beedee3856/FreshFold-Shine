"use client";
import { useEffect } from "react";
import { api } from "./client";

const IDLE_TIMEOUT_MS = 5 * 60_000;
const LAST_ACTIVITY_KEY = "laundry-platform:last-activity";

export function recordSessionActivity() {
  try { localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now())); } catch { /* The in-page timeout still works. */ }
}

export function clearSessionActivity() {
  try { localStorage.removeItem(LAST_ACTIVITY_KEY); } catch { /* The server session is still revoked separately. */ }
}

export function SessionTimeout() {
  useEffect(() => {
    let lastActivity = 0;
    let lastBroadcast = 0;
    let timer: ReturnType<typeof setTimeout>;
    const sharedActivity = () => {
      try {
        const value = Number(localStorage.getItem(LAST_ACTIVITY_KEY));
        return Number.isFinite(value) ? value : 0;
      } catch {
        return 0;
      }
    };
    const signOut = () => {
      clearSessionActivity();
      const destination = `/login?next=${encodeURIComponent(location.pathname)}`;
      void api("auth/logout", "POST")
        .then(() => { location.href = destination; })
        .catch((error) => {
          console.error("Automatic sign-out failed", error);
          location.href = destination;
        });
    };
    const scheduleLogout = () => {
      clearTimeout(timer);
      const remaining = lastActivity + IDLE_TIMEOUT_MS - Date.now();
      timer = setTimeout(() => {
        const latestActivity = Math.max(lastActivity, sharedActivity());
        if (latestActivity + IDLE_TIMEOUT_MS > Date.now()) {
          lastActivity = latestActivity;
          scheduleLogout();
          return;
        }
        signOut();
      }, Math.max(0, remaining));
    };
    const markActivity = () => {
      lastActivity = Date.now();
      if (lastActivity - lastBroadcast >= 1000) {
        recordSessionActivity();
        lastBroadcast = lastActivity;
      }
      scheduleLogout();
    };
    const syncActivity = (event: StorageEvent) => {
      if (event.key !== LAST_ACTIVITY_KEY) return;
      if (event.newValue === null) {
        location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
        return;
      }
      const value = Number(event.newValue);
      if (Number.isFinite(value) && value > lastActivity) {
        lastActivity = value;
        scheduleLogout();
      }
    };
    const activityEvents = ["pointerdown", "pointermove", "keydown", "click", "scroll", "touchstart", "wheel"] as const;
    activityEvents.forEach((event) => window.addEventListener(event, markActivity, { passive: true }));
    window.addEventListener("storage", syncActivity);

    const previousActivity = sharedActivity();
    if (previousActivity && Date.now() - previousActivity >= IDLE_TIMEOUT_MS) {
      lastActivity = previousActivity;
      signOut();
    } else {
      lastActivity = previousActivity || Date.now();
      if (!previousActivity) {
        recordSessionActivity();
        lastBroadcast = lastActivity;
      } else {
        lastBroadcast = previousActivity;
      }
      scheduleLogout();
    }

    return () => {
      clearTimeout(timer);
      activityEvents.forEach((event) => window.removeEventListener(event, markActivity));
      window.removeEventListener("storage", syncActivity);
    };
  }, []);

  return null;
}
