import { describe, expect, it } from "vitest";
import { parseProjects } from "../src/content/project-scanner";
import { matchesProjectFilters, shouldFilterByMinHourlyReward } from "../src/content/study-filters";
const settings = { minHourlyRewardUsd: 25, rejectPayPerResponse: false, includeQualifications: true, advancedKeywordFilterEnabled: false, advancedKeywordFilterKeywords: [] as string[] };
const parse = (p: object) => parseProjects(JSON.stringify({dashboardMerchTargeting:{projects:[{id:1,name:"Coding task",...p}]}}))![0];
describe("DataAnnotation project parsing and filters", () => {
  it("rejects malformed scans without treating them as an empty dashboard", () => {
    for (const raw of [null,"{", "{}", '{"dashboardMerchTargeting":{"projects":null}}']) expect(parseProjects(raw)).toBeNull();
    expect(parseProjects('{"dashboardMerchTargeting":{"projects":[]}}')).toEqual([]);
  });
  it("normalizes cents into USD hourly rates and stable string IDs", () => {
    const project = parse({payPerHourInCents:2500});
    expect(project).toMatchObject({id:"1",hourlyRateUsd:25,reward:"$25.00/hr",isPayPerResponse:false});
    expect(matchesProjectFilters(project,settings)).toBe(true);
    expect(matchesProjectFilters(parse({payPerHourInCents:1500}),settings)).toBe(false);
  });
  it("parses formatted hourly pay", () => { expect(parse({pay:"$40.00/hr"}).hourlyRateUsd).toBe(40); });
  it("allows per-response pay below hourly threshold unless rejected", () => {
    const project = parse({payPerResponseInCents:75});
    expect(project).toMatchObject({hourlyRateUsd:null,reward:"$0.75/task",isPayPerResponse:true});
    expect(matchesProjectFilters(project,settings)).toBe(true);
    expect(matchesProjectFilters(project,{...settings,rejectPayPerResponse:true})).toBe(false);
    expect(parse({pay:"$0.75/response"}).isPayPerResponse).toBe(true);
  });
  it("filters paid qualifications independently", () => {
    const project = parse({payPerHourInCents:4000,qualification:true});
    expect(matchesProjectFilters(project,settings)).toBe(true);
    expect(matchesProjectFilters(project,{...settings,includeQualifications:false})).toBe(false);
  });
  it("uses case-insensitive title keyword matching", () => {
    expect(matchesProjectFilters(parse({payPerHourInCents:4000}),{...settings,advancedKeywordFilterEnabled:true,advancedKeywordFilterKeywords:["CODING"]})).toBe(true);
    expect(matchesProjectFilters(parse({payPerHourInCents:4000}),{...settings,advancedKeywordFilterEnabled:true,advancedKeywordFilterKeywords:["writing"]})).toBe(false);
  });
  it("ignores unpaid listings", () => { expect(parseProjects('{"dashboardMerchTargeting":{"projects":[{"id":1,"name":"Unpaid"}]}}')).toEqual([]); });
  it("unknown hourly pay is not below a minimum", () => { expect(shouldFilterByMinHourlyReward(50,null)).toBe(false); });
});
