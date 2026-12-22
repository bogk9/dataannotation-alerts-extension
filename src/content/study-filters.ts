export interface ProjectInfo {
  id: string; title: string; reward: string; url: string; postedAt: string;
  hourlyRateUsd: number | null; isPayPerResponse: boolean; isQualification: boolean;
}
export interface ProjectFilters {
  minHourlyRewardUsd: number; rejectPayPerResponse: boolean; includeQualifications: boolean;
  advancedKeywordFilterEnabled: boolean; advancedKeywordFilterKeywords: string[];
}
export function shouldFilterByMinHourlyReward(min: number, hourly: number | null): boolean {
  return Number.isFinite(min) && min > 0 && hourly !== null && Number.isFinite(hourly) && hourly < min;
}
export function matchesProjectFilters(project: ProjectInfo, settings: ProjectFilters): boolean {
  if (shouldFilterByMinHourlyReward(settings.minHourlyRewardUsd, project.hourlyRateUsd)) return false;
  if (settings.rejectPayPerResponse && project.isPayPerResponse) return false;
  if (!settings.includeQualifications && project.isQualification) return false;
  const words = settings.advancedKeywordFilterKeywords.map(w => w.trim().toLowerCase()).filter(Boolean);
  return !settings.advancedKeywordFilterEnabled || !words.length || words.every(w => project.title.toLowerCase().includes(w));
}
