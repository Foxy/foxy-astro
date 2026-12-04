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
  // Queries see the subscription's own fields only, not its links or the
  // embedded resources that were zoomed in for display.
  let target = subscription;
  if (subscription && typeof subscription === "object") {
    const { _embedded, _links, ...own } = subscription as Rule;
    void _embedded;
    void _links;
    target = own;
  }
  return rules.filter((rule): rule is Rule => {
    if (!rule || typeof rule !== "object") return false;
    const query = (rule as Rule).jsonata_query;
    if (typeof query !== "string") return false;
    try {
      return Boolean(jsonata(query).evaluate(target));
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
    const minTime = isAbsent(min) ? null : frequencyTime(min);
    const maxTime = isAbsent(max) ? null : frequencyTime(max);
    // A limit that is there but unreadable cannot be honoured, so no date
    // may be chosen: dropping only that rule would let through dates its
    // other limits forbid.
    if (
      (!isAbsent(min) && minTime === null) ||
      (!isAbsent(max) && maxTime === null)
    ) {
      return false;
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
        // An entry that is not text cannot be read, so it is kept as an
        // empty entry, which `isDateAllowed` treats as blocking every date.
        const entry = typeof date === "string" ? date : "";
        if (!dates.includes(entry)) dates.push(entry);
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

const isAbsent = (value: unknown) =>
  value === undefined || value === null || value === "";

interface Ymd {
  year: number;
  month: number;
  day: number;
}

/** The date, or null when the numbers are not a real calendar date. */
function ymd(year: number, month: number, day: number): Ymd | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? { year, month, day }
    : null;
}

/** A `YYYY-MM-DD` date, or null when it is not a real date. */
function parseDate(value: string): Ymd | null {
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(value);
  return match
    ? ymd(Number(match[1]), Number(match[2]), Number(match[3]))
    : null;
}

/** Like `parseDate`, but also takes numbers without zero padding. */
function parseEntryDate(value: string): Ymd | null {
  const parts = value.split("-").map((part) => parseInt(part, 10));
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return ymd(parts[0], parts[1], parts[2]);
}

/** Orders dates without any time zone involved. */
const dayKey = (date: Ymd) => date.year * 10000 + date.month * 100 + date.day;

/** `YYYY-MM-DD` for the local calendar date of `date`. */
export function formatDate(date: Date): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Whether `date` (`YYYY-MM-DD`) may be the next payment date under
 * `constraints`. It must be later than now plus `min` and earlier than now
 * plus `max`, outside the disallowed dates and ranges, and on an allowed day.
 * A disallowed entry that cannot be read blocks every date.
 *
 * Sunday counts as day 7 and as day 0. The store's settings number Sunday 7.
 * When the store refuses a date, the element shows the store's message.
 *
 * The store may start its day at a different midnight than the browser, so
 * `min` and `max` are checked against the date's midnight in the browser's
 * zone and in UTC, and the date must pass both. At the edges that can be up to
 * a day stricter than the store; it is never looser than either reading.
 */
export function isDateAllowed(
  date: string,
  constraints: NextDateConstraints,
  today: Date = new Date(),
): boolean {
  const value = parseDate(date);
  if (!value) return false;
  const key = dayKey(value);

  for (const { type, days } of constraints.allowedDays ?? []) {
    const actual =
      type === "month"
        ? value.day
        : new Date(
            Date.UTC(value.year, value.month - 1, value.day),
          ).getUTCDay();
    const accepted = days.some((day) =>
      type === "day" && day === 7 ? actual === 0 : day === actual,
    );
    if (!accepted) return false;
  }

  for (const entry of constraints.disallowedDates ?? []) {
    const [first, last, ...rest] = entry.split("..");
    const from = parseEntryDate(first);
    const to = last === undefined ? null : parseEntryDate(last);
    if (!from || (last !== undefined && !to) || rest.length > 0) return false;
    if (key === dayKey(from)) return false;
    if (to && key >= dayKey(from) && key <= dayKey(to)) return false;
  }

  const times = [
    new Date(value.year, value.month - 1, value.day).getTime(),
    Date.UTC(value.year, value.month - 1, value.day),
  ];
  const min = frequencyTime(constraints.min);
  if (min !== null && times.some((time) => today.getTime() + min >= time)) {
    return false;
  }
  const max = frequencyTime(constraints.max);
  if (max !== null && times.some((time) => today.getTime() + max <= time)) {
    return false;
  }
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
  // Both readings of midnight, as in `isDateAllowed`: the later first date
  // and the earlier last date. `YYYY-MM-DD` strings sort like dates.
  const min = frequencyTime(constraints.min);
  if (min !== null) {
    const limit = new Date(today.getTime() + min);
    const local = startOfDay(limit);
    if (local.getTime() <= limit.getTime()) local.setDate(local.getDate() + 1);
    const utc = startOfUtcDay(limit);
    const utcFirst = utc <= limit.getTime() ? utc + DAY : utc;
    bounds.min = [formatDate(local), formatUtc(utcFirst)].sort()[1];
  }
  const max = frequencyTime(constraints.max);
  if (max !== null) {
    const limit = new Date(today.getTime() + max);
    const local = startOfDay(limit);
    if (local.getTime() >= limit.getTime()) local.setDate(local.getDate() - 1);
    const utc = startOfUtcDay(limit);
    const utcLast = utc >= limit.getTime() ? utc - DAY : utc;
    bounds.max = [formatDate(local), formatUtc(utcLast)].sort()[0];
  }
  return bounds;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Milliseconds at UTC midnight of the UTC date of `date`. */
function startOfUtcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** `YYYY-MM-DD` for the UTC date of a time in milliseconds. */
function formatUtc(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}
