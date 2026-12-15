import { ProviderDriverKind, type ServerProviderUsageWindow } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  antigravityQuotaGroups,
  currentUsedPercent,
  deepSeekPricingPeriod,
  primaryQuotaWindow,
  quotaCardModel,
  quotaCountdown,
  quotaPace,
  quotaRows,
  shortQuotaCountdown,
} from "./usageQuotaCards.ts";

const now = Date.parse("2026-10-24T12:00:00.000Z");
const weekly: ServerProviderUsageWindow = {
  id: "weekly",
  kind: "weekly",
  label: "Weekly",
  usedPercent: 35,
  resetsAt: "2026-10-30T12:00:00.000Z",
  windowDurationMins: 7 * 24 * 60,
};

describe("DeepSeek pricing period", () => {
  it.each([
    ["2026-10-26T00:59:59Z", "off-peak"],
    ["2026-10-26T01:00:00Z", "peak"],
    ["2026-10-26T03:59:59Z", "peak"],
    ["2026-10-26T04:00:00Z", "off-peak"],
    ["2026-10-26T05:59:59Z", "off-peak"],
    ["2026-10-26T06:00:00Z", "peak"],
    ["2026-10-26T09:59:59Z", "peak"],
    ["2026-10-26T10:00:00Z", "off-peak"],
    ["2026-10-26T06:45:00+05:45", "peak"],
    ["2026-10-26T09:45:00+05:45", "off-peak"],
    ["2026-10-24T02:00:00Z", "off-peak"],
    ["2026-10-25T07:00:00Z", "off-peak"],
  ])("reports %s as %s using UTC weekdays and half-open peak windows", (timestamp, period) => {
    expect(deepSeekPricingPeriod(Date.parse(timestamp))).toBe(period);
  });

  it.each([
    "2026-01-01",
    "2026-02-23",
    "2026-04-06",
    "2026-05-05",
    "2026-06-19",
    "2026-09-25",
    "2026-10-07",
    "2026-10-10",
  ])("keeps holidays and adjusted working weekends off-peak on %s", (day) => {
    expect(deepSeekPricingPeriod(Date.parse(`${day}T02:00:00Z`))).toBe("off-peak");
  });

  it("does not guess peak pricing without a verified holiday calendar", () => {
    expect(deepSeekPricingPeriod(Date.parse("2027-01-04T02:00:00Z"))).toBeNull();
    expect(deepSeekPricingPeriod(Date.parse("2027-01-04T12:00:00Z"))).toBe("off-peak");
    expect(deepSeekPricingPeriod(NaN)).toBeNull();
  });
});

