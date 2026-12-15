import type { ServerProvider, ServerProviderUsageWindow } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { elapsedShare, windowRefilled } from "./usageLimits.ts";

const DAY_MS = 86_400_000;
// https://en.bjhd.gov.cn/workinginhaidian/supportingservices/publicholidays/202512/t20251211_4797062.shtml
const DEEPSEEK_HOLIDAYS: Readonly<Record<number, readonly (readonly [string, string])[]>> = {
  2026: [
    ["2026-01-01", "2026-01-03"],
    ["2026-02-15", "2026-02-23"],
    ["2026-04-04", "2026-04-06"],
    ["2026-05-01", "2026-05-05"],
    ["2026-06-19", "2026-06-21"],
    ["2026-09-25", "2026-09-27"],
    ["2026-10-01", "2026-10-07"],
  ],
};
const ANTIGRAVITY_GROUP_ORDER = new Map([
  ["Gemini 4 Argon", 0],
  ["Gemini", 1],
  ["Claude & GPT (shared)", 2],
  ["Claude", 3],
  ["GPT", 4],
]);

export function deepSeekPricingPeriod(now: number) {
  if (!Number.isFinite(now)) return null;
  const date = DateTime.toDateUtc(DateTime.makeUnsafe(now));
  const day = date.getUTCDay();
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  const peakHours = (minutes >= 60 && minutes < 240) || (minutes >= 360 && minutes < 600);
  if (day === 0 || day === 6 || !peakHours) return "off-peak";

  // https://api-docs.deepseek.com/quick_start/pricing/ excludes Chinese public holidays.
  // Peak windows fall within the same calendar date in UTC and China (09:00–18:00).
  const holidays = DEEPSEEK_HOLIDAYS[date.getUTCFullYear()];
  if (holidays === undefined) return null;
  const today = date.toISOString().slice(0, 10);
  return holidays.some(([start, end]) => today >= start && today <= end) ? "off-peak" : "peak";
}

function antigravityGroupLabel(window: ServerProviderUsageWindow): string {
  // The agy usage probe labels windows by kind alone ("Weekly", "Claude and GPT session");
  // the family lives in the bucket id. Hub summaries still use "Family · Kind" labels.
  if (window.id.includes("argon")) return "Gemini 4 Argon";
  if (window.id.includes("carbon")) return "Gemini Carbon";
  if (window.id.startsWith("gemini")) return "Gemini";
  if (window.id.startsWith("3p") || window.label.startsWith("Claude and GPT")) {
    return "Claude & GPT (shared)";
  }
  return window.label.split(" · ")[0]?.trim() || window.label;
}

export function antigravityQuotaGroups(windows: readonly ServerProviderUsageWindow[]) {
  const groups = new Map<string, ServerProviderUsageWindow[]>();
  for (const window of windows) {
    const label = antigravityGroupLabel(window);
    const group = groups.get(label);
    if (group) group.push(window);
    else groups.set(label, [window]);
  }
  // Hermes has no toSorted, so both sorts copy first.
  const order = (label: string) =>
    ANTIGRAVITY_GROUP_ORDER.get(label) ?? ANTIGRAVITY_GROUP_ORDER.size;
  return [...groups]
    .sort(([left], [right]) => order(left) - order(right))
    .map(([label, groupWindows]) => ({
      label,
      windows: [...groupWindows].sort(
        (left, right) =>
          (left.windowDurationMins ?? Infinity) - (right.windowDurationMins ?? Infinity),
      ),
    }));
}

export function primaryQuotaWindow(windows: readonly ServerProviderUsageWindow[]) {
  return (
    windows.find((window) => window.kind === "monthly") ??
    windows.find((window) => window.kind === "weekly") ??
    windows.find((window) => window.kind === "session") ??
    windows[0] ??
    null
  );
}

export interface QuotaCardGroup {
  readonly label: string | null;
  readonly primary: ServerProviderUsageWindow | null;
  readonly windows: readonly ServerProviderUsageWindow[];
}

