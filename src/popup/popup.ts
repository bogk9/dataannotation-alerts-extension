import QRCode from "qrcode";
import { WEB_APP_URL } from "../config.js";
import { getSettings, type Settings } from "../lib/storage.js";
import { apiRequest, type Status } from "../lib/api.js";
import { playNotificationSound, normalizeNotificationSoundPreset } from "../lib/notification-sound.js";
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let settings: Settings;
let extensionId: string;
let setupUrl: string;
let checking = false;
let knownStatus: Status | undefined;
let hasLoadedDashboard = false;
let qrReady = false;
let rescan = false;

async function renderOnboarding(step: Status["setupStep"]) {
  const pending = step === "install" || step === "enable";
  el("scan-intro").hidden = pending;
  el("setup-progress").hidden = !pending;
  el("install-step").hidden = el("launch-step").hidden = step !== "install";
  const qr = el<HTMLCanvasElement>("qr");
  qr.hidden = pending && !rescan;
  const toggle = el<HTMLButtonElement>("toggle-qr");
  toggle.textContent = rescan ? "Hide QR code" : "Show QR code again";
  toggle.setAttribute("aria-expanded", String(rescan));
  if (!qr.hidden && !qrReady) {
    await QRCode.toCanvas(qr, setupUrl, { width: 204, margin: 2, color: { dark: "#141413", light: "#ffffff" } });
    qrReady = true;
  }
}

