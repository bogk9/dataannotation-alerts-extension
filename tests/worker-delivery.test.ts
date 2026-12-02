import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseProjects } from "../src/content/project-scanner";

const installId = "c670ab41-1e30-4ff1-8c25-6fe156a73f39";
const extensionId = "a".repeat(32);
const fetchMock = vi.fn<typeof fetch>();
const apiReply = vi.fn();
const start = vi.fn();
const sendBeep = vi.fn();
const statusData = { isLinked: true };
const queryTabs = vi.fn();
let storage: Record<string, any>;
let send: (message: object, tabId?: number) => Promise<any>;

vi.mock("../src/background/installation", () => ({ getInstallation: async () => ({ extensionInstallId: "c670ab41-1e30-4ff1-8c25-6fe156a73f39" }) }));

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  apiReply.mockReset();
  storage = { extensionInstallId: installId, beepEnabled: false };
  const event = { addListener: vi.fn() };
  queryTabs.mockResolvedValue([1, 2, 3, 4].map(id => ({ id })));
  const area = (data: Record<string, unknown>) => ({
    get: async (keys: string[] | string) => Object.fromEntries([keys].flat().filter(key => key in data).map(key => [key, structuredClone(data[key])])),
    set: async (values: object) => { Object.assign(data, structuredClone(values)); },
  });
  vi.stubGlobal("addEventListener", vi.fn());
  vi.stubGlobal("chrome", {
    runtime: { id: extensionId, getManifest: () => ({ version: "1.0.8", content_scripts: [{ matches: ["https://app.dataannotation.tech/workers/projects"] }] }), onMessage: { addListener: start }, onStartup: event, onInstalled: event, sendMessage: sendBeep },
    action: { setBadgeText: vi.fn().mockResolvedValue(undefined) },
    tabs: { query: queryTabs, onUpdated: event },
    storage: { local: area(storage) },
    alarms: { get: async () => undefined, create: vi.fn(), onAlarm: event },
    offscreen: { hasDocument: async () => true },
  });
  fetchMock.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    return apiReply(url.pathname, init);
  });
  vi.stubGlobal("fetch", fetchMock);
  await import("../src/background/index");
  send = (message, tabId = 1) => new Promise(resolve => start.mock.calls[0]![0](message, { id: extensionId, tab: { id: tabId } }, resolve));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const project = (id: string) => ({
  id, title: "private project text", url: "https://app.dataannotation.tech/workers/projects#" + id,
  reward: "$12/hr", hourlyRateUsd: 12, isPayPerResponse: false, isQualification: false, postedAt: "",
});
const success = (data: object) => Response.json({ success: true, message: "ok", data });
const qualification = { id: "paid-qual", name: "Coding qualification", payPerHourInCents: 4000 };
const dashboardScan = (projects: object[], qualifications: object[]) => ({
  type: "PROJECT_SCAN",
  projects: parseProjects(JSON.stringify({ dashboardMerchTargeting: { projects, qualifications } })),
});

it.each([
  ["closed or outside the dashboard", [{ id: 2 }]],
  ["discarded", [{ id: 1, discarded: true }, { id: 2 }]],
  ["frozen", [{ id: 1, frozen: true }, { id: 2 }]],
] as const)("releases a %s tab's last project only after a readable scan", async (_, tabs) => {
  apiReply.mockImplementation((ep: string) => success(ep === "/api/status" ? statusData : {}));
  await send({ type: "PROJECT_SCAN", projects: [project("p")] });
  queryTabs.mockResolvedValue(tabs);
  expect((await send({ type: "PROJECT_SCAN", projects: [] }, 2)).success).toBe(true);
  expect(storage.projectCache.p.state).toBe("ABSENT");
  expect(storage.projectTabViews["1"]).toBeUndefined();
});

it("expires repeated old HTML during disagreement, preserves the first absence, and alerts once on a fresh return", async () => {
  apiReply.mockImplementation((ep: string) => success(ep === "/api/status" ? statusData : {}));
  const t = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(t);
  const withProject = (sourceUpdatedAt: number) => ({ type: "PROJECT_SCAN", projects: [project("p")], sourceUpdatedAt });
  await send(withProject(t), 1);
  clock.mockReturnValue(t + 1000);
  await send({ type: "PROJECT_SCAN", projects: [] }, 2);
  clock.mockReturnValue(t + 60_000);
  await send(withProject(t), 1);
  expect(storage.projectCache.p.state).toBe("ACTIVE");
  clock.mockReturnValue(t + 125_000);
  await send(withProject(t), 1);
  expect(storage.projectCache.p).toMatchObject({ state: "ABSENT", absentSince: t + 1000 });
  clock.mockReturnValue(t + 901_000);
  await send(withProject(t), 3);
  expect(storage.projectCache.p.state).toBe("ABSENT");
  await send(withProject(t + 901_000), 4);
  await send(withProject(t + 901_000), 4);
  const requests = apiReply.mock.calls.filter(([ep]) => ep === "/api/notify-study");
  expect(requests.map(([, request]) => JSON.parse(request.body).reappeared)).toEqual([false, true]);
});

