import { describe, expect, it } from "vitest";
import { parseProjects } from "../src/content/project-scanner";
import { matchesProjectFilters } from "../src/content/study-filters";

const paidProject = { id: "project-1", name: "Writing review", payPerHourInCents: 2500 };
const paidQualification = { id: "qual-1", name: "Coding qualification", payPerHourInCents: 4000 };
const props = (projects: unknown, qualifications?: unknown, hero?: unknown) =>
  JSON.stringify({ dashboardMerchTargeting: { projects, qualifications, hero } });
const settings = {
  minHourlyRewardUsd: 0, rejectPayPerResponse: false, includeQualifications: true,
  advancedKeywordFilterEnabled: false, advancedKeywordFilterKeywords: [] as string[],
};

describe("dashboard qualifications", () => {
  it("reads paid qualifications when the projects array is empty", () => {
    expect(parseProjects(props([], [paidQualification]))).toEqual([
      expect.objectContaining({
        id: "qual-1", title: "Coding qualification", reward: "$40.00/hr",
        hourlyRateUsd: 40, isQualification: true, isPayPerResponse: false,
        url: "https://app.dataannotation.tech/workers/projects#qual-1",
      }),
    ]);
  });

  it.each([undefined, false, true])("classifies the qualification source regardless of its flag (%s)", qualification => {
    const [project] = parseProjects(props([], [{ ...paidQualification, qualification }]))!;
    expect(project!.isQualification).toBe(true);
    expect(matchesProjectFilters(project!, settings)).toBe(true);
    expect(matchesProjectFilters(project!, { ...settings, includeQualifications: false })).toBe(false);
  });

  it("merges both arrays once per normalized ID and preserves qualification classification", () => {
    const overlap = { ...paidProject, id: 42, qualification: false };
    const projects = parseProjects(props(
      [paidProject, paidProject, overlap],
      [{ ...paidQualification, id: "42" }, paidQualification, paidQualification],
    ))!;
    expect(projects.map(project => project.id)).toEqual(["project-1", "42", "qual-1"]);
    expect(projects[1]).toMatchObject({ title: paidProject.name, hourlyRateUsd: 25, isQualification: true });
    expect(projects.filter(project => matchesProjectFilters(project, { ...settings, includeQualifications: false }))
      .map(project => project.id)).toEqual(["project-1"]);
  });

  it("retains a paid record when an unpaid duplicate appears first", () => {
    expect(parseProjects(props(
      [{ id: paidQualification.id, name: "Unpaid duplicate" }],
      [paidQualification],
    ))).toEqual([expect.objectContaining({ id: "qual-1", hourlyRateUsd: 40, isQualification: true })]);
  });

  it("preserves qualification flags on duplicates within the projects array", () => {
    expect(parseProjects(props([paidProject, { ...paidProject, qualification: true }], [])))
      .toEqual([expect.objectContaining({ id: "project-1", isQualification: true })]);
  });

  it("applies hourly, fixed-pay and keyword filters to the new source", () => {
    const [hourly, fixed] = parseProjects(props([], [
      { ...paidQualification, payPerHourInCents: undefined, pay: "$40.00/hr" },
      { id: "fixed-qual", name: "Writing qualification", payPerResponseInCents: 75 },
    ]))!;
    expect(matchesProjectFilters(hourly!, { ...settings, minHourlyRewardUsd: 45 })).toBe(false);
    expect(matchesProjectFilters(fixed!, { ...settings, minHourlyRewardUsd: 45 })).toBe(true);
    expect(matchesProjectFilters(fixed!, { ...settings, rejectPayPerResponse: true })).toBe(false);
    const keywords = { ...settings, advancedKeywordFilterEnabled: true, advancedKeywordFilterKeywords: ["CODING"] };
    expect(matchesProjectFilters(hourly!, keywords)).toBe(true);
    expect(matchesProjectFilters(fixed!, keywords)).toBe(false);
  });

  it("omits unpaid qualifications and does not read starter assessment projectsInfo", () => {
    expect(parseProjects(JSON.stringify({
      projectsInfo: [{ ...paidQualification, id: "starter" }],
      dashboardMerchTargeting: {
        projects: [],
        qualifications: [{ id: "unpaid", name: "Starter assessment", qualification: true, payPerHourInCents: 0, payPerResponseInCents: 0 }],
      },
    }))).toEqual([]);
  });

  it("accepts older dashboards without a qualifications field and valid empty scans", () => {
    expect(parseProjects(props([paidProject]))).toHaveLength(1);
    expect(parseProjects(props([]))).toEqual([]);
    expect(parseProjects(props([], []))).toEqual([]);
    expect(parseProjects(props(undefined, [paidQualification]))).toBeNull();
  });

  it.each([null, {}, "invalid", 1, true])("rejects an invalid qualifications array (%j) without a partial scan", qualifications => {
    expect(parseProjects(props([paidProject], qualifications))).toBeNull();
  });

  it.each([null, {}, [], { id: "broken" }, { id: "broken", name: 7 }].map(record => [record]))("rejects invalid qualification records (%j) without a partial scan", record => {
    expect(parseProjects(props([paidProject], [record]))).toBeNull();
  });

  it("fails safely when qualification normalization fails", () => {
    expect(parseProjects(props([paidProject], [{ ...paidQualification, url: "http://[" }]))).toBeNull();
  });
});