function show(view: "loading" | "unavailable" | "onboarding" | "connected") {
  for (const id of ["loading", "unavailable", "onboarding", "connected"]) el(id).hidden = id !== view;
}
function feedback(text: string, kind: "success" | "error" = "error") {
  el("feedback").dataset.kind = kind; el("feedback").textContent = text;
}
function preferences() {
  el("sound-controls").hidden = !settings.beepEnabled;
  el("keyword-controls").hidden = !settings.advancedKeywordFilterEnabled;
  if (!knownStatus) return;
  const badge = el("status-badge");
  const state = !settings.notificationsEnabled ? "paused"
    : hasLoadedDashboard ? "active" : "waiting";
  if (badge.dataset.state !== state) {
    badge.dataset.state = state;
    badge.textContent = { paused: "Paused", waiting: "Waiting for dashboard", active: "Active" }[state];
    el("status-title").hidden = state !== "paused";
  }
}
async function save(key: keyof Settings, value: unknown) {
  try {
    await chrome.storage.local.set({ [key]: value });
    settings = { ...settings, [key]: value };
    return true;
  } catch {
    feedback("Couldn’t save this preference. Please try again.");
    return false;
  }
}
// Compose overlapping keyword edits against the last successful write.
let keywordWrites = Promise.resolve();
function updateKeywords(change: (words: string[]) => string[]) {
  const words = change(settings.advancedKeywordFilterKeywords);
  const saved = keywordWrites.then(() => save("advancedKeywordFilterKeywords", words));
  keywordWrites = saved.then(() => {});
  return saved;
}
function chips() {
  el("keyword-chips").replaceChildren();
  for (const word of settings.advancedKeywordFilterKeywords) {
    const button = document.createElement("button"); button.textContent = `${word} ×`; button.setAttribute("aria-label", `Remove ${word}`);
    button.onclick = async () => {
      if (await updateKeywords(words => words.filter(w => w !== word))) chips();
    };
    el("keyword-chips").append(button);
  }
}
async function refresh() {
  if (checking) return;
  checking = true;

  try {
    const response = await chrome.runtime.sendMessage({ type: "CHECK_STATUS" });
    if (response?.success !== true || typeof response.data?.isLinked !== "boolean") {
      throw new Error("Invalid background status response");
    }
    const s = response.data as Status;
    if (s.isLinked || s.setupStep !== knownStatus?.setupStep) rescan = false;
    el("connection-note").hidden = true;

    if (!s.isLinked) await renderOnboarding(s.setupStep);
    else {
      const matches = chrome.runtime.getManifest().content_scripts![0]!.matches!;
      try {
        const dashboardTabs = await chrome.tabs.query({ url: matches });
        hasLoadedDashboard = dashboardTabs.some(tab => !tab.discarded);
        el("dashboard-warning").hidden = hasLoadedDashboard;
        el("open-dashboard-instruction").hidden = dashboardTabs.length > 0;
        el("reopen-dashboard-instruction").hidden = dashboardTabs.length === 0;
        el("dashboard-refresh-note").hidden = !hasLoadedDashboard;
      } catch {
        el("connection-note").hidden = false;
      }
    }

    knownStatus = s;
    preferences();
    show(s.isLinked ? "connected" : "onboarding");
  } catch {
    if (!knownStatus) show("unavailable");
    else el("connection-note").hidden = false;
  }
  finally { checking = false; }
}
async function init() {
  try {
    const id = await chrome.runtime.sendMessage({ type: "GET_INSTALL_ID" });
    if (typeof id !== "string" || !id.trim()) throw new Error("Invalid installation response");
    extensionId = id;
    settings = await getSettings();
  } catch {
    show("unavailable");
    return;
  }
  document.querySelectorAll<HTMLElement>(".support-id").forEach(label => {
    label.querySelector("code")!.textContent = extensionId;
    label.hidden = false;
  });
  settings.beepSound = normalizeNotificationSoundPreset(settings.beepSound);
  setupUrl = `${WEB_APP_URL}/?extensionId=${encodeURIComponent(extensionId)}`;
  for (const [key, value] of Object.entries(settings)) {
    if (key === "advancedKeywordFilterKeywords") continue;
    const input = el<HTMLInputElement>(key);
    // The inclusion switch uses the inverse of the existing saved opt-out.
    const inverted = key === "rejectPayPerResponse";
    const renderValue = (stored: Settings[keyof Settings]) => {
      if (typeof stored === "boolean") input.checked = inverted ? !stored : stored;
      else input.value = String(stored);
    };
    renderValue(value);
    input.addEventListener("change", async () => {
      let nextValue: string | number | boolean = input.value;
      if (typeof value === "boolean") nextValue = inverted ? !input.checked : input.checked;
      else if (typeof value === "number") nextValue = Number(input.value);
      input.disabled = true;
      const saved = await save(key as keyof Settings, nextValue);
      input.disabled = false;
      if (!saved) {
        renderValue(settings[key as keyof Settings]);
        if (key === "minHourlyRewardUsd") rate();
      }
      preferences();
    });
  }
  const slider = el<HTMLInputElement>("minHourlyRewardUsd");
  const rate = () => { el("rate").textContent = `$${Number(slider.value).toFixed(2)}/hr`; };
  slider.addEventListener("input", rate); rate(); chips();
  el("keyword-form").addEventListener("submit", async event => {
    event.preventDefault(); const input = el<HTMLInputElement>("keyword-input"); const word = input.value.trim().toLowerCase();
    if (!word) return;
    if (await updateKeywords(words => [...new Set([...words, word])])) {
      if (input.value.trim().toLowerCase() === word) input.value = "";
      chips();
    }
  });
  el("try-sound").onclick = () => {
    void playNotificationSound(settings.beepSound).catch(() => feedback("Couldn’t play this alert sound."));
  };
  el("test-notification-btn").onclick = async () => {
    const button = el<HTMLButtonElement>("test-notification-btn");
    button.disabled = true;
    try {
      if (settings.beepEnabled) void playNotificationSound(settings.beepSound).catch(console.warn);
      await apiRequest("/api/test-notification", { extensionId });
      feedback("Test alert sent to your linked device.", "success");
    } catch (error) {
      feedback(error instanceof Error ? error.message : "Test failed. Please try again.");
    } finally { button.disabled = false; }
  };
  await refresh(); const timer = setInterval(() => void refresh(), 2000);
  window.addEventListener("pagehide", () => clearInterval(timer), { once: true });
}
el("toggle-qr").onclick = () => {
  rescan = !rescan;
  void renderOnboarding(knownStatus?.setupStep).catch(() => show("unavailable"));
};
el("retry").onclick = () => location.reload();
const helpDialog = el<HTMLDialogElement>("contact-help");
el("open-help").onclick = () => helpDialog.showModal();
el("close-help").onclick = () => helpDialog.close();
helpDialog.addEventListener("click", event => {
  if (event.target === helpDialog) helpDialog.close();
});
void init().catch(() => show("unavailable"));