it("keeps a failed returning alert through an empty tab and worker restart until one retry succeeds", async () => {
  storage.projectCache = { p: { id: "p", state: "ABSENT", notifiedAt: 1, firstSeenAt: 1, lastSeenAt: 1, absentSince: Date.now() - 16 * 60_000 } };
  let attempts = 0;
  apiReply.mockImplementation((ep: string) => {
    if (ep === "/api/status") return success(statusData);
    return ++attempts === 1 ? Response.json({ success: false }, { status: 503 }) : success({});
  });
  const msg = { type: "PROJECT_SCAN", projects: [project("p")] };
  expect((await send(msg)).success).toBe(false);
  vi.resetModules();
  start.mockClear();
  await import("../src/background/index");
  await send({ type: "PROJECT_SCAN", projects: [] }, 2);
  expect(storage.pendingReappeared).toEqual(["p"]);
  expect(storage.projectCache.p.state).toBe("ACTIVE");
  await send(msg);
  await send(msg, 3);
  expect(attempts).toBe(2);
  expect(storage.pendingReappeared).toEqual([]);
});

it("clears an expired pending return when the same scan creates a fresh cache entry", async () => {
  const last = Date.now() - 31 * 86400_000;
  storage.projectCache = { p: { id: "p", state: "ABSENT", notifiedAt: last, firstSeenAt: last, lastSeenAt: last, absentSince: last } };
  storage.pendingReappeared = ["p"];
  apiReply.mockImplementation((ep: string) => success(ep === "/api/status" ? statusData : {}));
  await send({ type: "PROJECT_SCAN", projects: [project("p")] });
  const requests = apiReply.mock.calls.filter(([ep]) => ep === "/api/notify-study");
  expect(requests.map(([, request]) => JSON.parse(request.body).reappeared)).toEqual([false]);
  expect(storage.pendingReappeared).toEqual([]);
});

it.each([[899_999, [false]], [900_000, [false, true]]])(
  "uses dashboard source times when both disappearance and a return after %i ms are reported late",
  async (gap, expected) => {
    apiReply.mockImplementation((ep: string) => success(ep === "/api/status" ? statusData : {}));
    const t = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(t);
    await send({ type: "PROJECT_SCAN", projects: [project("p")], sourceUpdatedAt: t });
    clock.mockReturnValue(t + 30_000);
    await send({ type: "PROJECT_SCAN", projects: [], sourceUpdatedAt: t + 10_000 });
    expect(storage.projectCache.p.absentSince).toBe(t + 10_000);
    clock.mockReturnValue(t + 940_000);
    await send({ type: "PROJECT_SCAN", projects: [project("p")], sourceUpdatedAt: t + 10_000 + Number(gap) }, 2);
    const requests = apiReply.mock.calls.filter(([ep]) => ep === "/api/notify-study");
    expect(requests.map(([, request]) => JSON.parse(request.body).reappeared)).toEqual(expected);
  },
);

it("delivers a qualification from its own array by default and does not repeat it when it moves between arrays", async () => {
  apiReply.mockImplementation((endpoint: string) => success(endpoint === "/api/status" ? statusData : { deduplicated: false }));
  expect(await send(dashboardScan([], [qualification]))).toMatchObject({ success: true });
  expect(storage.projectCache[qualification.id].notifiedAt).toBeGreaterThan(0);
  expect(await send(dashboardScan([{ ...qualification, qualification: true }], []))).toMatchObject({ success: true });
  const deliveries = apiReply.mock.calls.filter(([endpoint]) => endpoint !== "/api/status");
  expect(deliveries).toHaveLength(1);
  expect(deliveries[0]![0]).toBe("/api/notify-study");
  expect(JSON.parse(deliveries[0]![1].body)).toMatchObject({ study: { id: qualification.id, isQualification: true } });
});

it("honors the paid-qualifications switch for overlapping records and delivers once after it is enabled", async () => {
  storage.includeQualifications = false;
  apiReply.mockImplementation((endpoint: string) => success(endpoint === "/api/status" ? statusData : { deduplicated: false }));
  const scan = dashboardScan([{ ...qualification, qualification: false }], [qualification]);
  expect(await send(scan)).toMatchObject({ success: true });
  expect(apiReply.mock.calls.filter(([endpoint]) => endpoint !== "/api/status")).toHaveLength(0);
  expect(storage.projectCache[qualification.id].notifiedAt).toBe(0);
  storage.includeQualifications = true;
  expect(await send(scan)).toMatchObject({ success: true });
  expect(await send(scan)).toMatchObject({ success: true });
  expect(apiReply.mock.calls.filter(([endpoint]) => endpoint === "/api/notify-study")).toHaveLength(1);
  expect(apiReply.mock.calls.filter(([endpoint]) => endpoint === "/api/notify-summary")).toHaveLength(0);
  expect(storage.projectCache[qualification.id].notifiedAt).toBeGreaterThan(0);
});

