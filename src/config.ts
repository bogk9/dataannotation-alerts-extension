export const API_BASE_URL = import.meta.env?.VITE_API_BASE_URL || "https://api.da-alerts.com";
export const WEB_APP_URL = import.meta.env?.VITE_WEB_APP_URL || "https://da-alerts.vercel.app";
export const DEFAULT_BEEP_SOUND = "chime";
export const DEFAULT_REAPPEAR_MIN_GONE_MS = 15 * 60_000;
export const STORAGE_KEYS = { EXTENSION_ID: "extensionInstallId" } as const;
