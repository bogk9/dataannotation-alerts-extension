// Only the worker creates installation identities. The QR carries the public
// fingerprint; the uninstall proof stays on this browser.
interface Installation { extensionInstallId: string; uninstallProof?: string }
let loading: Promise<Installation> | undefined;

async function loadInstallation(): Promise<Installation> {
  const saved = await chrome.storage.local.get(["extensionInstallId", "uninstallProof"]);
  if (typeof saved.extensionInstallId === "string") {
    return { extensionInstallId: saved.extensionInstallId, uninstallProof: typeof saved.uninstallProof === "string" ? saved.uninstallProof : undefined };
  }

  const uninstallProof = crypto.randomUUID();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(uninstallProof));
  const bytes = new Uint8Array(digest, 0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  const extensionInstallId = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  const installation = { extensionInstallId, uninstallProof };
  await chrome.storage.local.set(installation);
  return installation;
}

export function getInstallation(): Promise<Installation> {
  if (!loading) {
    loading = loadInstallation().catch(error => {
      loading = undefined;
      throw error;
    });
  }
  return loading;
}