it("summarizes distinct projects and qualifications without counting duplicates", async () => {
  apiReply.mockImplementation((endpoint: string) => success(endpoint === "/api/status" ? statusData : { deduplicated: false }));
  const regular = { id: "regular", name: "Writing review", payPerHourInCents: 2500 };
  expect(await send(dashboardScan([regular, qualification], [qualification, qualification]))).toMatchObject({ success: true });
  const deliveries = apiReply.mock.calls.filter(([endpoint]) => endpoint !== "/api/status");
  expect(deliveries).toHaveLength(1);
  expect(deliveries[0]![0]).toBe("/api/notify-summary");
  expect(JSON.parse(deliveries[0]![1].body).summary).toEqual({
    totalNew: 2,
    topStudies: [
      expect.objectContaining({ id: qualification.id, isQualification: true }),
      expect.objectContaining({ id: regular.id, isQualification: false }),
    ],
  });
});

it("retries a failed qualification alert without marking it delivered early", async () => {
  let attempts = 0;
  apiReply.mockImplementation((endpoint: string) => {
    if (endpoint === "/api/status") return success(statusData);
    expect(endpoint).toBe("/api/notify-study");
    return ++attempts === 1
      ? Response.json({ success: false, message: "unavailable" }, { status: 503 })
      : success({ deduplicated: false });
  });
  const scan = dashboardScan([], [qualification]);
  expect(await send(scan)).toMatchObject({ success: false });
  expect(storage.projectCache[qualification.id].notifiedAt).toBe(0);
  expect(await send(scan)).toMatchObject({ success: true });
  expect(storage.projectCache[qualification.id].notifiedAt).toBeGreaterThan(0);
  expect(await send(scan)).toMatchObject({ success: true });
  expect(attempts).toBe(2);
});

it("retries a failed summary on the next scan", async () => {
  let pushCount = 0;
  apiReply.mockImplementation((endpoint: string) => {
    if (endpoint === "/api/status") return success(statusData);
    expect(endpoint).toBe("/api/notify-summary");
    return ++pushCount === 1
      ? Response.json({ success: false, message: "sensitive remote response" }, { status: 503 })
      : success({ deduplicated: false });
  });
  const msg = { type: "PROJECT_SCAN", projects: [project("secret1"), project("secret2")] };
  expect(await send(msg)).toMatchObject({ success: false });
  expect(storage.projectCache.secret1.notifiedAt).toBe(0);
  expect(await send(msg)).toMatchObject({ success: true });
  expect(storage.projectCache.secret1.notifiedAt).toBeGreaterThan(0);
  expect(pushCount).toBe(2);
});

it("rejects a missing connection flag and leaves the cache and account untouched", async () => {
  apiReply.mockResolvedValue(success({}));
  expect(await send({ type: "CHECK_STATUS" })).toMatchObject({ success: false });
  expect(storage.isLinked).toBeUndefined();
  expect(storage.projectCache).toBeUndefined();
});

it("preserves the cache when the connection check fails", async () => {
  apiReply.mockResolvedValue(Response.json({ success: false, message: "unavailable" }, { status: 503 }));
  const result = await send({ type: "PROJECT_SCAN", projects: [project("private-project")] });
  expect(result.success).toBe(false);
  expect(storage.projectCache).toBeUndefined();
});

it("delivers the next batch when the sound receiver is missing", async () => {
  storage.beepEnabled = true;
  storage.projectCache = { returning: { id: "returning", state: "ABSENT", notifiedAt: 1, firstSeenAt: 1, lastSeenAt: 1, absentSince: Date.now() - 16 * 60_000 } };
  apiReply.mockImplementation((endpoint: string) => success(endpoint === "/api/status" ? statusData : { deduplicated: false }));
  sendBeep.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ accepted: true });
  expect(await send({ type: "PROJECT_SCAN", projects: [project("fresh"), project("returning")] })).toMatchObject({ success: true });
  expect(apiReply.mock.calls.filter(([endpoint]) => endpoint === "/api/notify-study")).toHaveLength(2);
  expect(storage.projectCache.returning.notifiedAt).toBeGreaterThan(1);
});

it("returns only device pairing fields from the status response", async () => {
  apiReply.mockResolvedValue(success({ isLinked: false, setupStep: "install", extra: "unused" }));
  expect(await send({ type: "CHECK_STATUS" })).toEqual({
    success: true, data: { isLinked: false, setupStep: "install" },
  });
  const [[endpoint, request]] = apiReply.mock.calls;
  expect(endpoint).toBe("/api/status");
  expect(JSON.parse(request.body)).toEqual({ extensionId: installId });
  expect(storage).not.toHaveProperty("extra");
});
