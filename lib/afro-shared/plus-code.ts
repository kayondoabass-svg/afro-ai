/// <reference path="./open-location-code.d.ts" />
// Google Plus Codes. Public location information only — never proof of identity.
import lib from "open-location-code";

const olc = new lib.OpenLocationCode();
const clean = (code: string) => code.trim().toUpperCase();

export const isFullPlusCode = (code: string) => olc.isValid(clean(code)) && olc.isFull(clean(code));
export const isShortPlusCode = (code: string) => olc.isValid(clean(code)) && olc.isShort(clean(code));

/** Full code for a short one near a reference point, or null if either input is unusable. */
export function fullPlusCode(code: string, latitude: string, longitude: string): string | null {
  const lat = Number(latitude), lng = Number(longitude);
  if (!latitude.trim() || !longitude.trim() || !(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180) || !isShortPlusCode(code)) return null;
  return olc.recoverNearest(clean(code), lat, lng);
}

export const plusCodeMapUrl = (code: string) => `https://plus.codes/${encodeURIComponent(clean(code))}`;
