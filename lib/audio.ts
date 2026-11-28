"use client";

import { requestNotificationPermission } from "@/lib/notifications";

let sharedCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AC =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  if (!AC) return null;
  if (!sharedCtx) sharedCtx = new AC();
  return sharedCtx;
}

/**
 * Create and resume the one shared AudioContext from inside a user gesture.
 * Browsers only allow resume() with user activation, so the workout-start tap
 * primes this context; the set-complete beep then uses the same running one.
 */
export function primeAudio(): AudioContext | null {
  const ctx = getCtx();
  if (!ctx) return null;
  if (ctx.state === "suspended") {
    void ctx.resume().catch((err: unknown) => {
      console.warn("[audio] resume failed while priming", err);
    });
  }
  return ctx;
}

/** Short Web Audio beep alarm (no external assets). */
export async function playBeep(times = 3): Promise<void> {
  const ctx = getCtx();
  if (!ctx) return;
  if (ctx.state !== "running") {
    try {
      await ctx.resume();
    } catch (err) {
      console.warn("[audio] beep skipped: context is", ctx.state, err);
      return;
    }
  }

  const now = ctx.currentTime;
  for (let i = 0; i < times; i++) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, now + i * 0.35);
    gain.gain.exponentialRampToValueAtTime(0.35, now + i * 0.35 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.35 + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + i * 0.35);
    osc.stop(now + i * 0.35 + 0.28);
  }
}

export async function notifySetComplete(title: string, body: string): Promise<void> {
  await playBeep(3);
  if (typeof window === "undefined" || !("Notification" in window)) return;
  try {
    // A set-complete timer callback has no user gesture, so the raw
    // Notification.requestPermission() call here would be ignored.
    // Route through the gesture-aware helper from lib/notifications.
    const permission = await requestNotificationPermission();
    if (permission === "granted") {
      new Notification(title, { body, icon: "/icons/icon-192.png" });
    }
  } catch {
    /* notifications optional */
  }
}