describe("quota summaries", () => {
  it("groups Gemini and Claude/GPT Antigravity allowances separately in display order", () => {
    const sharedWeekly: ServerProviderUsageWindow = {
      ...weekly,
      id: "3p-weekly",
      label: "Claude & GPT (shared) · Weekly",
      usedPercent: 60,
    };
    const sharedSession: ServerProviderUsageWindow = {
      ...sharedWeekly,
      id: "3p-5h",
      label: "Claude & GPT (shared) · 5-hour",
      kind: "session",
      windowDurationMins: 300,
    };
    const geminiWeekly: ServerProviderUsageWindow = {
      ...weekly,
      id: "gemini-weekly",
      label: "Gemini · Weekly",
      usedPercent: 15,
    };
    const geminiSession: ServerProviderUsageWindow = {
      ...geminiWeekly,
      id: "gemini-5h",
      label: "Gemini · 5-hour",
      kind: "session",
      windowDurationMins: 300,
    };
    const argonWeekly: ServerProviderUsageWindow = {
      ...weekly,
      id: "gemini-argon-wtu-weekly",
      label: "Gemini 4 Argon · Weekly",
      usedPercent: 80,
    };
    const claudeWeekly: ServerProviderUsageWindow = {
      ...sharedWeekly,
      id: "claude-weekly",
      label: "Claude · Weekly",
    };
    const gptWeekly: ServerProviderUsageWindow = {
      ...sharedWeekly,
      id: "gpt-weekly",
      label: "GPT · Weekly",
    };
    expect(
      antigravityQuotaGroups([
        sharedWeekly,
        sharedSession,
        geminiWeekly,
        geminiSession,
        argonWeekly,
        gptWeekly,
        claudeWeekly,
      ]),
    ).toEqual([
      { label: "Gemini 4 Argon", windows: [argonWeekly] },
      { label: "Gemini", windows: [geminiSession, geminiWeekly] },
      { label: "Claude & GPT (shared)", windows: [sharedSession, sharedWeekly] },
      { label: "Claude", windows: [claudeWeekly] },
      { label: "GPT", windows: [gptWeekly] },
    ]);
    expect(antigravityQuotaGroups([sharedWeekly])).toEqual([
      { label: "Claude & GPT (shared)", windows: [sharedWeekly] },
    ]);
  });

  it("preserves Antigravity quotas whose reset cadence is not reported", () => {
    const reported: ServerProviderUsageWindow = {
      id: "gemini-quota",
      label: "Gemini · Reported quota",
      kind: "other",
      usedPercent: 25,
    };
    expect(antigravityQuotaGroups([reported])).toEqual([{ label: "Gemini", windows: [reported] }]);
    expect(antigravityQuotaGroups([])).toEqual([]);
  });

  it("groups agy usage windows by bucket id when labels carry no family", () => {
    const geminiSession: ServerProviderUsageWindow = {
      ...weekly,
      id: "gemini-5h",
      kind: "session",
      label: "Session",
      windowDurationMins: 300,
    };
    const geminiWeekly: ServerProviderUsageWindow = { ...weekly, id: "gemini-weekly" };
    const sharedSession: ServerProviderUsageWindow = {
      ...weekly,
      id: "3p-5h",
      kind: "session",
      label: "Claude and GPT session",
      windowDurationMins: 300,
    };
    const sharedWeekly: ServerProviderUsageWindow = {
      ...weekly,
      id: "3p-weekly",
      label: "Claude and GPT weekly",
    };
    expect(
      antigravityQuotaGroups([sharedWeekly, geminiWeekly, sharedSession, geminiSession]),
    ).toEqual([
      { label: "Gemini", windows: [geminiSession, geminiWeekly] },
      { label: "Claude & GPT (shared)", windows: [sharedSession, sharedWeekly] },
    ]);
  });

  it("prioritizes the monthly Go allowance and the weekly Codex allowance", () => {
    const session: ServerProviderUsageWindow = { ...weekly, id: "session", kind: "session" };
    const monthly: ServerProviderUsageWindow = { ...weekly, id: "monthly", kind: "monthly" };
    expect(primaryQuotaWindow([session, weekly, monthly])).toBe(monthly);
    expect(primaryQuotaWindow([session, weekly])).toBe(weekly);
    expect(primaryQuotaWindow([])).toBeNull();
  });

  it("keeps the primary Codex and OpenCode Go allowance out of the bars", () => {
    const session: ServerProviderUsageWindow = {
      ...weekly,
      id: "session",
      kind: "session",
    };
    const monthly: ServerProviderUsageWindow = { ...weekly, id: "go_monthly", kind: "monthly" };

    expect(quotaCardModel(ProviderDriverKind.make("codex"), [session, weekly])).toMatchObject({
      primary: weekly,
      isOpenCodeGo: false,
      groups: [{ label: null, primary: null, windows: [session] }],
    });
    expect(
      quotaCardModel(ProviderDriverKind.make("opencode"), [session, weekly, monthly]),
    ).toMatchObject({
      primary: monthly,
      isOpenCodeGo: true,
      groups: [{ label: null, primary: null, windows: [session, weekly] }],
    });
    expect(quotaCardModel(ProviderDriverKind.make("claudeAgent"), [session, weekly])).toMatchObject(
      {
        groups: [{ windows: [weekly, session] }],
      },
    );
  });

  it("groups Antigravity model bars without repeating their weekly headline quotas", () => {
    const geminiSession: ServerProviderUsageWindow = {
      ...weekly,
      id: "gemini-5h",
      kind: "session",
      label: "Gemini · 5-hour",
    };
    const geminiWeekly: ServerProviderUsageWindow = {
      ...weekly,
      id: "gemini-weekly",
      label: "Gemini · Weekly",
    };

    expect(
      quotaCardModel(ProviderDriverKind.make("antigravity"), [geminiWeekly, geminiSession]),
    ).toMatchObject({
      primary: geminiWeekly,
      isAntigravity: true,
      groups: [{ label: "Gemini", primary: geminiWeekly, windows: [geminiSession] }],
    });
  });

  it("compares usage to elapsed quota time and divides remaining allowance across remaining days", () => {
    const pace = quotaPace(weekly, now);
    expect(pace?.remainingPercent).toBe(65);
    expect(pace?.dailyPercent).toBeCloseTo(65 / 6);
    expect(pace?.deltaPercent).toBeCloseTo(35 - 100 / 7);
  });

  it("measures pace from an observed window start instead of the nominal duration", () => {
    // A quota reset twice in a week: the real window began 3.5 days ago and ends in ~5.7 days.
    // The nominal 7-day duration would claim only 1.3 days elapsed and misreport "over pace".
    const anchored: ServerProviderUsageWindow = {
      ...weekly,
      usedPercent: 25,
      resetsAt: "2026-10-30T06:41:00.000Z",
      windowStartAt: "2026-10-20T18:00:00.000Z",
    };
    const pace = quotaPace(anchored, now);
    const realWindowMs = Date.parse(anchored.resetsAt!) - Date.parse(anchored.windowStartAt!);
    const elapsedMs = now - Date.parse(anchored.windowStartAt!);
    expect(pace?.deltaPercent).toBeCloseTo(25 - (elapsedMs / realWindowMs) * 100);
    expect(pace?.deltaPercent).toBeLessThan(0);
  });

  it("uses flat remaining allowance during the final day instead of inflating a daily budget", () => {
    const pace = quotaPace({ ...weekly, resetsAt: "2026-10-24T18:00:00.000Z" }, now);
    expect(pace?.dailyPercent).toBeNull();
    expect(pace?.remainingPercent).toBe(65);
  });

  it("does not invent a pace without a billing period or after a reset has passed", () => {
    expect(quotaPace({ ...weekly, windowDurationMins: undefined }, now)?.deltaPercent).toBeNull();
    expect(quotaPace({ ...weekly, resetsAt: undefined }, now)).toBeNull();
    expect(quotaPace({ ...weekly, resetsAt: "2026-10-24T12:00:00.000Z" }, now)).toBeNull();
    expect(quotaPace({ ...weekly, resetsAt: "invalid" }, now)).toBeNull();
  });

  it("keeps minutes visible in long countdowns and rounds a pending reset up", () => {
    expect(quotaCountdown("2026-10-30T13:42:00.000Z", now)).toBe("6d 1h 42m");
    expect(quotaCountdown("2026-10-24T12:00:01.000Z", now)).toBe("1m");
    expect(quotaCountdown("2026-10-24T12:00:00.000Z", now)).toBe("Awaiting reset");
    expect(quotaCountdown(undefined, now)).toBeNull();
  });
});

