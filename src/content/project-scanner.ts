import type { ProjectInfo } from "./study-filters.js";
export const PROJECT_ROOT_ID = "workers/WorkerProjectsTable-hybrid-root";
export const STARTER_ASSESSMENT_ROOT_ID = "workers/WorkerStarterAssessmentPage-hybrid-root";
type Listing = {
  id: string | number;
  name: string;
  pay?: unknown;
  payPerHourInCents?: unknown;
  payPerResponseInCents?: unknown;
  qualification?: boolean;
  url?: string;
};

function isListing(value: unknown): value is Listing {
  return value !== null && typeof value === "object" && "id" in value &&
    (typeof value.id === "string" || typeof value.id === "number") &&
    "name" in value && typeof value.name === "string";
}

// Only a positive USD amount establishes pay. Keep parsing the amount and its
// unit together so the popup's hourly and fixed-pay filters see the same rate.
const usdRate = /^(?:\$\s*|USD\s+)((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:\s*(?:\/|per\s+)\s*(h|hr|hour|task|response))?$/i;
function dollarsFromCents(value: unknown): number {
  const cents = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof cents === "number" && Number.isFinite(cents) && cents > 0 ? cents / 100 : 0;
}

function projectPay(listing: Listing): Pick<ProjectInfo, "reward" | "hourlyRateUsd" | "isPayPerResponse"> | null {
  const hourly = dollarsFromCents(listing.payPerHourInCents);
  const fixed = dollarsFromCents(listing.payPerResponseInCents);
  const label = typeof listing.pay === "string" ? listing.pay.trim() : "";
  const match = usdRate.exec(label);
  const amount = match ? Number(match[1].replace(/,/g, "")) : 0;
  const textHourly = /^h/i.test(match?.[2] ?? "");
  const rate = hourly || fixed || amount;
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const isHourly = hourly > 0 || (fixed === 0 && textHourly);
  return {
    reward: rate === amount && isHourly === textHourly ? label : `$${rate.toFixed(2)}/${isHourly ? "hr" : "task"}`,
    hourlyRateUsd: isHourly ? rate : null,
    isPayPerResponse: !isHourly,
  };
}

export function parseProjects(raw: string | null): ProjectInfo[] | null {
  if (!raw) return null;
  let dashboard;
  try { dashboard = JSON.parse(raw)?.dashboardMerchTargeting; }
  catch { return null; }

  const { projects, qualifications = [], hero } = dashboard ?? {};
  if (!Array.isArray(projects)) return null;
  if (!Array.isArray(qualifications)) return null;
  if (!projects.every(isListing)) return null;
  if (!qualifications.every(isListing)) return null;
  if (hero != null && !isListing(hero)) return null;

  const listings: Listing[] = [...projects, ...qualifications];
  if (hero != null) listings.push(hero);
  const qualificationIds = new Set(qualifications.map(p => String(p.id)));
  for (const listing of listings) {
    if (listing.qualification === true) qualificationIds.add(String(listing.id));
  }
  const normalized = new Map<string, ProjectInfo>();
  const postedAt = new Date().toISOString();
  try {
    for (const listing of listings) {
      const id = String(listing.id);
      if (normalized.has(id)) continue;
      const pay = projectPay(listing);
      if (!pay) continue;
      normalized.set(id, {
        id, title: listing.name, ...pay,
        isQualification: qualificationIds.has(id), postedAt,
        url: listing.url ? new URL(listing.url, "https://app.dataannotation.tech").href : `https://app.dataannotation.tech/workers/projects#${encodeURIComponent(id)}`,
      });
    }
  } catch { return null; }
  return [...normalized.values()];
}
