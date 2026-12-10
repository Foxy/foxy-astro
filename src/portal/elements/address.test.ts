// @vitest-environment happy-dom-ssr
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { getClient } from "../client/client";
import { writeSession } from "../client/cookies";
import DefaultAddress from "../components/DefaultAddress.astro";
import { defaultLabels as L } from "../labels";
import "./address";

const NOW = new Date("2030-01-01T00:00:00.000Z");

let container: AstroContainer;
let baseCount = 0;
let base: string;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
/** The addresses the fake API holds, by path; PATCH merges into them. */
let addresses: Record<string, Record<string, unknown>>;
/** What the fake API's `/countries` and `/regions` answer. */
let countries: Record<string, Record<string, unknown>>;
let regions: Record<string, Record<string, { default: string }>>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function apiError(status: number, message = "Bad Request") {
  return json({ _embedded: { "fx:errors": [{ message }] } }, status);
}

function requests() {
  return fetchMock.mock.calls.map(([url, init]) => ({
    method: init?.method ?? "GET",
    path: new URL(String(url)).pathname.replace("/s/customer", ""),
    body: init?.body ? JSON.parse(String(init.body)) : undefined,
  }));
}

function writes() {
  return requests().filter((request) => request.method !== "GET");
}

function signedInSession(token = "t") {
  writeSession(
    {
      sessionToken: token,
      jwt: "j",
      start: NOW.toISOString(),
      expiresIn: 3600,
    },
    document,
    NOW,
  );
}

function wipeCookies() {
  for (const pair of document.cookie.split(";")) {
    const name = pair.split("=")[0].trim();
    if (name) document.cookie = `${name}=; Path=/; Max-Age=0`;
  }
  vi.advanceTimersByTime(5);
}

const INPUTS = [
  "first-name",
  "last-name",
  "company",
  "address1",
  "address2",
  "city",
  "region",
  "postal-code",
  "country",
  "phone",
];

/** Every text input, each with its error element, a live region and a summary. */
const SLOT =
  '<p data-foxy-live></p><div data-foxy="content"><p data-foxy="summary"></p>' +
  '<form data-foxy-form="address">' +
  INPUTS.map(
    (name) =>
      `<input data-foxy="${name}"><p data-foxy="${name}-error" hidden></p>`,
  ).join("") +
  "<button>Save</button></form></div>";

async function rendered(props: Record<string, unknown>, slot = SLOT) {
  const html = await container.renderToString(DefaultAddress, {
    props,
    slots: { default: slot },
  });
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const script of template.content.querySelectorAll("script")) {
    script.remove();
  }
  const element = template.content.querySelector("foxy-astro-default-address");
  if (!element) throw new Error("No foxy-astro-default-address in the markup.");
  return element;
}

async function mount(type = "billing", slot = SLOT) {
  const element = document.importNode(
    await rendered({ type }, slot),
    true,
  ) as HTMLElement;
  element.setAttribute("base", base);
  document.body.append(element);
  return element;
}

const $ = <T extends Element = HTMLInputElement>(
  element: Element,
  name: string,
) => element.querySelector<T>(`[data-foxy="${name}"]`)!;