export interface QuotaCardModel {
  readonly primary: ServerProviderUsageWindow;
  readonly isAntigravity: boolean;
  readonly isOpenCodeGo: boolean;
  readonly groups: readonly QuotaCardGroup[];
}

/**
 * The compact card shows one headline allowance for Codex and OpenCode Go.
 * Their other allowances stay visible as bars instead of repeating the headline.
 */
export function quotaCardModel(
  driver: ServerProvider["driver"],
  windows: readonly ServerProviderUsageWindow[],
): QuotaCardModel | null {
  const primary = primaryQuotaWindow(windows);
  if (primary === null) return null;
  const isAntigravity = driver === "antigravity";
  const isOpenCodeGo = driver === "opencode" && primary.id.startsWith("go_");
  const supporting = windows.filter((window) => window !== primary);
  const summaryOnly = supporting.length > 0 && (driver === "codex" || isOpenCodeGo);
  const barWindows = summaryOnly ? supporting : [primary, ...supporting];
  const groups = isAntigravity
    ? antigravityQuotaGroups(windows).map((group) => ({
        ...group,
        primary: primaryQuotaWindow(group.windows),
        windows: group.windows.filter((window) => window.kind !== "weekly"),
      }))
    : [{ label: null, primary: null, windows: barWindows }];
  return { primary, isAntigravity, isOpenCodeGo, groups };
}

export function quotaPace(window: ServerProviderUsageWindow, now: number) {
  const resetAt = window.resetsAt === undefined ? NaN : Date.parse(window.resetsAt);
  if (!Number.isFinite(resetAt) || resetAt <= now) return null;
  const daysLeft = (resetAt - now) / DAY_MS;
  const remaining = 100 - window.usedPercent;
  // A tracked start beats the nominal duration: quota resets need not be evenly spaced.
  const startAt = window.windowStartAt === undefined ? NaN : Date.parse(window.windowStartAt);
  const elapsed =
    Number.isFinite(startAt) && resetAt > startAt
      ? Math.max(0, Math.min(1, (now - startAt) / (resetAt - startAt)))
      : elapsedShare(window, now);
  return {
    remainingPercent: remaining,
    dailyPercent: daysLeft >= 1 ? remaining / daysLeft : null,
    deltaPercent: elapsed === null ? null : window.usedPercent - elapsed * 100,
  };
}

/** Every window of a card or group as one row: the headline window too, longest window first. */
export function quotaRows(
  primary: ServerProviderUsageWindow | null,
  windows: readonly ServerProviderUsageWindow[],
) {
  const rows = primary === null || windows.includes(primary) ? [...windows] : [primary, ...windows];
  return rows.sort(
    (left, right) => (right.windowDurationMins ?? -1) - (left.windowDurationMins ?? -1),
  );
}

export function currentUsedPercent(window: ServerProviderUsageWindow, now: number) {
  return windowRefilled(window, now) ? 0 : window.usedPercent;
}

export function shortQuotaCountdown(resetsAt: string | undefined, now: number) {
  const countdown = quotaCountdown(resetsAt, now);
  return countdown === null || countdown === "Awaiting reset"
    ? countdown
    : countdown.split(" ").slice(0, 2).join(" ");
}

export function quotaCountdown(resetsAt: string | undefined, now: number) {
  const resetAt = resetsAt === undefined ? NaN : Date.parse(resetsAt);
  if (!Number.isFinite(resetAt)) return null;
  const totalMinutes = Math.ceil((resetAt - now) / 60_000);
  if (totalMinutes <= 0) return "Awaiting reset";
  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor((totalMinutes % 1_440) / 60);
  const minutes = totalMinutes % 60;
  return [days ? `${days}d` : null, hours ? `${hours}h` : null, minutes ? `${minutes}m` : null]
    .filter((part) => part !== null)
    .join(" ");
}
