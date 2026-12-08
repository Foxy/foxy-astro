/** What went wrong, independent of the exact HTTP status. */
export type PortalErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "invalid"
  | "network"
  | "server";

/** An error from the Customer API, or from reaching it. */
export class PortalError extends Error {
  /** HTTP status of the response, or `0` when no response arrived. */
  status: number;
  code: PortalErrorCode;
  /** Messages for individual form fields, keyed by field name. */
  fields: Record<string, string>;
  /**
   * Set on an error from the sign-in that follows a successful sign-up: the
   * account exists, only the sign-in failed.
   */
  accountCreated = false;

  constructor(
    code: PortalErrorCode,
    message: string,
    status = 0,
    fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = "PortalError";
    this.code = code;
    this.status = status;
    this.fields = fields;
  }
}

const genericMessage = (status: number) =>
  `Request failed with HTTP ${status}.`;

/**
 * The server's own words from an error response, or null when the error only
 * carries the generic text, which is not worth showing to a customer.
 */
export function serverMessage(error: PortalError): string | null {
  return error.message && error.message !== genericMessage(error.status)
    ? error.message
    : null;
}

/** Maps an HTTP error response to an error code. */
export function codeForResponse(response: Response): PortalErrorCode {
  const { status } = response;
  if (status === 429 || hasRetryAfter(response)) return "rate_limited";
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status >= 400 && status < 500) return "invalid";
  return "server";
}

function hasRetryAfter(response: Response): boolean {
  const value = response.headers.get("Retry-After");
  return value !== null && value.trim() !== "";
}

/**
 * Whether `error` is an abort: the request's `signal` was aborted, or the
 * error is an `AbortError`.
 */
export function isAbort(error: unknown, signal?: AbortSignal): boolean {
  return (
    signal?.aborted === true ||
    (typeof error === "object" &&
      error !== null &&
      (error as { name?: unknown }).name === "AbortError")
  );
}

/**
 * Builds a `PortalError` from an error response. The message is the first
 * `_embedded["fx:errors"][].message` in the body, when there is one. An abort
 * while the body is read (see `isAbort`) is rethrown as it is.
 */
export async function errorFromResponse(
  response: Response,
  signal?: AbortSignal,
): Promise<PortalError> {
  let message = genericMessage(response.status);
  try {
    const body = (await response.json()) as {
      _embedded?: { "fx:errors"?: Array<{ message?: unknown }> };
    };
    const first = body?._embedded?.["fx:errors"]?.find(
      (error) => typeof error?.message === "string" && error.message !== "",
    );
    if (first) message = first.message as string;
  } catch (error) {
    if (isAbort(error, signal)) throw error;
    // Not JSON: keep the generic message.
  }
  return new PortalError(codeForResponse(response), message, response.status);
}
