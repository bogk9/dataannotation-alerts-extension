import { parseProjects, PROJECT_ROOT_ID, STARTER_ASSESSMENT_ROOT_ID } from "./project-scanner.js";
const REFRESH_MIN_MS = 60_000;
const REFRESH_MAX_MS = 70_000;
let started = false;
type Scan = {
  projects: ReturnType<typeof parseProjects>;
  signature: string;
  sourceUpdatedAt: number;
  pending: boolean;
};
let latest: Scan | undefined;
let lastRaw: string | null | undefined;
let lastRoot: Element | null = null;
let leftDashboard = false;

function isDashboard(location: Pick<URL, "pathname" | "origin" | "protocol" | "hostname">): boolean {
  const projectsPath = /^\/workers\/projects\/?$/.test(location.pathname);
  if (location.origin === "https://app.dataannotation.tech") {
    return projectsPath;
  }
  if (import.meta.env.MODE !== "development") return false;
  const local = location.protocol === "http:" && ["localhost", "127.0.0.1"].includes(location.hostname);
  const simulator = location.origin === "https://da-alerts.vercel.app" || local;
  return (simulator && /^\/simulate\/?$/.test(location.pathname)) ||
    (local && (projectsPath || location.pathname.endsWith("/test-page.html")));
}

function firstScanTime() {
  // A dashboard mounted by same-document navigation is newer than its document.
  const navigation = performance.getEntriesByType("navigation")[0];
  return navigation && !isDashboard(new URL(navigation.name)) ? Date.now() : Math.floor(performance.timeOrigin);
}

async function poll(mutation: boolean) {
  if (!chrome.runtime?.id) return;
  if (!isDashboard(location)) {
    leftDashboard = true;
    return;
  }
  const root = document.getElementById(PROJECT_ROOT_ID);
  const remounted = leftDashboard && root !== null && root !== lastRoot;
  lastRoot = root;
  const raw = root?.getAttribute("data-props");
  const previous = latest;
  if (!latest || remounted || raw !== lastRaw) {
    const projects = raw === undefined ? null : parseProjects(raw);
    // postedAt is generated locally by the parser and changes on every read.
    const byId = projects?.slice().sort((a, b) => a.id.localeCompare(b.id));
    const signature = JSON.stringify(byId ?? null, (key, value) => key === "postedAt" ? undefined : value);
    lastRaw = raw;
    const sourceChanged = !latest || remounted || signature !== latest.signature;
    if (sourceChanged) {
      leftDashboard = false;
      latest = {
        projects, signature,
        sourceUpdatedAt: !latest ? firstScanTime() : Date.now(),
        pending: false,
      };
    }
  }
  const scan = latest;
  if (!scan || scan.projects === null || scan.pending || (mutation && scan === previous)) return;
  scan.pending = true;
  try {
    const message = { type: "PROJECT_SCAN", projects: scan.projects, sourceUpdatedAt: scan.sourceUpdatedAt };
    console.debug("[DataAlert] Scan acknowledged", (await chrome.runtime.sendMessage(message))?.success);
  } finally { scan.pending = false; }
}
function runPoll(mutation = false) {
  if (!started) return;
  void poll(mutation).catch(error => console.warn("[DataAlert] Could not scan dashboard", error));
}
function start() {
  if (started || !isDashboard(location)) return;
  started = true;
  runPoll();
  setInterval(runPoll, 20_000);
  function scheduleReload(tableWasMissing = false) {
    setTimeout(() => {
      if (!started || !chrome.runtime?.id) return;
      if (!isDashboard(location) || document.getElementById(STARTER_ASSESSMENT_ROOT_ID)) {
        scheduleReload();
        return;
      }
      if (document.getElementById(PROJECT_ROOT_ID) || tableWasMissing) {
        location.reload();
        return;
      }
      // Give a late table another refresh interval to mount before retrying the page.
      scheduleReload(true);
    }, REFRESH_MIN_MS + Math.random() * (REFRESH_MAX_MS - REFRESH_MIN_MS));
  }
  scheduleReload();
}
// Both injection paths share this document in the extension's isolated world.
// A scanner from an invalidated extension context must not block its replacement.
try {
  const scannerDocument = document as Document & { dataAlertScannerAlive?: () => boolean };
  if (isDashboard(location) && !scannerDocument.dataAlertScannerAlive?.()) {
    new MutationObserver(() => runPoll(true)).observe(document.documentElement, {
      childList: true, subtree: true, attributes: Boolean(document.getElementById(PROJECT_ROOT_ID)), attributeFilter: ["data-props"],
    });
    (globalThis as { navigation?: EventTarget }).navigation?.addEventListener("currententrychange", () => runPoll(true));
    chrome.runtime.onMessage.addListener((message, _sender, respond) => {
      if (started && message.type === "SCANNER_PING" && isDashboard(location)) {
        respond(true);
        if (message.poll) runPoll(true);
      }
    });
    start();
    scannerDocument.dataAlertScannerAlive = () => Boolean(chrome.runtime?.id);
  }
} catch (error) {
  started = false;
  console.warn("[DataAlert] Could not start scanner", error);
}
