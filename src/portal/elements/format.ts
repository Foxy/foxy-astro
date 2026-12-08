/** Helpers the list elements share to show API values. */

/** A counter the API may send as a number or a numeric string. */
export function count(value: unknown): number {
  const number = Number(value);
  return Number.isNaN(number) ? 0 : number;
}

/** Text for a value, empty when it is missing. */
export function text(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

/** Replaces `{name}` in `template` with the matching value. */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? values[key] : match,
  );
}

/** The URL when it is a web address, otherwise null. */
export function webUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** Formats with the page's language, or the default one if that is invalid. */
export function intl<T>(make: (locale: string | undefined) => T): T | null {
  const lang = document.documentElement.lang || undefined;
  for (const locale of lang ? [lang, undefined] : [undefined]) {
    try {
      return make(locale);
    } catch {
      // Tries the next locale.
    }
  }
  return null;
}

/**
 * The date in the customer's time zone, or `fallback` if it cannot be
 * formatted. With `timeZone: "UTC"` a date that was built from UTC fields
 * keeps its calendar day.
 */
export function formatDate(
  date: Date,
  fallback: string,
  timeZone?: string,
): string {
  return (
    intl((locale) =>
      new Intl.DateTimeFormat(locale, { timeZone }).format(date),
    ) ?? fallback
  );
}

/** An amount in its currency, or the plain number when it cannot be. */
export function formatTotal(amount: unknown, currencyCode: unknown): string {
  if (amount === null || amount === undefined || amount === "") return "";
  const number = Number(amount);
  if (Number.isNaN(number)) return text(amount);
  const currency = text(currencyCode);
  const formatted = currency
    ? intl((locale) =>
        new Intl.NumberFormat(locale, { style: "currency", currency }).format(
          number,
        ),
      )
    : null;
  return formatted ?? String(number);
}

/**
 * Points `anchor` at `url` and gives it `label` when it has no text, or
 * removes it when there is no URL.
 */
export function setLink(
  anchor: HTMLElement | null,
  url: string | null,
  label: string,
): void {
  if (!anchor) return;
  if (!url) {
    anchor.remove();
    return;
  }
  anchor.setAttribute("href", url);
  if (anchor.hasAttribute("target")) {
    (anchor as HTMLAnchorElement).relList.add("noopener");
  }
  if (!anchor.textContent?.trim()) anchor.textContent = label;
}
