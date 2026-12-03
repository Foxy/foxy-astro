/** A customer session as stored in the browser's cookies. */
export interface Session {
  /** Stored in the `fx.customer` cookie. */
  sessionToken: string;
  /** Stored in the `fx.customer.jwt` cookie. */
  jwt: string;
  /** ISO 8601 time the session started. Stored in `fx.customer.start`. */
  start: string;
  /** Session lifetime in seconds. Stored in `fx.customer.duration`. */
  expiresIn: number;
  /** Stored in the `fx.customer.sso` cookie. */
  sso?: string;
}
