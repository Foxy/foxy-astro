import { describe, expect, it } from "vitest";
import {
  allowedFrequencies,
  dateBounds,
  isDateAllowed,
  nextDateConstraints,
  type NextDateConstraints,
} from "./rules";
import type { PortalSettings } from "./types";

type Subs = PortalSettings["subscriptions"];

function settings(subscriptions: Partial<Subs> = {}): PortalSettings {
  return {
    allowed_origins: [],
    session_lifespan_in_minutes: 60,
    subscriptions: {
      allow_frequency_modification: [],
      allow_next_date_modification: [],
      ...subscriptions,
    },
  };
}

const sub = { frequency: "1m", is_active: true };

describe("allowedFrequencies", () => {
  it("is empty when there are no rules", async () => {
    expect(await allowedFrequencies(settings(), sub)).toEqual([]);
  });

  it("is empty when the settings carry no subscription section", async () => {
    const bare = { allowed_origins: [] } as unknown as PortalSettings;
    expect(await allowedFrequencies(bare, sub)).toEqual([]);
  });

  it("takes the values of a rule whose query is *", async () => {
    const s = settings({
      allow_frequency_modification: [
        { jsonata_query: "*", values: ["1m", "2m"] },
      ],
    });
    expect(await allowedFrequencies(s, sub)).toEqual(["1m", "2m"]);
  });

  it("joins the values of every applying rule without repeats, in order", async () => {
    const s = settings({
      allow_frequency_modification: [
        { jsonata_query: "*", values: ["1m"] },
        { jsonata_query: "*", values: ["1m", "1y"] },
      ],
    });
    expect(await allowedFrequencies(s, sub)).toEqual(["1m", "1y"]);
  });

  it("applies a rule only to the subscriptions its query matches", async () => {
    const s = settings({
      allow_frequency_modification: [
        { jsonata_query: 'frequency = "1w"', values: ["2w"] },
        { jsonata_query: "*", values: ["1m"] },
      ],
    });
    expect(await allowedFrequencies(s, { frequency: "1w" })).toEqual([
      "2w",
      "1m",
    ]);
    expect(await allowedFrequencies(s, { frequency: "1y" })).toEqual(["1m"]);
  });

  it("runs in a zone that is not UTC, so date tests can tell local from UTC", () => {
    expect(new Date(2027, 0, 7).getTimezoneOffset()).toBe(480);
  });

  it("does not let queries see _embedded or _links, but leaves the object alone", async () => {
    const s = settings({
      allow_frequency_modification: [
        { jsonata_query: "$exists(_embedded)", values: ["3m"] },
        { jsonata_query: "$exists(_links)", values: ["4m"] },
        { jsonata_query: "$exists(frequency)", values: ["1m"] },
      ],
    });
    const zoomed = {
      frequency: "1m",
      _links: { self: { href: "https://shop.example.com/x" } },
      _embedded: { "fx:transaction_template": { currency_code: "EUR" } },
    };
    expect(await allowedFrequencies(s, zoomed)).toEqual(["1m"]);
    expect(Object.keys(zoomed)).toEqual(["frequency", "_links", "_embedded"]);
  });

  it("skips a rule whose query is not valid JSONata, without throwing", async () => {
    const s = settings({
      allow_frequency_modification: [
        { jsonata_query: "((( not valid", values: ["9m"] },
        { jsonata_query: "*", values: ["1m"] },
      ],
    });
    expect(await allowedFrequencies(s, sub)).toEqual(["1m"]);
  });

  it("skips a rule whose query throws while it runs", async () => {
    const s = settings({
      allow_frequency_modification: [
        { jsonata_query: '$error("boom")', values: ["9m"] },
        { jsonata_query: "*", values: ["1m"] },
      ],
    });
    expect(await allowedFrequencies(s, sub)).toEqual(["1m"]);
  });

  it("skips a rule that has no values or no query", async () => {
    const s = settings({
      allow_frequency_modification: [
        { jsonata_query: "*" },
        { values: ["2m"] },
        null,
      ] as never,
    });
    expect(await allowedFrequencies(s, sub)).toEqual([]);
  });
});

