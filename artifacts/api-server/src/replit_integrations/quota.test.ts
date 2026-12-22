import { describe, expect, it } from "vitest";
import {
  DAILY_REQUEST_LIMITS,
  FREE_IMAGE_MONTHLY_LIMIT,
  FREE_IMAGE_WEEKLY_LIMIT,
  evaluateFreeImageCap,
} from "./quota";

describe("Free user weekly/monthly image quota (Task #203)", () => {
  it("caps free (starter) users at 5 images per week and 20 per month", () => {
    expect(FREE_IMAGE_WEEKLY_LIMIT).toBe(5);
    expect(FREE_IMAGE_MONTHLY_LIMIT).toBe(20);

    expect(evaluateFreeImageCap(0, 0).allowed).toBe(true);
    expect(evaluateFreeImageCap(4, 19).allowed).toBe(true);

    const hitWeek = evaluateFreeImageCap(5, 5);
    expect(hitWeek.allowed).toBe(false);
    expect(hitWeek.code).toBe("WEEKLY_IMAGE_QUOTA_REACHED");
    expect(hitWeek.error).toMatch(/5 images per week/i);

    const hitMonth = evaluateFreeImageCap(2, 20);
    expect(hitMonth.allowed).toBe(false);
    expect(hitMonth.code).toBe("MONTHLY_IMAGE_QUOTA_REACHED");
    expect(hitMonth.error).toMatch(/20 images per month/i);
  });

  it("keeps paid plan daily image quotas unchanged", () => {
    expect(DAILY_REQUEST_LIMITS.image.pro).toBe(50);
    expect(DAILY_REQUEST_LIMITS.image.business).toBe(200);
    expect(DAILY_REQUEST_LIMITS.image.payg).toBe(1000);
  });
});
