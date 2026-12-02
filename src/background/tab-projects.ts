import type { StudyCacheEntry } from "../content/state-machine.js";

type TabView = { ids: string[]; sourceUpdatedAt: number; seenAt: number };
export type TabViews = Record<string, TabView>;
// More than one full 60–70 second dashboard reload cycle.
const TAB_VIEW_TTL_MS = 2 * 60_000;

export async function visibleAcrossTabs(
  views: TabViews, tabId: number, current: TabView, cache: Map<string, StudyCacheEntry>,
) {
  const { seenAt: now, sourceUpdatedAt } = current;
  for (const [id, view] of Object.entries(views)) {
    if (now - view.seenAt > TAB_VIEW_TTL_MS) delete views[id];
  }
  if (Object.keys(views).some(id => Number(id) !== tabId)) {
    const matches = chrome.runtime.getManifest().content_scripts![0]!.matches!;
    const tabs = await chrome.tabs.query({ url: matches });
    const open = new Set(tabs.filter(tab => !tab.discarded && !tab.frozen).map(tab => tab.id));
    for (const id of Object.keys(views)) if (!open.has(Number(id))) delete views[id];
  }
  if (views[tabId] && views[tabId].sourceUpdatedAt > sourceUpdatedAt) return null;
  views[tabId] = current;

  const newestPositive = new Map<string, number>();
  for (const view of Object.values(views)) {
    for (const id of view.ids) newestPositive.set(id, Math.max(newestPositive.get(id) ?? 0, view.sourceUpdatedAt));
  }
  for (const entry of cache.values()) {
    const positive = newestPositive.get(entry.id);
    if (entry.state === "ABSENT") {
      // Old HTML first reported after disappearance is not evidence of a return.
      if (positive !== undefined && positive < (entry.absentSince ?? 0)) newestPositive.delete(entry.id);
      continue;
    }
    // Let other live dashboards retain a project during a disagreement. Keep the
    // first newer negative observation for the cooldown if their data proves stale.
    if (sourceUpdatedAt > (positive ?? entry.lastSeenAt)) entry.firstMissingAt ??= sourceUpdatedAt;
    if (entry.firstMissingAt === undefined) continue;
    if (positive !== undefined && positive >= entry.firstMissingAt) {
      delete entry.firstMissingAt;
    } else if (positive === undefined || now - entry.firstMissingAt > TAB_VIEW_TTL_MS) {
      newestPositive.delete(entry.id);
    }
  }
  return newestPositive;
}