describe("nextDateConstraints", () => {
  const rule = (extra: Record<string, unknown>) => ({
    jsonata_query: "*",
    ...extra,
  });

  it("is false when there are no rules", async () => {
    expect(await nextDateConstraints(settings(), sub)).toBe(false);
  });

  it("is true when every date is allowed", async () => {
    const s = settings({ allow_next_date_modification: true });
    expect(await nextDateConstraints(s, sub)).toBe(true);
  });

  it("is false when changes are forbidden", async () => {
    const s = settings({ allow_next_date_modification: false });
    expect(await nextDateConstraints(s, sub)).toBe(false);
  });

  it("is false when no rule applies to the subscription", async () => {
    const s = settings({
      allow_next_date_modification: [
        rule({ jsonata_query: 'frequency = "1w"', min: "1d" }),
      ],
    });
    expect(await nextDateConstraints(s, sub)).toBe(false);
  });

  it("is false when the applying rules limit nothing", async () => {
    const s = settings({ allow_next_date_modification: [rule({})] });
    expect(await nextDateConstraints(s, sub)).toBe(false);
  });

  it("picks the smallest min and the largest max", async () => {
    const s = settings({
      allow_next_date_modification: [
        rule({ min: "2w", max: "6m" }),
        rule({ min: "1w", max: "1y" }),
      ],
    });
    expect(await nextDateConstraints(s, sub)).toEqual({
      min: "1w",
      max: "1y",
    });
  });

  it("compares frequencies by length, not by their digits", async () => {
    const s = settings({
      allow_next_date_modification: [
        rule({ min: "10d", max: "1m" }),
        rule({ min: "2w", max: "3w" }),
      ],
    });
    // 10d < 2w; 1m > 3w.
    expect(await nextDateConstraints(s, sub)).toEqual({
      min: "10d",
      max: "1m",
    });
  });

  it("merges disallowed dates and allowed days per type", async () => {
    const s = settings({
      allow_next_date_modification: [
        rule({
          disallowed_dates: ["2027-01-01"],
          allowed_days: { type: "day", days: [1, 2] },
        }),
        rule({
          disallowed_dates: ["2027-01-01", "2027-02-01..2027-02-03"],
          allowed_days: { type: "day", days: [2, 3] },
        }),
        rule({ allowed_days: { type: "month", days: [15] } }),
      ],
    });
    expect(await nextDateConstraints(s, sub)).toEqual({
      disallowedDates: ["2027-01-01", "2027-02-01..2027-02-03"],
      allowedDays: [
        { type: "day", days: [1, 2, 3] },
        { type: "month", days: [15] },
      ],
    });
  });

  it("ignores rules that do not apply when merging", async () => {
    const s = settings({
      allow_next_date_modification: [
        rule({ min: "1w" }),
        rule({ jsonata_query: 'frequency = "1y"', min: "1d", max: "5y" }),
      ],
    });
    expect(await nextDateConstraints(s, sub)).toEqual({ min: "1w" });
  });

  it("skips a rule with an invalid query without throwing", async () => {
    const s = settings({
      allow_next_date_modification: [
        rule({ jsonata_query: "(((", min: "1d" }),
        rule({ max: "1y" }),
      ],
    });
    expect(await nextDateConstraints(s, sub)).toEqual({ max: "1y" });
  });

  it.each([
    ["min", { min: "soon" }],
    ["max", { max: "1 year" }],
    ["min that is a number", { min: 7 }],
  ])(
    "allows no date change when an applying rule has an unreadable %s",
    async (_name, bad) => {
      const s = settings({
        allow_next_date_modification: [
          rule({ ...bad, disallowed_dates: ["2027-01-01"] }),
          rule({ max: "6m" }),
        ],
      });
      expect(await nextDateConstraints(s, sub)).toBe(false);
    },
  );

  it("ignores an unreadable min or max in a rule that does not apply", async () => {
    const s = settings({
      allow_next_date_modification: [
        rule({ jsonata_query: 'frequency = "1y"', min: "soon" }),
        rule({ max: "6m" }),
      ],
    });
    expect(await nextDateConstraints(s, sub)).toEqual({ max: "6m" });
  });

  it.each([[null], [""], [undefined]])(
    "treats a min or max of %j as absent",
    async (empty) => {
      const s = settings({
        allow_next_date_modification: [
          rule({ min: empty, max: empty, disallowed_dates: ["2027-01-01"] }),
        ],
      });
      expect(await nextDateConstraints(s, sub)).toEqual({
        disallowedDates: ["2027-01-01"],
      });
    },
  );

  it.each([[20300301], [null], [{ date: "2030-03-01" }], [["2030-03-01"]]])(
    "blocks every date when a disallowed entry is not a string (%j)",
    async (entry) => {
      const s = settings({
        allow_next_date_modification: [
          rule({ disallowed_dates: ["2027-01-01", entry] }),
        ],
      });
      const constraints = await nextDateConstraints(s, sub);
      expect(constraints).not.toBe(false);
      expect(constraints).not.toBe(true);
      const today = new Date(2027, 0, 7, 9, 30);
      for (const date of ["2027-01-09", "2030-03-01", "2030-06-01"]) {
        expect(
          isDateAllowed(date, constraints as NextDateConstraints, today),
        ).toBe(false);
      }
    },
  );
});

