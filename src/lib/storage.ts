import { DEFAULT_BEEP_SOUND, DEFAULT_REAPPEAR_MIN_GONE_MS } from "../config.js";
export const DEFAULT_SETTINGS = {
  notificationsEnabled: true, beepEnabled: true, beepSound: DEFAULT_BEEP_SOUND,
  minHourlyRewardUsd: 0, rejectPayPerResponse: false, includeQualifications: true,
  reappearMinGoneMs: DEFAULT_REAPPEAR_MIN_GONE_MS, advancedKeywordFilterEnabled: false,
  advancedKeywordFilterKeywords: [] as string[],
};
export type Settings = typeof DEFAULT_SETTINGS;
export async function getSettings(): Promise<Settings> {
  return { ...DEFAULT_SETTINGS, ...await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) };
}