describe("featured projects", () => {
  it("finds a featured-only paid qualification and applies the popup toggle", () => {
    const [featured] = parseProjects(props([], [], { ...paidQualification, qualification: true }))!;
    expect(featured).toMatchObject({ id: "qual-1", hourlyRateUsd: 40, isQualification: true });
    expect(matchesProjectFilters(featured!, { ...settings, includeQualifications: false })).toBe(false);
  });

  it("keeps the first paid details and the qualification flag across all three sources", () => {
    const listings = parseProjects(props(
      [{ ...paidProject, id: 8 }], [{ ...paidQualification, id: "8" }], { ...paidProject, id: "8", qualification: true },
    ));
    expect(listings).toEqual([expect.objectContaining({ id: "8", title: paidProject.name, isQualification: true })]);
    expect(parseProjects(props([paidProject], [], { ...paidProject, qualification: true })))
      .toEqual([expect.objectContaining({ isQualification: true })]);
  });

  it("accepts an absent or unpaid featured listing and preserves the cache on malformed data", () => {
    expect(parseProjects(props([], [], null))).toEqual([]);
    expect(parseProjects(props([], [], { id: 8, name: "Unpaid" }))).toEqual([]);
    expect(parseProjects(props([paidProject], [], {}))).toBeNull();
  });
});

describe("listing pay", () => {
  it.each(["Unpaid", "$0/hr", "$0.00/task", " ", true, "-$20/hr", "up to $40 per hour"])(
    "requires a positive USD amount (%j)", pay => {
      expect(parseProjects(props([{ id: 2, name: "Pay fixture", pay }]))).toEqual([]);
    },
  );

  it.each([
    ["$12 per hour", 12, false], ["$40 / hr", 40, false], ["USD 1,000.50/hour", 1000.5, false],
    ["$0.50 / task", null, true], ["$.75 per response", null, true], ["$2.50", null, true],
  ] as const)("classifies %s consistently for filters", (pay, hourlyRateUsd, isPayPerResponse) => {
    const [listing] = parseProjects(props([{ id: 2, name: "Rate fixture", pay }]))!;
    expect(listing).toMatchObject({ reward: pay, hourlyRateUsd, isPayPerResponse });
  });

  it("preserves numeric cents serialized as a string by an older dashboard", () => {
    expect(parseProjects(props([{ ...paidProject, payPerHourInCents: "2500" }])))
      .toEqual([expect.objectContaining({ hourlyRateUsd: 25 })]);
    expect(parseProjects(props([{ ...paidProject, payPerHourInCents: true }]))).toEqual([]);
  });

  it("uses structured cents for both the displayed rate and the filters when the label disagrees", () => {
    expect(parseProjects(props([{ ...paidProject, pay: "$1 / task" }])))
      .toEqual([expect.objectContaining({ reward: "$25.00/hr", hourlyRateUsd: 25, isPayPerResponse: false })]);
  });
});
