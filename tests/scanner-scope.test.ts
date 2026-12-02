import { afterEach, expect, it, vi } from "vitest";

const dashboard = "https://app.dataannotation.tech/workers/projects";
const projectsRoot = "workers/WorkerProjectsTable-hybrid-root";
const assessmentRoot = "workers/WorkerStarterAssessmentPage-hybrid-root";
const emptyDashboard = JSON.stringify({ dashboardMerchTargeting: { projects: [] } });
async function visit(url: string, nodes: Record<string, string> = { [projectsRoot]: emptyDashboard }) {
  vi.resetModules();
  vi.useFakeTimers();
  const page = Object.assign(new URL(url), { reload: vi.fn() });
  const getElementById = vi.fn((id: string) => id in nodes ? { getAttribute: () => nodes[id] } : null);
  vi.stubGlobal("addEventListener", vi.fn());
  vi.stubGlobal("chrome", { runtime: { id: "test", sendMessage: vi.fn().mockResolvedValue({ success: true }), onMessage: { addListener: vi.fn() } } });
  vi.stubGlobal("location", page);
  vi.stubGlobal("document", { documentElement: {}, getElementById });
  vi.stubGlobal("MutationObserver", class { observe() {} });
  await import("../src/content/index");
  return { page, getElementById };
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it.each([dashboard + "/task", dashboard + "-archive", "https://other.vercel.app/simulate"])(
  "leaves %s alone even if a dashboard node exists", async url => {
    const { page, getElementById } = await visit(url);
    vi.advanceTimersByTime(70_001);
    expect(getElementById).not.toHaveBeenCalled();
    expect(page.reload).not.toHaveBeenCalled();
  },
);

it("reloads the dashboard with its trailing slash and query", async () => {
  const { page } = await visit(dashboard + "/?sort=pay");
  vi.advanceTimersByTime(70_001);
  expect(page.reload).toHaveBeenCalledOnce();
});

it("retries a dashboard that remains unreadable across two refresh checks without reporting an empty scan", async () => {
  const { page } = await visit(dashboard, {});
  await vi.advanceTimersByTimeAsync(119_999);
  expect(page.reload).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(20_002);
  expect(page.reload).toHaveBeenCalledOnce();
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "PROJECT_SCAN" }));
});

it("protects an assessment mounted during recovery even if the projects table is also present", async () => {
  const nodes: Record<string, string> = {};
  const { page } = await visit(dashboard, nodes);
  await vi.advanceTimersByTimeAsync(70_001);
  nodes[assessmentRoot] = "{}";
  nodes[projectsRoot] = emptyDashboard;
  await vi.advanceTimersByTimeAsync(210_003);
  expect(page.reload).not.toHaveBeenCalled();
  delete nodes[assessmentRoot];
  await vi.advanceTimersByTimeAsync(70_001);
  expect(page.reload).toHaveBeenCalledOnce();
});

it("abandons recovery when the extension context is invalidated", async () => {
  const { page } = await visit(dashboard, {});
  await vi.advanceTimersByTimeAsync(70_001);
  vi.stubGlobal("chrome", { runtime: {} });
  await vi.advanceTimersByTimeAsync(140_002);
  expect(page.reload).not.toHaveBeenCalled();
});

it("rechecks the URL before a pending reload after in-tab navigation", async () => {
  const { page } = await visit(dashboard);
  page.pathname += "/task";
  vi.advanceTimersByTime(70_001);
  expect(page.reload).not.toHaveBeenCalled();
});

it("cancels a missing-table retry when the tab navigates to a task", async () => {
  const { page } = await visit(dashboard, {});
  await vi.advanceTimersByTimeAsync(70_001);
  page.pathname += "/task";
  await vi.advanceTimersByTimeAsync(140_002);
  expect(page.reload).not.toHaveBeenCalled();
});

it("keeps one scanner if declarative and recovery injections overlap", async () => {
  const { page } = await visit(dashboard);
  vi.resetModules();
  await import("../src/content/index");
  expect(chrome.runtime.onMessage.addListener).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(70_001);
  expect(page.reload).toHaveBeenCalledOnce();
});
