import { afterEach, expect, it, vi } from "vitest";
import { getInstallation } from "../src/background/installation";

afterEach(() => vi.unstubAllGlobals());

it("retries installation creation after failed storage reads and writes", async () => {
  const local = { get: vi.fn(), set: vi.fn() };
  vi.stubGlobal("chrome", { storage: { local } });
  const readFailure = new Error("Read unavailable");
  local.get.mockRejectedValueOnce(readFailure).mockResolvedValue({});
  const writeFailure = new Error("Write unavailable");
  local.set.mockRejectedValueOnce(writeFailure).mockResolvedValue(undefined);

  await expect(getInstallation()).rejects.toBe(readFailure);
  await expect(getInstallation()).rejects.toBe(writeFailure);
  await expect(getInstallation()).resolves.toHaveProperty("extensionInstallId");
});