describe("compact quota rows", () => {
  const session: ServerProviderUsageWindow = {
    id: "session",
    kind: "session",
    label: "5h",
    usedPercent: 10,
    windowDurationMins: 300,
  };
  const monthly: ServerProviderUsageWindow = {
    id: "monthly",
    kind: "monthly",
    label: "Monthly",
    usedPercent: 58,
    windowDurationMins: 30 * 24 * 60,
  };

  it("lists the headline window with the others, longest first", () => {
    expect(quotaRows(weekly, [session]).map((window) => window.id)).toEqual(["weekly", "session"]);
    expect(quotaRows(monthly, [session, weekly]).map((window) => window.id)).toEqual([
      "monthly",
      "weekly",
      "session",
    ]);
    expect(quotaRows(weekly, [weekly, session]).map((window) => window.id)).toEqual([
      "weekly",
      "session",
    ]);
    expect(quotaRows(null, [session]).map((window) => window.id)).toEqual(["session"]);
  });

  it("keeps the two largest countdown units", () => {
    expect(shortQuotaCountdown("2026-11-06T09:54:00.000Z", now)).toBe("12d 21h");
    expect(shortQuotaCountdown("2026-10-24T16:53:00.000Z", now)).toBe("4h 53m");
    expect(shortQuotaCountdown("2026-10-24T12:23:00.000Z", now)).toBe("23m");
    expect(shortQuotaCountdown("2026-10-24T12:00:00.000Z", now)).toBe("Awaiting reset");
    expect(shortQuotaCountdown(undefined, now)).toBeNull();
  });
});

describe("current used percent", () => {
  it("treats a window past its reset as refilled", () => {
    expect(currentUsedPercent(weekly, now)).toBe(35);
    expect(currentUsedPercent({ ...weekly, resetsAt: "2026-10-24T12:00:00.000Z" }, now)).toBe(0);
    expect(currentUsedPercent({ ...weekly, resetsAt: undefined }, now)).toBe(35);
  });
});
