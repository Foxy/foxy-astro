import type { PortalSettings } from "./types";

/** The days a date may fall on: weekdays (Monday = 1) or days of the month. */
export interface AllowedDays {
  type: "day" | "month";
  days: number[];
}

/** What a customer may pick as the next payment date. */
export interface NextDateConstraints {
  /** Frequency from today, such as `1w`: the date must be later than this. */
  min?: string;
  /** Frequency from today, such as `2w`: the date must be earlier than this. */
  max?: string;
  /** Dates (`YYYY-MM-DD`) or inclusive ranges (`YYYY-MM-DD..YYYY-MM-DD`). */
  disallowedDates?: string[];
  /** One entry per kind of limit; a date must satisfy all of them. */
  allowedDays?: AllowedDays[];
}

type Rule = Record<string, unknown>;

const DAY = 86_400_000;

/** Approximate length of a frequency in milliseconds, or null if it is not one. */
function frequencyTime(frequency: unknown): number | null {
  if (typeof frequency !== "string") return null;
  if (frequency === ".5m") return (31 * DAY) / 2;
  const match = /^([0-9]{1,3})([ymwd])$/.exec(frequency);
  if (!match) return null;
  const unit = { y: 365 * DAY, m: 31 * DAY, w: 7 * DAY, d: DAY }[match[2]]!;
  return Number(match[1]) * unit;
}

/**
 * The rules among `rules` whose query matches `subscription`. JSONata is
 * loaded on first use, so a store without rules never downloads it. A query
 * that cannot be parsed or throws while running does not match.
 */
async function applying(
  rules: unknown,
  subscription: unknown,
): Promise<Rule[]> {
  if (!Array.isArray(rules) || rules.length === 0) return [];
  const { default: jsonata } = await import("jsonata");
  return rules.filter((rule): rule is Rule => {
    if (!rule || typeof rule !== "object") return false;
    const query = (rule as Rule).jsonata_query;
    if (typeof query !== "string") return false;
    try {
      return Boolean(jsonata(query).evaluate(subscription));
    } catch {
      return false;
    }
  });
}

/**
 * The frequencies the store lets the customer switch `subscription` to: the
 * values of every rule that applies to it, without repeats, in rule order.
 */
export async function allowedFrequencies(
  settings: PortalSettings,
  subscription: unknown,
): Promise<string[]> {
  const rules = settings?.subscriptions?.allow_frequency_modification;
  const result: string[] = [];
  for (const rule of await applying(rules, subscription)) {
    if (!Array.isArray(rule.values)) continue;
    for (const value of rule.values) {
      if (typeof value === "string" && !result.includes(value)) {
        result.push(value);
      }
    }
  }
  return result;
}

/**
 * Whether and how the customer may change the next payment date of
 * `subscription`: `true` for any date, `false` for none, otherwise the
 * limits of all rules that apply to it, combined to be as permissive as any
 * single rule. Applying rules that limit nothing give `false`.
 */
export async function nextDateConstraints(
  settings: PortalSettings,
  subscription: unknown,
): Promise<NextDateConstraints | boolean> {
  const config = settings?.subscriptions?.allow_next_date_modification;
  if (typeof config === "boolean") return config;

  const merged: NextDateConstraints = {};
  const dayLists = new Map<AllowedDays["type"], number[]>();
  for (const rule of await applying(config, subscription)) {
    const { min, max } = rule;
    const minTime = min === undefined ? null : frequencyTime(min);
    const maxTime = max === undefined ? null : frequencyTime(max);
    // A rule with a limit nobody can read is left out, which can only make
    // the result stricter.
    if (
      (min !== undefined && minTime === null) ||
      (max !== undefined && maxTime === null)
    ) {
      continue;
    }
    if (
      minTime !== null &&
      (!merged.min || minTime < frequencyTime(merged.min)!)
    ) {
      merged.min = min as string;
    }
    if (
      maxTime !== null &&
      (!merged.max || maxTime > frequencyTime(merged.max)!)
    ) {
      merged.max = max as string;
    }

    if (Array.isArray(rule.disallowed_dates)) {
      const dates = (merged.disallowedDates ??= []);
      for (const date of rule.disallowed_dates) {
        if (typeof date === "string" && !dates.includes(date)) dates.push(date);
      }
    }

    const allowed = rule.allowed_days as Partial<AllowedDays> | undefined;
    if (
      allowed &&
      (allowed.type === "day" || allowed.type === "month") &&
      Array.isArray(allowed.days)
    ) {
      const days = dayLists.get(allowed.type) ?? [];
      for (const day of allowed.days) {
        if (typeof day === "number" && !days.includes(day)) days.push(day);
      }
      dayLists.set(allowed.type, days);
    }
  }
  if (dayLists.size > 0) {
    merged.allowedDays = [...dayLists].map(([type, days]) => ({ type, days }));
  }
  if (merged.disallowedDates?.length === 0) delete merged.disallowedDates;
  return Object.keys(merged).length === 0 ? false : merged;
}

/** Local midnight of a `YYYY-MM-DD` date, or null when it is not a real date. */
function parseDate(value: string): Date | null {
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = [match[1], match[2], match[3]].map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
    ? date
    : null;
}

/** `YYYY-MM-DD` for the local calendar date of `date`. */
export function formatDate(date: Date): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Whether `date` (`YYYY-MM-DD`) may be the next payment date under
 * `constraints`. It must be later than now plus `min` and earlier than now
 * plus `max`, outside the disallowed dates and ranges, and on an allowed day.
 * Sunday counts as day 7 and as day 0.
 */
export function isDateAllowed(
  date: string,
  constraints: NextDateConstraints,
  today: Date = new Date(),
): boolean {
  const value = parseDate(date);
  if (!value) return false;
  const time = value.getTime();

  for (const { type, days } of constraints.allowedDays ?? []) {
    const actual = type === "month" ? value.getDate() : value.getDay();
    const accepted = days.some((day) =>
      type === "day" && day === 7 ? actual === 0 : day === actual,
    );
    if (!accepted) return false;
  }

  for (const entry of constraints.disallowedDates ?? []) {
    const [from, to] = entry.split("..").map(parseDate);
    if (!from) continue;
    if (time === from.getTime()) return false;
    if (to && time >= from.getTime() && time <= to.getTime()) return false;
  }

  const min = frequencyTime(constraints.min);
  if (min !== null && today.getTime() + min >= time) return false;
  const max = frequencyTime(constraints.max);
  if (max !== null && today.getTime() + max <= time) return false;
  return true;
}

/**
 * The first and last dates `isDateAllowed` accepts on account of `min` and
 * `max` alone, for the `min` and `max` of a date input. A bound with no
 * limit is left out.
 */
export function dateBounds(
  constraints: NextDateConstraints,
  today: Date = new Date(),
): { min?: string; max?: string } {
  const bounds: { min?: string; max?: string } = {};
  const min = frequencyTime(constraints.min);
  if (min !== null) {
    const limit = new Date(today.getTime() + min);
    const first = startOfDay(limit);
    if (first.getTime() <= limit.getTime()) first.setDate(first.getDate() + 1);
    bounds.min = formatDate(first);
  }
  const max = frequencyTime(constraints.max);
  if (max !== null) {
    const limit = new Date(today.getTime() + max);
    const last = startOfDay(limit);
    if (last.getTime() >= limit.getTime()) last.setDate(last.getDate() - 1);
    bounds.max = formatDate(last);
  }
  return bounds;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}
