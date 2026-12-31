export const KEYO_CHANNELS = ["web", "desktop", "cli"] as const;
export const KEYO_SYSTEMS = ["windows", "macos", "linux", "android", "ios", "other"] as const;
/** Countries with fewer opted-in downloads than this are never shown. */
export const KEYO_COUNTRY_THRESHOLD = 10;
export const KEYO_COUNT_DISCLAIMER = "Opt-in, self-reported download counts. They are not total downloads, active users, installations or regional market share, and can be repeated or inflated.";

export interface KeyoModelBreakdown {
  trackingSince: string;
  total: number;
  rows: { modelId: string; format: string; channel: string; os: string; last30: number; total: number }[];
  countries: { country: string; count: number }[];
}
