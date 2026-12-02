import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";


const html = readFileSync(new URL("../src/popup/popup.html", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../public/manifest.json", import.meta.url), "utf8"));

async function openPopup(discarded: boolean[], notificationsEnabled = true) {
  vi.resetModules();
  vi.useFakeTimers();
  const elements = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id!, {
    hidden: false, textContent: "", dataset: {} as Record<string, string>,
    addEventListener: vi.fn(), replaceChildren: vi.fn(),
  }]));
  const query = vi.fn(async () => discarded.map(value => ({ discarded: value })));
  vi.stubGlobal("chrome", {
    runtime: {
      getManifest: () => manifest,
      sendMessage: async ({ type }: { type: string }) => type === "GET_INSTALL_ID"
        ? "test-install" : { success: true, data: { isLinked: true } },
    },
    storage: { local: { get: async () => ({ notificationsEnabled }) } },
    tabs: { query },
  });
  vi.stubGlobal("document", { getElementById: (id: string) => elements.get(id), querySelectorAll: () => [] });
  vi.stubGlobal("window", { addEventListener: vi.fn() });
  await import("../src/popup/popup");
  await vi.advanceTimersByTimeAsync(0);
  expect(query).toHaveBeenCalledWith({ url: manifest.content_scripts[0].matches });
  return { element: (id: string) => elements.get(id)!, query };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("waits for a loaded dashboard and updates the instruction as tabs change", async () => {
  const { element, query } = await openPopup([]);
  expect(element("status-badge").textContent).toBe("Waiting for dashboard");
  expect(element("dashboard-warning").hidden).toBe(false);
  expect(element("open-dashboard-instruction").hidden).toBe(false);
  expect(element("reopen-dashboard-instruction").hidden).toBe(true);
  expect(element("dashboard-refresh-note").hidden).toBe(true);

  query.mockResolvedValue([{ discarded: true }, { discarded: true }]);
  await vi.advanceTimersByTimeAsync(2000);
  expect(element("status-badge").textContent).toBe("Waiting for dashboard");
  expect(element("dashboard-warning").hidden).toBe(false);
  expect(element("reopen-dashboard-instruction").hidden).toBe(false);
  expect(element("open-dashboard-instruction").hidden).toBe(true);
  expect(element("dashboard-refresh-note").hidden).toBe(true);

  query.mockResolvedValue([{ discarded: true }, { discarded: false }]);
  await vi.advanceTimersByTimeAsync(2000);
  expect(element("status-badge").textContent).toBe("Active");
  expect(element("dashboard-warning").hidden).toBe(true);
  expect(element("dashboard-refresh-note").hidden).toBe(false);
});

it("keeps waiting when the last discarded dashboard is closed", async () => {
  const { element, query } = await openPopup([true]);
  query.mockResolvedValue([]);
  await vi.advanceTimersByTimeAsync(2000);
  expect(element("status-badge").textContent).toBe("Waiting for dashboard");
  expect(element("dashboard-warning").hidden).toBe(false);
  expect(element("open-dashboard-instruction").hidden).toBe(false);
  expect(element("reopen-dashboard-instruction").hidden).toBe(true);
  expect(element("dashboard-refresh-note").hidden).toBe(true);
});

it("shows paused alerts with a discarded dashboard", async () => {
  const { element } = await openPopup([true], false);
  expect(element("status-badge").textContent).toBe("Paused");
  expect(element("status-title").hidden).toBe(false);
});