function submit(element: Element) {
  element
    .querySelector("form")!
    .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

function live(element: Element) {
  return element.querySelector("[data-foxy-live]")!.textContent;
}

async function mountSignedIn(type = "billing", slot = SLOT) {
  signedInSession();
  const element = await mount(type, slot);
  await vi.waitFor(() =>
    expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
  );
  await vi.waitFor(() => expect($(element, "address1").value).not.toBe(""));
  return element;
}

beforeAll(async () => {
  container = await AstroContainer.create();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  base = `https://address-${++baseCount}.example.com/s/customer`;
  addresses = {
    "/default_billing_address": {
      address_name: "Default Billing Address",
      first_name: "Ada",
      last_name: "Lovelace",
      company: "Acme",
      address1: "1 Main St",
      address2: "Apt 2",
      city: "Austin",
      region: "TX",
      postal_code: "78701",
      country: "US",
      phone: null,
    },
    "/default_shipping_address": {
      address_name: "Me",
      first_name: "Ada",
      last_name: "Lovelace",
      company: null,
      address1: "9 Ship Rd",
      address2: null,
      city: "Boston",
      region: "MA",
      postal_code: "02101",
      country: "US",
      phone: null,
    },
  };
  countries = {
    US: { default: "United States", regions_required: true, active: true },
    CA: { default: "Canada", active: true },
    GB: { default: "United Kingdom", active: true },
    KP: { default: "North Korea", active: false },
  };
  regions = {
    US: { TX: { default: "Texas" }, MA: { default: "Massachusetts" } },
    CA: { ON: { default: "Ontario" } },
  };
  fetchMock = vi.fn<typeof fetch>(async (url, init) => {
    const parsed = new URL(String(url));
    const path = parsed.pathname.replace("/s/customer", "");
    if (path === "/countries") return json({ message: "", values: countries });
    if (path === "/regions") {
      const code = parsed.searchParams.get("country_code") ?? "US";
      return json({ message: "", values: regions[code] ?? [] });
    }
    const address = addresses[path];
    if (!address) return apiError(404, "Not Found");
    if (init?.method === "PATCH")
      Object.assign(address, JSON.parse(String(init.body)));
    return json(address);
  });
  getClient({ base, fetch: fetchMock });
});

afterEach(() => {
  document.body.replaceChildren();
  wipeCookies();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("DefaultAddress markup", () => {
  it("renders cloaked and hidden, with the tag, type and base", async () => {
    const element = await rendered({ type: "shipping" });
    expect(element.hasAttribute("data-foxy-cloak")).toBe(true);
    expect(element.hasAttribute("hidden")).toBe(true);
    expect(element.getAttribute("address-type")).toBe("shipping");
    expect(element.getAttribute("base")).toBe(
      "https://shop.example.com/s/customer",
    );
  });

  it("refuses a type other than billing or shipping", async () => {
    await expect(rendered({ type: "home" })).rejects.toThrow(/"home"/);
  });
});

describe("foxy-astro-default-address: showing the address", () => {
  it("loads the billing address into the form and the summary", async () => {
    const element = await mountSignedIn();
    expect(requests()[0]).toMatchObject({
      method: "GET",
      path: "/default_billing_address",
    });
    expect($(element, "first-name").value).toBe("Ada");
    expect($(element, "company").value).toBe("Acme");
    expect($(element, "address2").value).toBe("Apt 2");
    expect($(element, "postal-code").value).toBe("78701");
    expect($(element, "phone").value).toBe("");
    expect($(element, "summary").textContent).toBe(
      "Ada Lovelace\nAcme\n1 Main St\nApt 2\nAustin TX 78701\nUS",
    );
    expect(element.hidden).toBe(false);
  });

  it("reads the shipping address for type shipping", async () => {
    const element = await mountSignedIn("shipping");
    expect(requests()[0].path).toBe("/default_shipping_address");
    expect($(element, "address1").value).toBe("9 Ship Rd");
  });

  it("stays hidden and sends nothing when signed out", async () => {
    const element = await mount();
    await vi.waitFor(() =>
      expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
    );
    expect(element.hidden).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("empties the form when another customer signs in elsewhere", async () => {
    const element = await mountSignedIn();
    let release!: () => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => (release = () => resolve(json({})))),
    );
    signedInSession("other-token");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    expect($(element, "address1").value).toBe("");
    expect($(element, "summary").textContent).toBe("");
    release();
  });

  it("tells the customer when the address cannot be loaded", async () => {
    fetchMock.mockResolvedValueOnce(apiError(500, "Internal Server Error"));
    signedInSession();
    const element = await mount();
    await vi.waitFor(() => expect(live(element)).toBe(L.serverError));
    expect(element.hidden).toBe(false);
    expect($<HTMLElement>(element, "content").hidden).toBe(true);
  });
});

describe("foxy-astro-default-address: saving", () => {
  it("sends only the changed fields, reads back fresh and announces it", async () => {
    const element = await mountSignedIn();
    $(element, "city").value = " Dallas ";
    submit(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.addressSaved));
    expect(writes()).toEqual([
      {
        method: "PATCH",
        path: "/default_billing_address",
        body: { city: "Dallas" },
      },
    ]);
    expect(requests().at(-1)).toMatchObject({
      method: "GET",
      path: "/default_billing_address",
    });
    expect($(element, "summary").textContent).toContain("Dallas TX 78701");
  });

  it("sends an emptied field as an empty string", async () => {
    const element = await mountSignedIn();
    $(element, "company").value = "";
    submit(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.addressSaved));
    expect(writes()[0].body).toEqual({ company: "" });
  });

  it("upper-cases the country code", async () => {
    const element = await mountSignedIn();
    $(element, "country").value = "ca";
    submit(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.addressSaved));
    expect(writes()[0].body).toEqual({ country: "CA" });
  });

  it("sends nothing and says so when nothing changed", async () => {
    const element = await mountSignedIn();
    submit(element);
    expect(live(element)).toBe(L.nothingToSave);
    expect(writes()).toEqual([]);
  });

  it("requires address1, then a two-letter country", async () => {
    const element = await mountSignedIn();
    $(element, "address1").value = "";
    $(element, "country").value = "";
    submit(element);
    expect($<HTMLElement>(element, "address1-error").textContent).toBe(
      L.address1Required,
    );
    expect(document.activeElement).toBe($(element, "address1"));
    expect(live(element)).toBe(L.address1Required);
    $(element, "address1").value = "1 Main St";
    $(element, "country").value = "USA";
    submit(element);
    expect($<HTMLElement>(element, "address1-error").hidden).toBe(true);
    expect($<HTMLElement>(element, "country-error").textContent).toBe(
      L.countryRequired,
    );
    expect(writes()).toEqual([]);
  });

  it("checks the API's length limits", async () => {
    const element = await mountSignedIn();
    $(element, "address2").value = "x".repeat(101);
    $(element, "city").value = "x".repeat(51);
    submit(element);
    expect($<HTMLElement>(element, "address2-error").textContent).toBe(
      L.addressTooLong,
    );
    expect($<HTMLElement>(element, "city-error").textContent).toBe(
      L.addressFieldTooLong,
    );
    $(element, "address2").value = "x".repeat(100);
    $(element, "city").value = "x".repeat(50);
    submit(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.addressSaved));
  });

  it("announces addressNotSaved for a 400", async () => {
    const element = await mountSignedIn();
    fetchMock.mockResolvedValueOnce(apiError(400));
    $(element, "country").value = "ZZ";
    submit(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.addressNotSaved));
  });

  it("announces the server-error message for a 500", async () => {
    const element = await mountSignedIn();
    fetchMock.mockResolvedValueOnce(apiError(500, "Internal Server Error"));
    $(element, "city").value = "Dallas";
    submit(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.serverError));
  });

  it("never sends a field that has no input", async () => {
    const slot =
      '<form data-foxy-form="address"><input data-foxy="address1"><input data-foxy="city"><input data-foxy="country"></form>';
    const element = await mountSignedIn("billing", slot);
    $(element, "city").value = "Dallas";
    submit(element);
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].body).toEqual({ city: "Dallas" });
  });

  it("does not send the form when the session changed before the save", async () => {
    const element = await mountSignedIn();
    signedInSession("other-token");
    $(element, "city").value = "Dallas";
    submit(element);
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    expect(writes()).toEqual([]);
  });
});