describe("isDateAllowed", () => {
  // Thursday 2027-01-07, 09:30 local time.
  const today = new Date(2027, 0, 7, 9, 30);

  it("rejects a date that is not YYYY-MM-DD or does not exist", () => {
    expect(isDateAllowed("", {}, today)).toBe(false);
    expect(isDateAllowed("next week", {}, today)).toBe(false);
    expect(isDateAllowed("2027-02-30", {}, today)).toBe(false);
    expect(isDateAllowed("2027-1-5", {}, today)).toBe(false);
  });

  it("accepts any real date when nothing limits it", () => {
    expect(isDateAllowed("2030-06-01", {}, today)).toBe(true);
  });

  it("rejects a date equal to today + min, and accepts the day after", () => {
    const c = { min: "1w" };
    expect(isDateAllowed("2027-01-13", c, today)).toBe(false);
    expect(isDateAllowed("2027-01-14", c, today)).toBe(false);
    expect(isDateAllowed("2027-01-15", c, today)).toBe(true);
  });

  it("rejects a date equal to today + max, and accepts the day before", () => {
    const c = { max: "2w" };
    expect(isDateAllowed("2027-01-21", c, today)).toBe(true);
    expect(isDateAllowed("2027-01-22", c, today)).toBe(false);
    expect(isDateAllowed("2027-01-23", c, today)).toBe(false);
  });

  it("measures twice-a-month as half a month", () => {
    // 15.5 days from 2027-01-07 09:30 (17:30 UTC) is 2027-01-22 21:30 local,
    // 2027-01-23 05:30 UTC. Both readings must pass, so 01-23 is out.
    const c = { min: ".5m" };
    expect(isDateAllowed("2027-01-22", c, today)).toBe(false);
    expect(isDateAllowed("2027-01-23", c, today)).toBe(false);
    expect(isDateAllowed("2027-01-24", c, today)).toBe(true);
  });

  it("passes min and max only when both local and UTC midnight pass", () => {
    // 20:00 local on 2027-01-07 is 04:00 UTC on 01-08. One week on is
    // 01-14 20:00 local = 01-15 04:00 UTC.
    const evening = new Date(2027, 0, 7, 20, 0);
    const min = { min: "1w" };
    expect(isDateAllowed("2027-01-15", min, evening)).toBe(false);
    expect(isDateAllowed("2027-01-16", min, evening)).toBe(true);
    // Two weeks on is 01-21 20:00 local = 01-22 04:00 UTC.
    const max = { max: "2w" };
    expect(isDateAllowed("2027-01-21", max, evening)).toBe(true);
    expect(isDateAllowed("2027-01-22", max, evening)).toBe(false);
  });

  it("rejects a disallowed date and a date inside a disallowed range", () => {
    const c = {
      disallowedDates: ["2027-03-01", "2027-01-10..2027-01-12"],
    };
    expect(isDateAllowed("2027-03-01", c, today)).toBe(false);
    expect(isDateAllowed("2027-01-10", c, today)).toBe(false);
    expect(isDateAllowed("2027-01-11", c, today)).toBe(false);
    expect(isDateAllowed("2027-01-12", c, today)).toBe(false);
    expect(isDateAllowed("2027-01-09", c, today)).toBe(true);
    expect(isDateAllowed("2027-01-13", c, today)).toBe(true);
  });

  it("reads dates without zero padding, alone and in ranges", () => {
    const c = { disallowedDates: ["2027-3-5", "2027-1-10..2027-1-12"] };
    expect(isDateAllowed("2027-03-05", c, today)).toBe(false);
    expect(isDateAllowed("2027-01-11", c, today)).toBe(false);
    expect(isDateAllowed("2027-03-06", c, today)).toBe(true);
    expect(isDateAllowed("2027-01-13", c, today)).toBe(true);
  });

  it.each([["whenever"], ["2027-01-10..oops"], ["oops..2027-01-10"], [""]])(
    "blocks every date when a disallowed entry (%j) cannot be read",
    (entry) => {
      const c = { disallowedDates: ["2027-03-01", entry] };
      expect(isDateAllowed("2027-01-09", c, today)).toBe(false);
      expect(isDateAllowed("2030-06-01", c, today)).toBe(false);
    },
  );

  it("allows only the given days of the week, Monday being 1", () => {
    const c = { allowedDays: [{ type: "day" as const, days: [1, 3] }] };
    // 2027-01-11 is a Monday, 01-13 a Wednesday, 01-12 a Tuesday.
    expect(isDateAllowed("2027-01-11", c, today)).toBe(true);
    expect(isDateAllowed("2027-01-13", c, today)).toBe(true);
    expect(isDateAllowed("2027-01-12", c, today)).toBe(false);
  });

  it.each([[7], [0]])("accepts a Sunday when the days contain %i", (sunday) => {
    const c = { allowedDays: [{ type: "day" as const, days: [sunday] }] };
    // 2027-01-10 is a Sunday.
    expect(isDateAllowed("2027-01-10", c, today)).toBe(true);
    expect(isDateAllowed("2027-01-11", c, today)).toBe(false);
  });

  it("allows only the given days of the month", () => {
    const c = { allowedDays: [{ type: "month" as const, days: [1, 15] }] };
    expect(isDateAllowed("2027-02-15", c, today)).toBe(true);
    expect(isDateAllowed("2027-03-01", c, today)).toBe(true);
    expect(isDateAllowed("2027-02-14", c, today)).toBe(false);
  });

  it("requires every kind of limit to hold at once", () => {
    const c = {
      allowedDays: [
        { type: "day" as const, days: [1] },
        { type: "month" as const, days: [11] },
      ],
    };
    // Monday 2027-01-11 passes both; Monday 2027-01-18 fails the month rule.
    expect(isDateAllowed("2027-01-11", c, today)).toBe(true);
    expect(isDateAllowed("2027-01-18", c, today)).toBe(false);
  });
});

