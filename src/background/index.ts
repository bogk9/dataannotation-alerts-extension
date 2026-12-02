import { onDashboardNavigation, recoverOpenDashboards } from "./scanner-recovery.js";
import { getInstallation } from "./installation.js";
import { visibleAcrossTabs, type TabViews } from "./tab-projects.js";
import { API_BASE_URL } from "../config.js";
import { apiRequest, type Status } from "../lib/api.js";
import { getSettings } from "../lib/storage.js";
import { matchesProjectFilters, type ProjectInfo } from "../content/study-filters.js";
import { processPollTransition, markStudiesNotified, getVisibleUnnotifiedStudyIds, type StudyCacheEntry } from "../content/state-machine.js";

// The worker owns cache transitions, serializing scans from every tab.
let queue = Promise.resolve();
let creatingOffscreen: Promise<void> | undefined;
async function beep(sound: string) {
  try {
    if (!await chrome.offscreen.hasDocument()) {
      creatingOffscreen ??= chrome.offscreen.createDocument({
        url: "src/offscreen/offscreen.html",
        reasons: [chrome.offscreen.Reason.AUDIO_PLAYBACK],
        justification: "Play the selected DataAlert sound",
      }).catch(error => {
        creatingOffscreen = undefined;
        throw error;
      });
      await creatingOffscreen;
    }
    const response = await chrome.runtime.sendMessage({ type: "PLAY_BEEP", sound });
    if (response?.accepted !== true) throw new Error("Offscreen document did not acknowledge the sound");
  } catch (error) {
    // The phone push has already been accepted. Audio is independent of subsequent batches.
    console.warn("[DataAlert] Could not start alert sound", error);
  }
}

async function status(): Promise<Status> {
  const { extensionInstallId: extensionId } = await getInstallation();
  const { data } = await apiRequest<Status>("/api/status", { extensionId });
  if (typeof data?.isLinked !== "boolean") throw new Error("Status response missing device connection");
  return { isLinked: data.isLinked, setupStep: data.setupStep };
}

async function processScan(projects: ProjectInfo[], tabId: number, sourceUpdatedAt: number, now: number) {
  const current = await status();
  const settings = await getSettings();
  if (!current.isLinked || !settings.notificationsEnabled) return;
  const stored = await chrome.storage.local.get<{
    projectCache?: Record<string, StudyCacheEntry>; pendingReappeared?: string[]; projectTabViews?: TabViews;
  }>(["projectCache", "pendingReappeared", "projectTabViews"]);
  const cache = new Map<string, StudyCacheEntry>(Object.entries(stored.projectCache || {}));
  const views: TabViews = stored.projectTabViews ?? {};
  const visible = await visibleAcrossTabs(views, tabId, { ids: projects.map(p => p.id), sourceUpdatedAt, seenAt: now }, cache);
  if (!visible) return;
  const result = processPollTransition({ cache, scannedStudyIds: [...visible.keys()], sourceTimes: visible, now, cacheTtlMs: 30 * 86400_000, reappearMinGoneMs: settings.reappearMinGoneMs });
  const pending = new Set((Array.isArray(stored.pendingReappeared) ? stored.pendingReappeared : []).filter(id => cache.get(id)?.notifiedAt));
  result.reappearedStudyIds.forEach(id => pending.add(id));
  const eligible = projects.filter(project => visible.has(project.id) && matchesProjectFilters(project, settings));
  const newIds = new Set(getVisibleUnnotifiedStudyIds(cache, eligible.map(p => p.id)));
  const fresh = eligible.filter(p => newIds.has(p.id));
  const reappeared = eligible.filter(p => pending.has(p.id));
  // Save the transition before dispatch; unnotified and pending entries retry on the next scan.
  await chrome.storage.local.set({ projectCache: Object.fromEntries(cache), pendingReappeared: [...pending], projectTabViews: views });
  const { extensionInstallId: extensionId } = await getInstallation();
  async function dispatch(batch: ProjectInfo[], reappeared: boolean) {
    if (!batch.length) return;
    const endpoint = batch.length > 1 ? "/api/notify-summary" : "/api/notify-study";
    const topStudies = [...batch].sort((a,b) => (b.hourlyRateUsd ?? parseFloat(b.reward.replace(/[^\d.]/g,"")) ?? 0) - (a.hourlyRateUsd ?? parseFloat(a.reward.replace(/[^\d.]/g,"")) ?? 0)).slice(0,5);
    const body = batch.length > 1
      ? { extensionId, summary: { totalNew: batch.length, topStudies }, reappeared }
      : { extensionId, study: batch[0], reappeared };
    const response = await apiRequest<{ deduplicated?: boolean }>(endpoint, body);
    const deliveredIds = topStudies.map(project => project.id);
    markStudiesNotified(cache, deliveredIds, now);
    deliveredIds.forEach(id => pending.delete(id));
    await chrome.storage.local.set({ projectCache: Object.fromEntries(cache), pendingReappeared: [...pending] });
    // The linked phone or desktop receives the banner through web push.
    if (!response.data?.deduplicated && settings.beepEnabled) await beep(settings.beepSound);
  }
  await dispatch(fresh, false);
  await dispatch(reappeared, true);
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !message || typeof message !== "object") return;
  if (message.type === "PROJECT_SCAN" && sender.tab?.id !== undefined) {
    if (!Array.isArray(message.projects)) {
      respond({ success: false, message: "Invalid project scan" });
      return;
    }
    const tabId = sender.tab.id;
    const at = Date.now();
    const sourceUpdatedAt = Number.isFinite(message.sourceUpdatedAt) ? Math.min(at, message.sourceUpdatedAt) : at;
    queue = queue.catch(() => {}).then(() => processScan(message.projects, tabId, sourceUpdatedAt, at));
    queue.then(() => respond({ success: true }), error => respond({ success: false, message: String(error) }));
    return true;
  }
  if (message.type === "GET_INSTALL_ID") {
    getInstallation().then(installation => respond(installation.extensionInstallId), () => respond(null));
    return true;
  }
  if (message.type === "CHECK_STATUS") {
    status().then(data => respond({ success: true, data }), error => respond({ success: false, message: String(error) }));
    return true;
  }
});

const recoveryAlarm = "recover-dashboard-scanners";
async function startRecovery() {
  if (!await chrome.alarms.get(recoveryAlarm)) {
    await chrome.alarms.create(recoveryAlarm, { periodInMinutes: 1 });
  }
}
function recoverTabs() {
  void recoverOpenDashboards("startup").catch(console.warn);
}
chrome.tabs.onUpdated.addListener(onDashboardNavigation);
chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === recoveryAlarm) void recoverOpenDashboards("retry").catch(console.warn);
});
void startRecovery().catch(console.warn);
chrome.runtime.onStartup.addListener(recoverTabs);
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "update") {
    void chrome.alarms.getAll().then(alarms => Promise.all(
      alarms.filter(alarm => alarm.name !== recoveryAlarm).map(alarm => chrome.alarms.clear(alarm.name)),
    )).catch(console.warn);
    void chrome.action.setBadgeText({ text: "" }).catch(console.warn);
  }
  recoverTabs();
  void getInstallation().then(({ extensionInstallId, uninstallProof }) => {
    const url = new URL("/api/unlink-extension", API_BASE_URL);
    if (uninstallProof) url.hash = new URLSearchParams({ extensionId: extensionInstallId, proof: uninstallProof }).toString();
    return chrome.runtime.setUninstallURL(url.href);
  }).catch(console.warn);
});
