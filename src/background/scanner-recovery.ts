const RETRY_INTERVAL_MS = 5 * 60_000;
const cooldownKey = "scannerRecoveryCooldowns";
const attaching = new Set<number>();
let savingCooldown = Promise.resolve();

function canAttach(tab: chrome.tabs.Tab): tab is chrome.tabs.Tab & { id: number; url: string } {
  return tab.id !== undefined && !!tab.url && !tab.discarded && !tab.frozen && !tab.pendingUrl;
}

function pingScanner(tabId: number, poll = false): Promise<boolean> {
  return chrome.tabs.sendMessage(tabId, { type: "SCANNER_PING", poll }, { frameId: 0 })
    .then(response => response === true, () => false);
}

// Only failed pings reach this queue. Serialize the small storage update so
// concurrent tabs keep independent limits across service-worker restarts.
function reserveRetry(tabId: number) {
  const reserved = savingCooldown.then(async () => {
    const now = Date.now();
    const stored = await chrome.storage.session.get<{
      scannerRecoveryCooldowns?: Record<string, number>;
    }>(cooldownKey);
    const cooldowns = stored.scannerRecoveryCooldowns ?? {};
    for (const [id, until] of Object.entries(cooldowns)) {
      if (until <= now || until > now + RETRY_INTERVAL_MS) delete cooldowns[id];
    }
    if (cooldowns[tabId]) return false;
    cooldowns[tabId] = now + RETRY_INTERVAL_MS;
    await chrome.storage.session.set({ [cooldownKey]: cooldowns });
    return true;
  });
  savingCooldown = reserved.then(() => {}, () => {});
  return reserved;
}

// Callers have selected this tab from the scanner's supported URLs.
// Recheck before injection in case Chrome navigated or discarded the tab.
async function recoverMissingScanner(tab: chrome.tabs.Tab, trigger: "startup" | "retry") {
  if (!canAttach(tab) || attaching.has(tab.id)) return;
  const tabId = tab.id;
  attaching.add(tabId);
  try {
    if (trigger === "retry" && !(await reserveRetry(tabId))) return;
    const current = await chrome.tabs.get(tabId);
    if (current.url !== tab.url || !canAttach(current)) return;
    const { js } = chrome.runtime.getManifest().content_scripts![0]!;
    await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: js! });
  } catch (error) {
    console.warn("[DataAlert] Dashboard recovery failed", error);
  } finally {
    attaching.delete(tabId);
  }
}

export async function recoverOpenDashboards(trigger: "startup" | "retry") {
  const { matches } = chrome.runtime.getManifest().content_scripts![0]!;
  const tabs = await chrome.tabs.query({ url: matches! });
  await Promise.all(tabs.map(async tab => {
    if (canAttach(tab) && !(await pingScanner(tab.id))) {
      await recoverMissingScanner(tab, trigger);
    }
  }));
}

export async function onDashboardNavigation(_tabId: number, change: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) {
  // Chrome can report "loading" for a History API transition as well as a full load.
  if (!change.url || !canAttach(tab) || tab.url !== change.url) return;
  const { matches } = chrome.runtime.getManifest().content_scripts![0]!;
  try {
    const dashboards = await chrome.tabs.query({ url: matches!, windowId: tab.windowId });
    if (dashboards.some(current => current.id === tab.id && current.url === change.url)) {
      await pingScanner(tab.id, true);
    }
  } catch (error) {
    console.warn("[DataAlert] Could not check dashboard tabs", error);
  }
}
