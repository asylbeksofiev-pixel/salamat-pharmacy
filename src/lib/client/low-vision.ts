"use client";
// Low-vision mode: a single preference kept in this browser's localStorage and mirrored as `data-low-vision="on"`
// on <html>, which the styles in globals.css key off. No personal data is stored.
// The inline script in components/site/LowVisionInit.tsx applies the attribute before the first paint; <LowVisionSync>
// re-applies it whenever React rebuilds <html> (e.g. when the language changes and the [locale] layout remounts).
import { useLayoutEffect, useSyncExternalStore } from "react";
import { LOW_VISION_ATTR, LOW_VISION_KEY } from "../low-vision";

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** In-memory source of truth once read; null until the first read on the client. */
let current: boolean | null = null;

function readStored(): boolean {
  if (document.documentElement.getAttribute(LOW_VISION_ATTR) === "on") return true;
  try {
    return window.localStorage.getItem(LOW_VISION_KEY) === "1";
  } catch {
    return false;
  }
}

function apply(on: boolean) {
  const root = document.documentElement;
  if (on) root.setAttribute(LOW_VISION_ATTR, "on");
  else root.removeAttribute(LOW_VISION_ATTR);
}

/** Turns the mode on or off for this page and remembers the choice (the page keeps working if storage is blocked). */
export function setLowVision(on: boolean) {
  current = on;
  apply(on);
  try {
    if (on) window.localStorage.setItem(LOW_VISION_KEY, "1");
    else window.localStorage.removeItem(LOW_VISION_KEY);
  } catch {
    /* storage blocked or full: the mode stays on for this tab only */
  }
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab changed the preference: follow it.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== null && e.key !== LOW_VISION_KEY) return;
    current = e.newValue === "1";
    apply(current);
    notify();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function getSnapshot(): boolean {
  if (current === null) current = readStored();
  return current;
}
const getServerSnapshot = () => false;

export function useLowVision(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** Renders nothing; keeps <html> in step with the saved choice after React re-creates the element. */
export function LowVisionSync() {
  useLayoutEffect(() => {
    apply(getSnapshot());
  }, []);
  return null;
}