describe("foxy-astro-default-address: billing and shipping on one page", () => {
  it("each loads and saves only its own address", async () => {
    signedInSession();
    const billing = await mount("billing");
    const shipping = await mount("shipping");
    await vi.waitFor(() =>
      expect($(billing, "address1").value).toBe("1 Main St"),
    );
    await vi.waitFor(() =>
      expect($(shipping, "address1").value).toBe("9 Ship Rd"),
    );
    $(shipping, "city").value = "Cambridge";
    $(billing, "city").value = "Dallas";
    submit(billing);
    await vi.waitFor(() => expect(live(billing)).toBe(L.addressSaved));
    expect(writes()).toEqual([
      {
        method: "PATCH",
        path: "/default_billing_address",
        body: { city: "Dallas" },
      },
    ]);
    expect($(shipping, "city").value).toBe("Cambridge");
    expect(live(shipping)).toBe("");
  });
});

/** The form with a country select and both region controls, each in its wrapper. */
const SELECT_SLOT =
  '<p data-foxy-live></p><p data-foxy="summary"></p>' +
  '<form data-foxy-form="address">' +
  '<input data-foxy="address1"><input data-foxy="city">' +
  '<select data-foxy="country"></select><p data-foxy="country-error" hidden></p>' +
  '<div data-foxy="region-select-field"><select data-foxy="region-select"></select><p data-foxy="region-select-error" hidden></p></div>' +
  '<div data-foxy="region-field"><input data-foxy="region"></div>' +
  "<button>Save</button></form>";

function options(select: HTMLSelectElement) {
  return [...select.options].map((option) => [option.value, option.text]);
}

async function mountSelects(type = "billing") {
  const element = await mountSignedIn(type, SELECT_SLOT);
  await vi.waitFor(() =>
    expect(
      $<HTMLSelectElement>(element, "country").options.length,
    ).toBeGreaterThan(1),
  );
  return element;
}

