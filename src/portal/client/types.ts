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

/** A rule that applies to the subscriptions its JSONata query matches. */
export interface SubscriptionRule {
  /** JSONata query run against a subscription. `*` matches every one. */
  jsonata_query: string;
}

/** Frequencies a customer may switch matching subscriptions to. */
export interface FrequencyRule extends SubscriptionRule {
  /** Frequencies such as `1m` or `2w`. */
  values: string[];
}

/** Limits on the next payment date of matching subscriptions. */
export interface NextDateRule extends SubscriptionRule {
  /** Earliest date, as a frequency from today such as `1w`. */
  min?: string;
  /** Latest date, as a frequency from today such as `1y`. */
  max?: string;
  /** Dates (`YYYY-MM-DD`) or ranges (`YYYY-MM-DD..YYYY-MM-DD`) not allowed. */
  disallowed_dates?: string[];
  /** Days of the week (1 = Monday … 7 = Sunday) or of the month (1–31) allowed. */
  allowed_days?: { type: "day" | "month"; days: number[] };
}

/** Public settings of a store's customer portal. */
export interface PortalSettings {
  /** Origins allowed to call the Customer API from a browser. */
  allowed_origins: string[];
  session_lifespan_in_minutes: number;
  /** Present only when the store has customer sign-up configured. */
  sign_up?: {
    enabled: boolean;
    verification: { type: string; site_key: string };
  };
  /** Terms of service checkbox shown on sign-up. */
  tos_checkbox_settings?: {
    usage: "none" | "optional" | "required";
    url: string;
    initial_state: "checked" | "unchecked";
    is_hidden: boolean;
  };
  subscriptions: {
    allow_frequency_modification: FrequencyRule[];
    /** `false` forbids changes, `true` allows any date, rules limit the dates. */
    allow_next_date_modification: boolean | NextDateRule[];
  };
}

/** The signed-in customer, as returned by `GET /`. */
export interface Customer {
  id: number;
  email: string;
  first_name: string | null;
  last_name: string | null;
  tax_id: string | null;
  last_login_date: string | null;
  date_created: string | null;
  date_modified: string | null;
  _links: Record<string, { href: string }>;
}

/** A customer's default billing or shipping address, as returned by `GET /default_billing_address`. */
export interface Address {
  first_name: string | null;
  last_name: string | null;
  company: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  region: string | null;
  postal_code: string | null;
  /** Two-letter country code. */
  country: string | null;
  phone: string | null;
}
