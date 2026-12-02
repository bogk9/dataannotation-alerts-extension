import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import QRCode from "qrcode";

vi.mock("qrcode", () => ({ default: { toCanvas: vi.fn() } }));

const html = readFileSync(new URL("../src/popup/popup.html", import.meta.url), "utf8");
const linked = { success: true, data: { isLinked: true } };
class Element {
  hidden = false;
  checked = true;
  value = "";
  textContent = "";
  dataset = {};
  children: Element[] = [];
  handlers = new Map<string, (event?: { preventDefault(): void }) => Promise<void>>();
  onclick?: () => Promise<void>;
  addEventListener(name: string, fn: () => Promise<void>) { this.handlers.set(name, fn); }
  replaceChildren() { this.children = []; }
  append(child: Element) { this.children.push(child); }
  setAttribute() {}
}

function setup() {
  vi.resetModules();
  vi.useFakeTimers();
  const send = vi.fn(async ({ type }: {type: string}): Promise<unknown> => type === "GET_INSTALL_ID" ? "test-id" : linked);
  const get = vi.fn(async (): Promise<Record<string, unknown>> => ({}));
  const set = vi.fn(async (_value: object) => {});
  vi.stubGlobal("chrome", { runtime: { sendMessage: send, getManifest: () => ({ content_scripts: [{ matches: [] }] }) },
    storage: { local: { get, set } }, tabs: { query: async () => [] } });
  const nodes = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id!, new Element()]));
  const element = (id: string) => nodes.get(id)!;
  vi.stubGlobal("document", { getElementById: element, querySelectorAll: () => [], createElement: () => new Element() });
  vi.stubGlobal("window", { addEventListener: vi.fn() });
  async function open() {
    await import("../src/popup/popup");
    await vi.advanceTimersByTimeAsync(0);
  }
  return { send, get, set, element, open };
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

it.each(["popup-get-install-id", "popup-load-settings"])("identifies %s startup failures", async operation => {
  const { get, send, element, open } = setup();
  const failure = new Error("unavailable");
  if (operation === "popup-get-install-id") send.mockRejectedValueOnce(failure);
  else get.mockRejectedValueOnce(failure);
  await open();
  expect(element("unavailable").hidden).toBe(false);
});

it("recovers from a QR rendering failure on the next status poll", async () => {
  const { send, element, open } = setup();
  const failure = new Error("canvas unavailable");
  vi.mocked(QRCode.toCanvas).mockRejectedValueOnce(failure);
  send.mockResolvedValueOnce("test-id").mockResolvedValue({ success: true, data: { isLinked: false } });
  await open();
  expect(element("unavailable").hidden).toBe(false);
  await vi.advanceTimersByTimeAsync(2000);
  expect(element("onboarding").hidden).toBe(false);
});

it("restores failed preferences and keeps a failed keyword edit available to retry", async () => {
  const { set, get, element, open } = setup();
  const failure = new Error("storage refused a private word");
  set.mockRejectedValue(failure);
  get.mockResolvedValue({ advancedKeywordFilterKeywords: ["existing"] });
  await open();
  const toggle = element("notificationsEnabled");
  toggle.checked = false;
  await toggle.handlers.get("change")!();
  expect(toggle.checked).toBe(true);

  const input = element("keyword-input");
  input.value = "private word";
  await element("keyword-form").handlers.get("submit")!({ preventDefault() {} });
  expect(input.value).toBe("private word");
  const chips = element("keyword-chips");
  expect(chips.children).toHaveLength(1);
  await chips.children[0]!.onclick!();
  expect(chips.children).toHaveLength(1);
  expect(element("feedback").textContent).toContain("Couldn’t save");
});

it("shows a connection warning when a later status request fails", async () => {
  const { send, element, open } = setup();
  await open();
  send.mockRejectedValueOnce(new Error("Message port closed"));
  await vi.advanceTimersByTimeAsync(2000);
  expect(element("connection-note").hidden).toBe(false);
  await vi.advanceTimersByTimeAsync(2000);
  expect(element("connection-note").hidden).toBe(true);
});