function chooseCountry(element: Element, code: string) {
  const select = $<HTMLSelectElement>(element, "country");
  select.value = code;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("foxy-astro-default-address: country and region selects", () => {
  it("fills the country select from /countries, by name, without inactive countries", async () => {
    const element = await mountSelects();
    const select = $<HTMLSelectElement>(element, "country");
    expect(options(select)).toEqual([
      ["", ""],
      ["CA", "Canada"],
      ["GB", "United Kingdom"],
      ["US", "United States"],
    ]);
    expect(select.value).toBe("US");
    expect($(element, "summary").textContent?.split("\n").at(-1)).toBe(
      "United States",
    );
  });

  it("keeps a saved country that is not in the store's list, and does not send it", async () => {
    addresses["/default_billing_address"].country = "ZZ";
    const element = await mountSelects();
    const select = $<HTMLSelectElement>(element, "country");
    expect(select.value).toBe("ZZ");
    expect(options(select)).toContainEqual(["ZZ", "ZZ"]);
    $(element, "city").value = "Dallas";
    submit(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.addressSaved));
    expect(writes()[0].body).toEqual({ city: "Dallas" });
  });

  it("shows the region select for a country with regions, with the saved region chosen", async () => {
    const element = await mountSelects();
    await vi.waitFor(() =>
      expect($<HTMLSelectElement>(element, "region-select").value).toBe("TX"),
    );
    expect(requests()).toContainEqual(
      expect.objectContaining({ method: "GET", path: "/regions" }),
    );
    expect($<HTMLElement>(element, "region-select-field").hidden).toBe(false);
    expect($<HTMLElement>(element, "region-field").hidden).toBe(true);
    expect(options($<HTMLSelectElement>(element, "region-select"))).toEqual([
      ["", ""],
      ["MA", "Massachusetts"],
      ["TX", "Texas"],
    ]);
  });

  it("keeps a saved region that matches no region code", async () => {
    addresses["/default_billing_address"].region = "Texas";
    const element = await mountSelects();
    await vi.waitFor(() =>
      expect($<HTMLSelectElement>(element, "region-select").value).toBe(
        "Texas",
      ),
    );
    $(element, "city").value = "Dallas";
    submit(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.addressSaved));
    expect(writes()[0].body).toEqual({ city: "Dallas" });
  });

  it("shows the text input for a country without regions and clears the region on a change", async () => {
    const element = await mountSelects();
    await vi.waitFor(() =>
      expect($<HTMLSelectElement>(element, "region-select").value).toBe("TX"),
    );
    chooseCountry(element, "GB");
    await vi.waitFor(() =>
      expect($<HTMLElement>(element, "region-field").hidden).toBe(false),
    );
    expect($<HTMLElement>(element, "region-select-field").hidden).toBe(true);
    expect($(element, "region").value).toBe("");
    $(element, "region").value = "Kent";
    submit(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.addressSaved));
    expect(writes()[0].body).toEqual({ country: "GB", region: "Kent" });
  });

  it("fills the region select of the newly chosen country", async () => {
    const element = await mountSelects();
    chooseCountry(element, "CA");
    await vi.waitFor(() =>
      expect(options($<HTMLSelectElement>(element, "region-select"))).toEqual([
        ["", ""],
        ["ON", "Ontario"],
      ]),
    );
    expect($<HTMLSelectElement>(element, "region-select").value).toBe("");
  });

  it("requires a region when the country requires one", async () => {
    const element = await mountSelects();
    await vi.waitFor(() =>
      expect($<HTMLSelectElement>(element, "region-select").value).toBe("TX"),
    );
    $<HTMLSelectElement>(element, "region-select").value = "";
    submit(element);
    expect($<HTMLElement>(element, "region-select-error").textContent).toBe(
      L.regionRequired,
    );
    expect(writes()).toEqual([]);
  });

  it("stays usable when /countries fails, and says so once", async () => {
    const failing = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url, init) =>
      String(url).includes("/countries")
        ? apiError(500, "Internal Server Error")
        : failing(url, init),
    );
    const element = await mountSignedIn("billing", SELECT_SLOT);
    await vi.waitFor(() => expect(live(element)).toBe(L.countriesLoadFailed));
    expect(options($<HTMLSelectElement>(element, "country"))).toEqual([
      ["", ""],
      ["US", "US"],
    ]);
    $(element, "city").value = "Dallas";
    submit(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.addressSaved));
    expect(writes()[0].body).toEqual({ city: "Dallas" });
  });

  it("falls back to the text input when /regions fails", async () => {
    const failing = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url, init) =>
      String(url).includes("/regions")
        ? apiError(500, "Internal Server Error")
        : failing(url, init),
    );
    const element = await mountSelects();
    await vi.waitFor(() =>
      expect($<HTMLElement>(element, "region-field").hidden).toBe(false),
    );
    expect($(element, "region").value).toBe("TX");
  });

  it("starts a blank address with no country chosen and asks for one", async () => {
    addresses["/default_billing_address"] = {
      address1: "",
      country: "",
      region: "",
      city: "",
    };
    signedInSession();
    const element = await mount("billing", SELECT_SLOT);
    await vi.waitFor(() =>
      expect(
        $<HTMLSelectElement>(element, "country").options.length,
      ).toBeGreaterThan(1),
    );
    expect($<HTMLSelectElement>(element, "country").value).toBe("");
    $(element, "address1").value = "1 Main St";
    submit(element);
    expect($<HTMLElement>(element, "country-error").textContent).toBe(
      L.countryRequired,
    );
    expect(writes()).toEqual([]);
  });

  it("keeps the site's own empty option text in both selects", async () => {
    const slot = SELECT_SLOT.replace(
      '<select data-foxy="country"></select>',
      '<select data-foxy="country"><option value="">Choose a country</option></select>',
    ).replace(
      '<select data-foxy="region-select"></select>',
      '<select data-foxy="region-select"><option value="">Choose a state</option></select>',
    );
    const element = await mountSignedIn("billing", slot);
    await vi.waitFor(() =>
      expect(
        $<HTMLSelectElement>(element, "country").options.length,
      ).toBeGreaterThan(1),
    );
    expect(options($<HTMLSelectElement>(element, "country"))[0]).toEqual([
      "",
      "Choose a country",
    ]);
    await vi.waitFor(() =>
      expect($<HTMLSelectElement>(element, "region-select").value).toBe("TX"),
    );
    expect(options($<HTMLSelectElement>(element, "region-select"))[0]).toEqual([
      "",
      "Choose a state",
    ]);
  });

  it("keeps the site's empty option text when it has no value attribute", async () => {
    const slot = SELECT_SLOT.replace(
      '<select data-foxy="country"></select>',
      '<select data-foxy="country"><option>Choose a country</option></select>',
    ).replace(
      '<select data-foxy="region-select"></select>',
      '<select data-foxy="region-select"><option>Choose a state</option></select>',
    );
    const element = await mountSignedIn("billing", slot);
    await vi.waitFor(() =>
      expect(
        $<HTMLSelectElement>(element, "country").options.length,
      ).toBeGreaterThan(1),
    );
    expect(options($<HTMLSelectElement>(element, "country"))[0]).toEqual([
      "",
      "Choose a country",
    ]);
    await vi.waitFor(() =>
      expect($<HTMLSelectElement>(element, "region-select").value).toBe("TX"),
    );
    expect(options($<HTMLSelectElement>(element, "region-select"))[0]).toEqual([
      "",
      "Choose a state",
    ]);
    // A refill (another country's regions) keeps it too.
    chooseCountry(element, "CA");
    await vi.waitFor(() =>
      expect(options($<HTMLSelectElement>(element, "region-select"))).toEqual([
        ["", "Choose a state"],
        ["ON", "Ontario"],
      ]),
    );
  });

  it("clears the region error when the country changes the region control", async () => {
    const element = await mountSelects();
    await vi.waitFor(() =>
      expect($<HTMLSelectElement>(element, "region-select").value).toBe("TX"),
    );
    $<HTMLSelectElement>(element, "region-select").value = "";
    submit(element);
    expect($<HTMLElement>(element, "region-select-error").textContent).toBe(
      L.regionRequired,
    );
    chooseCountry(element, "GB");
    await vi.waitFor(() =>
      expect($<HTMLElement>(element, "region-field").hidden).toBe(false),
    );
    expect($<HTMLElement>(element, "region-select-error").hidden).toBe(true);
    expect($<HTMLElement>(element, "region-select-error").textContent).toBe("");
    expect($(element, "region").hasAttribute("aria-invalid")).toBe(false);
  });

  it("leaves no country's or region's options behind on sign-out", async () => {
    const element = await mountSelects();
    await vi.waitFor(() =>
      expect($<HTMLSelectElement>(element, "region-select").value).toBe("TX"),
    );
    wipeCookies();
    document.dispatchEvent(new Event("foxy:signout"));
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    expect(options($<HTMLSelectElement>(element, "country"))).toEqual([
      ["", ""],
    ]);
    expect(options($<HTMLSelectElement>(element, "region-select"))).toEqual([
      ["", ""],
    ]);
  });

  it("does not announce a countries failure again once the list loads", async () => {
    const working = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url, init) =>
      String(url).includes("/countries")
        ? apiError(500, "Internal Server Error")
        : working(url, init),
    );
    const element = await mountSignedIn("billing", SELECT_SLOT);
    await vi.waitFor(() => expect(live(element)).toBe(L.countriesLoadFailed));
    fetchMock.mockImplementation(working);
    document.dispatchEvent(new Event("foxy:signin"));
    await vi.waitFor(() =>
      expect(options($<HTMLSelectElement>(element, "country"))).toContainEqual([
        "CA",
        "Canada",
      ]),
    );
    await vi.waitFor(() => expect(live(element)).toBe(""));
  });

  it("does not let a region list in flight land after sign-out", async () => {
    const element = await mountSelects();
    await vi.waitFor(() =>
      expect($<HTMLSelectElement>(element, "region-select").value).toBe("TX"),
    );
    const answer = fetchMock.getMockImplementation()!;
    let release!: () => void;
    fetchMock.mockImplementation(async (url, init) => {
      if (String(url).includes("/regions")) {
        await new Promise<void>((resolve) => (release = resolve));
      }
      return answer(url, init);
    });
    chooseCountry(element, "CA");
    wipeCookies();
    document.dispatchEvent(new Event("foxy:signout"));
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    release();
    await new Promise((r) => setTimeout(r, 50));
    expect(options($<HTMLSelectElement>(element, "region-select"))).toEqual([
      ["", ""],
    ]);
  });

  it("keeps the region error when the same select is shown again, still empty", async () => {
    countries.CA.regions_required = true;
    const element = await mountSelects();
    await vi.waitFor(() =>
      expect($<HTMLSelectElement>(element, "region-select").value).toBe("TX"),
    );
    const answer = fetchMock.getMockImplementation()!;
    let release!: () => void;
    fetchMock.mockImplementation(async (url, init) => {
      if (String(url).includes("/regions")) {
        await new Promise<void>((resolve) => (release = resolve));
      }
      return answer(url, init);
    });
    chooseCountry(element, "CA");
    submit(element);
    expect($<HTMLElement>(element, "region-select-error").textContent).toBe(
      L.regionRequired,
    );
    release();
    await vi.waitFor(() =>
      expect(
        options($<HTMLSelectElement>(element, "region-select")).length,
      ).toBeGreaterThan(1),
    );
    expect($<HTMLSelectElement>(element, "region-select").value).toBe("");
    expect($<HTMLElement>(element, "region-select-error").textContent).toBe(
      L.regionRequired,
    );
    expect($<HTMLElement>(element, "region-select-error").hidden).toBe(false);
  });

  it("clears the text region's error when the select takes its place", async () => {
    const element = await mountSelects();
    await vi.waitFor(() =>
      expect($<HTMLSelectElement>(element, "region-select").value).toBe("TX"),
    );
    chooseCountry(element, "GB");
    await vi.waitFor(() =>
      expect($<HTMLElement>(element, "region-field").hidden).toBe(false),
    );
    $(element, "region").value = "x".repeat(51);
    submit(element);
    // SELECT_SLOT has no region-error element; the error is on the input itself.
    expect($(element, "region").getAttribute("aria-invalid")).toBe("true");
    chooseCountry(element, "US");
    await vi.waitFor(() =>
      expect($<HTMLElement>(element, "region-select-field").hidden).toBe(false),
    );
    expect($(element, "region").hasAttribute("aria-invalid")).toBe(false);
  });
});

describe("foxy-astro-default-address: saving right after a country change", () => {
  it("sends an empty region, not the previous country's, while the new region list loads", async () => {
    const element = await mountSelects();
    await vi.waitFor(() =>
      expect($<HTMLSelectElement>(element, "region-select").value).toBe("TX"),
    );
    const answer = fetchMock.getMockImplementation()!;
    let release!: () => void;
    fetchMock.mockImplementation(async (url, init) => {
      if (String(url).includes("/regions")) {
        await new Promise<void>((resolve) => (release = resolve));
      }
      return answer(url, init);
    });
    chooseCountry(element, "GB");
    submit(element);
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].body).toEqual({ country: "GB", region: "" });
    release();
  });
});
