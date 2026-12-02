import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PROJECT_ROOT_ID } from "../src/content/project-scanner";

let nodes: Record<string, string>;
let sendMessage: ReturnType<typeof vi.fn>;
let addListener: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  nodes = {};
  sendMessage = vi.fn().mockResolvedValue({ success: true });
  addListener = vi.fn();
  vi.stubGlobal("location", new URL("https://app.dataannotation.tech/workers/projects"));
  vi.stubGlobal("addEventListener", vi.fn());
  vi.stubGlobal("chrome", { runtime: {
    id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", sendMessage, onMessage: { addListener },
  } });
  vi.stubGlobal("document", {
    readyState: "complete", documentElement: {},
    getElementById: (id: string) => id in nodes ? { getAttribute: () => nodes[id] } : null,
  });
  vi.stubGlobal("MutationObserver", class { observe() {} });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("reports each changed listing while an earlier scan is pending and leaves the heartbeat's source timestamp unchanged", async () => {
  let mutate!: () => void;
  vi.stubGlobal("MutationObserver", class { constructor(cb: () => void) { mutate = cb; } observe() {} });
  let release!: () => void;
  sendMessage.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({ success: true }); }));
  const props = (ids: string[], other = 0) => JSON.stringify({
    dashboardMerchTargeting: { projects: ids.map(id => ({ id, name: id, payPerHourInCents: 2500 })) }, other,
  });
  const scans = () => sendMessage.mock.calls.map(([m]) => m).filter(m => m.type === "PROJECT_SCAN");
  nodes[PROJECT_ROOT_ID] = props([]);
  await import("../src/content/index");
  await vi.advanceTimersByTimeAsync(1000);
  nodes[PROJECT_ROOT_ID] = props(["brief", "second"]);
  mutate();
  nodes[PROJECT_ROOT_ID] = props(["second", "brief"], 123);
  mutate();
  mutate();
  await vi.advanceTimersByTimeAsync(100);
  nodes[PROJECT_ROOT_ID] = props([]);
  mutate();
  const ids = () => scans().map(m => m.projects.map((p: { id: string }) => p.id));
  expect(ids()).toEqual([[], ["brief", "second"], []]);
  release();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(ids()).toEqual([[], ["brief", "second"], [], []]);
  expect(scans()[1].sourceUpdatedAt).toBeLessThan(scans()[2].sourceUpdatedAt);
  expect(scans()[3].sourceUpdatedAt).toBe(scans()[2].sourceUpdatedAt);
});

it("skips an unreadable listing and resumes project delivery after the page is repaired", async () => {
  nodes[PROJECT_ROOT_ID] = "{";
  await import("../src/content/index");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(sendMessage).not.toHaveBeenCalled();
  nodes[PROJECT_ROOT_ID] = JSON.stringify({ dashboardMerchTargeting: { projects: [] } });
  await vi.advanceTimersByTimeAsync(20_000);
  expect(sendMessage).toHaveBeenCalledExactlyOnceWith({
    type: "PROJECT_SCAN", projects: [], sourceUpdatedAt: expect.any(Number),
  });
});
