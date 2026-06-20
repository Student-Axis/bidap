"use client";

const DEVELOPER_MODE_KEY = "bidap:settings:developerMode";

export function getDeveloperMode() {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(DEVELOPER_MODE_KEY) === "true";
}

export function setDeveloperMode(enabled: boolean) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(DEVELOPER_MODE_KEY, enabled ? "true" : "false");
}