describe("dateBounds", () => {
  const today = new Date(2027, 0, 7, 9, 30);

  it("gives the first and last date isDateAllowed accepts", () => {
    const c = { min: "1w", max: "2w" };
    const { min, max } = dateBounds(c, today);
    expect(min).toBe("2027-01-15");
    expect(max).toBe("2027-01-21");
    expect(isDateAllowed(min!, c, today)).toBe(true);
    expect(isDateAllowed("2027-01-14", c, today)).toBe(false);
    expect(isDateAllowed(max!, c, today)).toBe(true);
    expect(isDateAllowed("2027-01-22", c, today)).toBe(false);
  });

  it("keeps to the dates that pass in both local and UTC readings", () => {
    const evening = new Date(2027, 0, 7, 20, 0);
    const c = { min: "1w", max: "2w" };
    const { min, max } = dateBounds(c, evening);
    expect(min).toBe("2027-01-16");
    expect(max).toBe("2027-01-21");
    expect(isDateAllowed(min!, c, evening)).toBe(true);
    expect(isDateAllowed("2027-01-15", c, evening)).toBe(false);
    expect(isDateAllowed(max!, c, evening)).toBe(true);
    expect(isDateAllowed("2027-01-22", c, evening)).toBe(false);
  });

  it("steps back a day when the limit falls exactly on midnight", () => {
    const midnight = new Date(2027, 0, 7);
    const { min, max } = dateBounds({ min: "1w", max: "2w" }, midnight);
    expect(min).toBe("2027-01-15");
    expect(max).toBe("2027-01-20");
  });

  it("leaves out a bound that has no limit", () => {
    expect(dateBounds({}, today)).toEqual({});
    expect(dateBounds({ min: "1d" }, today).max).toBeUndefined();
  });
});
