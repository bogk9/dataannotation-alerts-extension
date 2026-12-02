import { afterEach, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks(); });

it("injects only into a still-open dashboard without a live scanner", async () => {
  const url = "https://app.dataannotation.tech/workers/projects";
  const tabs = [1, 2, 3, 4, 5, 6].map(id => ({
    id, url, discarded: id === 4, frozen: id === 5, pendingUrl: id === 6 ? url + "/next" : undefined,
  }));
  const startup = vi.fn();
  const query = vi.fn(async ({ url: pattern }) => Array.isArray(pattern) ? tabs : []);
  const sendMessage = vi.fn(async (id: number) => {
    if (id === 1) return true;
    throw new Error("Receiving end does not exist");
  });
  const executeScript = vi.fn();
  const matches = [url];
  vi.stubGlobal("chrome", {
    runtime: {
      getManifest: () => ({ content_scripts: [{ matches, js: ["content.js"] }] }),
      onStartup: { addListener: startup },
      onInstalled: { addListener: vi.fn() },
      onMessage: { addListener: vi.fn() },
    },
    storage: { local: { get: async () => ({}) } },
    alarms: { get: vi.fn(), create: vi.fn(), clear: vi.fn(), onAlarm: { addListener: vi.fn() } },
    tabs: { onUpdated: { addListener: vi.fn() }, query, sendMessage, get: async (id: number) => ({ id, url: id === 3 ? url + "/task" : url }) },
    scripting: { executeScript },
  });
  await import("../src/background/index");
  startup.mock.calls[0]![0]();
  await vi.waitFor(() => expect(executeScript).toHaveBeenCalledOnce());
  expect(query).toHaveBeenCalledWith({ url: matches });
  expect(sendMessage).toHaveBeenCalledTimes(3);
  expect(executeScript).toHaveBeenCalledWith({ target: { tabId: 2, frameIds: [0] }, files: ["content.js"] });
});

it("repairs a background dashboard after the initial attachment fails", async () => {
  vi.resetModules();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const url = "https://app.dataannotation.tech/workers/projects";
  const tabs = [{ id: 1, url, active: true }, { id: 2, url, active: false }];
  const activeScanners = new Set([1]);
  const attempts: number[] = [];
  const startup = vi.fn();
  const onAlarm = vi.fn();
  let session = {};
  vi.stubGlobal("chrome", {
    runtime: {
      getManifest: () => ({ version: "1.0.6", content_scripts: [{ matches: [url], js: ["content.js"] }] }),
      onStartup: { addListener: startup },
      onInstalled: { addListener: vi.fn() },
      onMessage: { addListener: vi.fn() },
    },
    storage: {
      session: { get: async () => structuredClone(session), set: async (v: object) => { Object.assign(session, structuredClone(v)); } },
      local: { get: async () => ({}) },
    },
    alarms: { get: vi.fn(), create: vi.fn(), clear: vi.fn(), onAlarm: { addListener: onAlarm } },
    tabs: {
      onUpdated: { addListener: vi.fn() },
      query: async ({ url: patterns }: { url: string | string[] }) => Array.isArray(patterns) ? tabs : [],
      get: async (id: number) => tabs.find(tab => tab.id === id),
      sendMessage: async (id: number) => activeScanners.has(id),
    },
    scripting: { executeScript: async (request: chrome.scripting.ScriptInjection) => {
      const id = request.target.tabId;
      expect(request.files).toEqual(["content.js"]);
      attempts.push(id);
      if (attempts.length === 1) throw new Error("Frame was removed");
      activeScanners.add(id);
      return [];
    } },
  });
  await import("../src/background/index");
  startup.mock.calls[0]![0]();
  await vi.waitFor(() => expect(attempts).toEqual([2]));
  expect(chrome.alarms.create).toHaveBeenCalledWith("recover-dashboard-scanners", { periodInMinutes: 1 });
  onAlarm.mock.calls[0]![0]({ name: "recover-dashboard-scanners" });
  await vi.waitFor(() => expect(activeScanners.has(2)).toBe(true));
  expect(attempts).toEqual([2, 2]);
});

it("limits failed attachments independently per tab across worker wakeups and overlapping checks", async () => {
  vi.resetModules();
  const url = "https://app.dataannotation.tech/workers/projects";
  const tabs = [{ id: 11, url }, { id: 12, url, incognito: true }];
  let now = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const executeScript = vi.fn().mockRejectedValue(new Error("Tab inaccessible"));
  let session = {};
  vi.stubGlobal("chrome", {
    runtime: { getManifest: () => ({ content_scripts: [{ matches: [url], js: ["content.js"] }] }) },
    tabs: {
      query: async () => tabs,
      get: async (id: number) => tabs.find(tab => tab.id === id),
      sendMessage: async () => false,
    },
    scripting: { executeScript },
    storage: { session: { get:async () => structuredClone(session), set:async (v: object) => { Object.assign(session, structuredClone(v)); } } },
  });
  let recovery = await import("../src/background/scanner-recovery");
  await Promise.all([recovery.recoverOpenDashboards("retry"), recovery.recoverOpenDashboards("retry")]);
  expect(executeScript.mock.calls.map(([request]) => request.target.tabId).sort()).toEqual([11, 12]);
  vi.resetModules();
  recovery = await import("../src/background/scanner-recovery");
  now += 5 * 60_000 - 1;
  await recovery.recoverOpenDashboards("retry");
  expect(executeScript).toHaveBeenCalledTimes(2);
  now++;
  await recovery.recoverOpenDashboards("retry");
  expect(executeScript).toHaveBeenCalledTimes(4);
});
