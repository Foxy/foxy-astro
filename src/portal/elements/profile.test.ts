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
import CustomerProfile from "../components/CustomerProfile.astro";
import { defaultLabels as L } from "../labels";
import { exampleSlot } from "../../../test/example-slot";
import "./profile";

const NOW = new Date("2030-01-01T00:00:00.000Z");

let container: AstroContainer;
let baseCount = 0;
let base: string;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
/** The customer the fake API holds; PATCH merges into it. */
let customer: Record<string, unknown>;

function json(body: unknown, status = 200, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function apiError(status: number, message = "Nope") {
  return json({ _embedded: { "fx:errors": [{ message }] } }, status);
}

/** Requests by method and path below the Customer API base. */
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
    if (name) {
      document.cookie = `${name}=; Path=/; Max-Age=0`;
      document.cookie = `${name}=; Path=/; Max-Age=0; Domain=shop.example.com`;
    }
  }
  vi.advanceTimersByTime(5);
}

async function rendered(
  props: Record<string, unknown> = {},
  slots: Record<string, string> = {},
) {
  const html = await container.renderToString(CustomerProfile, {
    props: { store: "shop.example.com", ...props },
    slots: { default: exampleSlot("CustomerProfile"), ...slots },
  });
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const script of template.content.querySelectorAll("script")) {
    script.remove();
  }
  const element = template.content.querySelector("foxy-astro-profile");
  if (!element) throw new Error("No foxy-astro-profile in the markup.");
  return element;
}

async function mount(
  props: Record<string, unknown> = {},
  slots: Record<string, string> = {},
) {
  const element = document.importNode(
    await rendered(props, slots),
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

function form(element: Element, name: string) {
  return element.querySelector<HTMLFormElement>(`[data-foxy-form="${name}"]`)!;
}

function submit(element: Element, name: string) {
  form(element, name).dispatchEvent(
    new Event("submit", { bubbles: true, cancelable: true }),
  );
}

function live(element: Element) {
  return element.querySelector("[data-foxy-live]")!.textContent;
}

function errorOf(element: Element, name: string) {
  return $<HTMLElement>(element, `${name}-error`);
}

async function revealed(element: Element) {
  await vi.waitFor(() =>
    expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
  );
}

/** Mounts the element signed in and waits until the customer is filled in. */
async function mountSignedIn(
  props: Record<string, unknown> = {},
  slots: Record<string, string> = {},
) {
  signedInSession();
  const element = await mount(props, slots);
  await revealed(element);
  await vi.waitFor(() => expect($(element, "email").value).not.toBe(""));
  return element;
}

function fillPasswords(
  element: Element,
  current = "old-password",
  next = "new-password-1",
  confirm = next,
) {
  $(element, "current-password").value = current;
  $(element, "new-password").value = next;
  $(element, "confirm-password").value = confirm;
}

function passwordInputs(element: Element) {
  return ["current-password", "new-password", "confirm-password"].map((name) =>
    $(element, name),
  );
}

/** The profile form's inputs, with no live region, error elements or summary. */
const PROFILE = ["first-name", "last-name", "email", "profile-password"]
  .map((name) => `<input data-foxy="${name}">`)
  .join("");
/** The password form's inputs, likewise. */
const PASSWORD = ["current-password", "new-password", "confirm-password"]
  .map((name) => `<input data-foxy="${name}">`)
  .join("");

beforeAll(async () => {
  container = await AstroContainer.create();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  base = `https://profile-${++baseCount}.example.com/s/customer`;
  customer = {
    id: 1,
    first_name: "Ada",
    last_name: "Lovelace",
    email: "ada@example.com",
  };
  fetchMock = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method === "PATCH") {
      Object.assign(customer, JSON.parse(String(init.body)));
      delete customer.password;
      delete customer.password_old;
    }
    return json(customer);
  });
  getClient({ base, fetch: fetchMock });
});

afterEach(() => {
  document.body.replaceChildren();
  wipeCookies();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("CustomerProfile markup", () => {
  it("renders cloaked and hidden, with the tag, base and labels", async () => {
    const element = await rendered({ labels: { saveProfile: "Save" } });
    expect(element.tagName.toLowerCase()).toBe("foxy-astro-profile");
    expect(element.hasAttribute("data-foxy-cloak")).toBe(true);
    expect(element.hasAttribute("hidden")).toBe(true);
    expect(element.getAttribute("base")).toBe(
      "https://shop.example.com/s/customer",
    );
    expect(JSON.parse(element.getAttribute("labels")!)).toEqual({
      saveProfile: "Save",
    });
  });

  it("renders the site's markup as given", async () => {
    const element = await rendered(
      {},
      {
        default: `<form data-foxy-form="profile" class="mine">${PROFILE}</form>`,
      },
    );
    expect(form(element, "profile").classList.contains("mine")).toBe(true);
    expect(form(element, "password")).toBeNull();
  });

  it("wires every label, description and heading of the docs example to an element", async () => {
    const element = await rendered();
    const labels = element.querySelectorAll("label");
    expect(labels.length).toBe(7);
    for (const label of labels) {
      expect(element.querySelector(`#${label.htmlFor}`)?.tagName).toBe("INPUT");
    }
    for (const input of element.querySelectorAll("input")) {
      const error = element.querySelector(
        `#${input.getAttribute("aria-describedby")}`,
      );
      expect(error?.getAttribute("data-foxy")).toBe(
        `${input.getAttribute("data-foxy")}-error`,
      );
    }
    for (const section of element.querySelectorAll("section")) {
      const heading = element.querySelector(
        `#${section.getAttribute("aria-labelledby")}`,
      );
      expect(heading?.tagName).toBe("H2");
    }
    const ids = [...element.querySelectorAll("[id]")].map((node) => node.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("foxy-astro-profile: showing the customer", () => {
  it("fills the fields and the summary from the fetched customer", async () => {
    const element = await mountSignedIn();
    expect($(element, "first-name").value).toBe("Ada");
    expect($(element, "last-name").value).toBe("Lovelace");
    expect($(element, "email").value).toBe("ada@example.com");
    expect($(element, "summary-name").textContent).toBe("Ada Lovelace");
    expect($(element, "summary-email").textContent).toBe("ada@example.com");
    expect(element.hidden).toBe(false);
    expect(requests()).toEqual([{ method: "GET", path: "/", body: undefined }]);
  });

  it("shows empty names as empty fields", async () => {
    customer.first_name = null;
    customer.last_name = null;
    const element = await mountSignedIn();
    expect($(element, "first-name").value).toBe("");
    expect($(element, "last-name").value).toBe("");
    expect($(element, "summary-name").textContent).toBe("");
  });

  it("renders nothing and stays hidden when signed out", async () => {
    const element = await mount();
    await revealed(element);
    expect(element.hidden).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect($(element, "email").value).toBe("");
    expect($(element, "summary-email").textContent).toBe("");
  });

  it("hides again and empties the fields on sign-out", async () => {
    const element = await mountSignedIn();
    wipeCookies();
    document.dispatchEvent(new Event("foxy:signout"));
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    expect($(element, "email").value).toBe("");
    expect($(element, "first-name").value).toBe("");
  });

  it("hides when the session is rejected with a 401", async () => {
    fetchMock.mockImplementation(async () => apiError(401));
    signedInSession();
    const element = await mount();
    await revealed(element);
    expect(element.hidden).toBe(true);
  });

  it("tells the customer when the customer cannot be loaded", async () => {
    fetchMock.mockImplementation(async () => apiError(500));
    signedInSession();
    const element = await mount();
    await revealed(element);
    expect(element.hidden).toBe(false);
    expect(live(element)).toBe(L.serverError);
    expect($(element, "content").hidden).toBe(true);
  });

  it("is safe to connect twice and aborts its GET on disconnect", async () => {
    let seen: AbortSignal | undefined;
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          seen = init?.signal ?? undefined;
          seen?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );
    signedInSession();
    const element = await mount();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    (element as unknown as { connectedCallback(): void }).connectedCallback();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    element.remove();
    expect(seen?.aborted).toBe(true);
  });

  it("does not show a customer whose GET resolves after sign-out", async () => {
    let finish!: () => void;
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          finish = () => resolve(json(customer));
        }),
    );
    signedInSession();
    const element = await mount();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    wipeCookies();
    document.dispatchEvent(new Event("foxy:signout"));
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    finish();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(element.hidden).toBe(true);
    for (const input of element.querySelectorAll("input")) {
      expect(input.value).toBe("");
    }
    expect($(element, "summary-name").textContent).toBe("");
    expect($(element, "summary-email").textContent).toBe("");
  });

  it("does not let a slow GET for one customer overwrite the next customer", async () => {
    const finishers: Array<() => void> = [];
    const people = [
      { first_name: "Ada", last_name: "A", email: "a@example.com" },
      { first_name: "Bo", last_name: "B", email: "b@example.com" },
    ];
    let call = 0;
    fetchMock.mockImplementation(() => {
      const person = people[call++];
      // The first customer's answer is held back; the second's is immediate.
      if (person === people[0]) {
        return new Promise<Response>((resolve) =>
          finishers.push(() => resolve(json(person))),
        );
      }
      return Promise.resolve(json(person));
    });
    signedInSession("token-a");
    const element = await mount();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    wipeCookies();
    document.dispatchEvent(new Event("foxy:signout"));
    signedInSession("token-b");
    document.dispatchEvent(new Event("foxy:signin"));
    await vi.waitFor(() =>
      expect($(element, "email").value).toBe("b@example.com"),
    );

    finishers[0]();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect($(element, "email").value).toBe("b@example.com");
    expect($(element, "first-name").value).toBe("Bo");
    expect($(element, "summary-email").textContent).toBe("b@example.com");
  });
});

describe("foxy-astro-profile: saving the profile", () => {
  it("sends only the changed keys", async () => {
    const element = await mountSignedIn();
    $(element, "first-name").value = "Augusta";
    submit(element, "profile");

    await vi.waitFor(() => expect(live(element)).toBe(L.profileSaved));
    expect(writes()).toEqual([
      { method: "PATCH", path: "/", body: { first_name: "Augusta" } },
    ]);
  });

  it("re-fetches fresh and shows the saved values", async () => {
    const element = await mountSignedIn();
    $(element, "last-name").value = "King";
    submit(element, "profile");

    await vi.waitFor(() => expect(live(element)).toBe(L.profileSaved));
    expect(requests().map((r) => `${r.method} ${r.path}`)).toEqual([
      "GET /",
      "PATCH /",
      "GET /",
    ]);
    expect($(element, "summary-name").textContent).toBe("Ada King");
    expect($(element, "last-name").value).toBe("King");
  });

  it("sends nothing and says so when nothing changed", async () => {
    const element = await mountSignedIn();
    submit(element, "profile");
    await vi.waitFor(() => expect(live(element)).toBe(L.nothingToSave));
    expect(writes()).toEqual([]);
  });

  it("sends an unchanged email with no password, as nothing", async () => {
    const element = await mountSignedIn();
    $(element, "email").value = "  ada@example.com ";
    submit(element, "profile");
    await vi.waitFor(() => expect(live(element)).toBe(L.nothingToSave));
    expect(writes()).toEqual([]);
  });

  it("asks for the current password when the email changes, and sends nothing", async () => {
    const element = await mountSignedIn();
    $(element, "email").value = "new@example.com";
    submit(element, "profile");

    await vi.waitFor(() =>
      expect(errorOf(element, "profile-password").textContent).toBe(
        L.currentPasswordRequired,
      ),
    );
    expect(errorOf(element, "profile-password").hidden).toBe(false);
    expect(live(element)).toBe(L.currentPasswordRequired);
    expect(writes()).toEqual([]);
  });

  it("sends the email with password_old, then clears the password", async () => {
    const element = await mountSignedIn();
    $(element, "email").value = "new@example.com";
    $(element, "profile-password").value = "old-password";
    submit(element, "profile");

    await vi.waitFor(() => expect(live(element)).toBe(L.profileSaved));
    expect(writes()).toEqual([
      {
        method: "PATCH",
        path: "/",
        body: { email: "new@example.com", password_old: "old-password" },
      },
    ]);
    expect($(element, "profile-password").value).toBe("");
    expect($(element, "summary-email").textContent).toBe("new@example.com");
  });

  it("does not send the password when only the name changes", async () => {
    const element = await mountSignedIn();
    $(element, "first-name").value = "Augusta";
    $(element, "profile-password").value = "old-password";
    submit(element, "profile");
    await vi.waitFor(() => expect(live(element)).toBe(L.profileSaved));
    expect(writes()[0].body).toEqual({ first_name: "Augusta" });
    expect($(element, "profile-password").value).toBe("");
  });

  it("shows currentPasswordWrong on a 403 and clears the password", async () => {
    const element = await mountSignedIn();
    fetchMock.mockImplementation(async () => apiError(403));
    $(element, "email").value = "new@example.com";
    $(element, "profile-password").value = "wrong";
    submit(element, "profile");

    await vi.waitFor(() =>
      expect(errorOf(element, "profile-password").textContent).toBe(
        L.currentPasswordWrong,
      ),
    );
    expect($(element, "profile-password").value).toBe("");
    expect($(element, "email").value).toBe("new@example.com");
    expect($(element, "profile-password").getAttribute("aria-invalid")).toBe(
      "true",
    );
  });

  it("rejects empty and too long values before sending", async () => {
    const element = await mountSignedIn();
    $(element, "email").value = "";
    $(element, "first-name").value = "x".repeat(51);
    submit(element, "profile");
    expect(errorOf(element, "email").textContent).toBe(L.emailRequired);
    expect(errorOf(element, "first-name").textContent).toBe(L.nameTooLong);
    expect(writes()).toEqual([]);

    $(element, "first-name").value = "Ada";
    $(element, "email").value = `${"x".repeat(100)}@example.com`;
    submit(element, "profile");
    expect(errorOf(element, "email").textContent).toBe(L.emailTooLong);
    expect(errorOf(element, "first-name").hidden).toBe(true);
    expect(writes()).toEqual([]);
  });

  it.each([
    [429, L.tooManyAttempts],
    [500, L.serverError],
  ])("shows the right message for HTTP %i", async (status, message) => {
    const element = await mountSignedIn();
    fetchMock.mockImplementation(async () => apiError(status));
    $(element, "first-name").value = "Augusta";
    submit(element, "profile");
    await vi.waitFor(() => expect(live(element)).toBe(message));
  });

  it("shows the too-many-attempts message for a Retry-After answer", async () => {
    const element = await mountSignedIn();
    fetchMock.mockImplementation(async () =>
      json({}, 503, { "Retry-After": "30" }),
    );
    $(element, "first-name").value = "Augusta";
    submit(element, "profile");
    await vi.waitFor(() => expect(live(element)).toBe(L.tooManyAttempts));
  });

  it("sends one request when submitted twice while pending, and disables the buttons", async () => {
    const element = await mountSignedIn();
    let finish!: () => void;
    fetchMock.mockImplementation((_url, init) =>
      init?.method === "PATCH"
        ? new Promise<Response>((resolve) => {
            finish = () => resolve(json(customer));
          })
        : Promise.resolve(json(customer)),
    );
    $(element, "first-name").value = "Augusta";
    submit(element, "profile");
    submit(element, "profile");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    for (const button of element.querySelectorAll("button")) {
      expect(button.disabled).toBe(true);
    }
    finish();
    await vi.waitFor(() => expect(live(element)).toBe(L.profileSaved));
    expect(writes()).toHaveLength(1);
    for (const button of element.querySelectorAll("button")) {
      expect(button.disabled).toBe(false);
    }
  });

  it("does not fill in the form from a response that arrives after disconnect", async () => {
    const element = await mountSignedIn();
    let finish!: () => void;
    fetchMock.mockImplementation((_url, init) =>
      init?.method === "PATCH"
        ? new Promise<Response>((resolve) => {
            finish = () => resolve(json({ ...customer, first_name: "Late" }));
          })
        : Promise.resolve(json({ ...customer, first_name: "Late" })),
    );
    $(element, "first-name").value = "Augusta";
    submit(element, "profile");
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    element.remove();
    finish();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(live(element)).toBe("");
    expect($(element, "first-name").value).toBe("Augusta");
  });

  it("shows emailNotAccepted when the API refuses a new email", async () => {
    const element = await mountSignedIn();
    fetchMock.mockImplementation(async () => apiError(400));
    $(element, "email").value = "taken@example.com";
    $(element, "profile-password").value = "old-password";
    submit(element, "profile");
    await vi.waitFor(() =>
      expect(errorOf(element, "email").textContent).toBe(L.emailNotAccepted),
    );
    expect(live(element)).toBe(L.emailNotAccepted);
  });

  it("shows a neutral message when the API refuses a name-only change", async () => {
    const element = await mountSignedIn();
    fetchMock.mockImplementation(async () => apiError(400));
    $(element, "first-name").value = "Augusta";
    submit(element, "profile");
    await vi.waitFor(() => expect(live(element)).toBe(L.profileNotSaved));
  });

  it("does not blame the password for a 403 on a request without one", async () => {
    const element = await mountSignedIn();
    fetchMock.mockImplementation(async () => apiError(403));
    $(element, "first-name").value = "Augusta";
    submit(element, "profile");
    await vi.waitFor(() => expect(live(element)).toBe(L.serverError));
    expect(errorOf(element, "profile-password").hidden).toBe(true);
  });

  it("uses the shared helpers' messages for a dropped connection", async () => {
    const element = await mountSignedIn();
    fetchMock.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    $(element, "first-name").value = "Augusta";
    submit(element, "profile");
    await vi.waitFor(() => expect(live(element)).toBe(L.networkError));
  });
});

describe("foxy-astro-profile: another customer signed in elsewhere", () => {
  // Another tab signs in as someone else: this tab gets no event, only the
  // changed session cookie.
  function switchCustomerElsewhere() {
    signedInSession("other-token");
  }

  function expectCleared(element: HTMLElement) {
    expect(element.hidden).toBe(true);
    for (const name of ["first-name", "last-name", "email"]) {
      expect($(element, name).value).toBe("");
    }
    expect($(element, "summary-email").textContent).toBe("");
  }

  it("does not show a customer loaded for the previous session", async () => {
    let release!: () => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(json(customer));
        }),
    );
    signedInSession();
    const element = await mount();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    switchCustomerElsewhere();
    release();
    await revealed(element);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expectCleared(element);
  });

  it("sends no profile change and clears the form when the session changed before the save", async () => {
    const element = await mountSignedIn();
    switchCustomerElsewhere();
    $(element, "first-name").value = "Augusta";
    submit(element, "profile");
    await vi.waitFor(() => expectCleared(element));
    expect(writes()).toEqual([]);
    expect(live(element)).not.toBe(L.profileSaved);
  });

  it("clears the form instead of showing the result when the session changed during the save", async () => {
    const element = await mountSignedIn();
    const normal = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url, init) => {
      if (init?.method === "PATCH") switchCustomerElsewhere();
      return normal(url, init);
    });
    $(element, "first-name").value = "Augusta";
    submit(element, "profile");
    await vi.waitFor(() => expectCleared(element));
    expect(writes()).toHaveLength(1);
    expect(live(element)).not.toBe(L.profileSaved);
    // The other customer's data is not read in to replace it.
    expect(requests().map((r) => r.method)).toEqual(["GET", "PATCH"]);
  });

  it("sends no password change and clears the form when the session changed before it", async () => {
    const element = await mountSignedIn();
    switchCustomerElsewhere();
    fillPasswords(element);
    submit(element, "password");
    await vi.waitFor(() => expectCleared(element));
    expect(writes()).toEqual([]);
    for (const input of passwordInputs(element)) expect(input.value).toBe("");
  });

  /** Holds every GET from now on; PATCH answers as usual. Returns the releaser. */
  function holdGets() {
    const normal = fetchMock.getMockImplementation()!;
    const pending: Array<() => void> = [];
    fetchMock.mockImplementation((url, init) =>
      init?.method === "PATCH"
        ? normal(url, init)
        : new Promise<Response>((resolve) =>
            pending.push(() => resolve(json(customer))),
          ),
    );
    return () => pending.splice(0).forEach((release) => release());
  }

  async function switchAndRender() {
    switchCustomerElsewhere();
    document.dispatchEvent(new Event("foxy:signin"));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  }

  it("clears the previous customer before the next one is loaded", async () => {
    const element = await mountSignedIn();
    holdGets();
    await switchAndRender();
    expectCleared(element);
  });

  it("sends no profile change while the next customer is loading", async () => {
    const element = await mountSignedIn();
    holdGets();
    await switchAndRender();
    $(element, "first-name").value = "Augusta";
    $(element, "last-name").value = "King";
    $(element, "email").value = "ada@example.com";
    $(element, "profile-password").value = "old-password";
    submit(element, "profile");
    fillPasswords(element);
    submit(element, "password");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(writes()).toEqual([]);
    expectCleared(element);
  });

  it("stays cleared and hidden while the next customer's GET never answers", async () => {
    const element = await mountSignedIn();
    holdGets();
    await switchAndRender();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expectCleared(element);
    expect(live(element)).toBe("");
  });

  it("does not hide or empty the form when the same customer is rendered again", async () => {
    const element = await mountSignedIn();
    const hiddenChanges: Array<string | null> = [];
    const observer = new MutationObserver(() => {
      hiddenChanges.push(element.getAttribute("hidden"));
    });
    observer.observe(element, {
      attributes: true,
      attributeFilter: ["hidden"],
    });
    $(element, "first-name").value = "Augusta";
    document.dispatchEvent(new Event("foxy:signin"));
    // Read before any await of the render: nothing was cleared.
    expect($(element, "first-name").value).toBe("Augusta");
    await new Promise((resolve) => setTimeout(resolve, 20));
    observer.disconnect();
    expect(hiddenChanges).toEqual([]);
    expect(element.hidden).toBe(false);
    expect($(element, "email").value).toBe("ada@example.com");
    expect($(element, "summary-email").textContent).toBe("ada@example.com");
    // As before: the loaded customer replaces what is on screen.
    expect($(element, "first-name").value).toBe("Ada");
  });

  it("does not announce a password change when the session changed during it", async () => {
    const element = await mountSignedIn();
    const normal = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url, init) => {
      if (init?.method === "PATCH") switchCustomerElsewhere();
      return normal(url, init);
    });
    fillPasswords(element);
    submit(element, "password");
    await vi.waitFor(() => expectCleared(element));
    expect(live(element)).not.toBe(L.passwordChanged);
  });
});

describe("foxy-astro-profile: changing the password", () => {
  it("sends password and password_old, clears all three inputs and announces success", async () => {
    const element = await mountSignedIn();
    fillPasswords(element);
    submit(element, "password");

    await vi.waitFor(() => expect(live(element)).toBe(L.passwordChanged));
    expect(writes()).toEqual([
      {
        method: "PATCH",
        path: "/",
        body: { password: "new-password-1", password_old: "old-password" },
      },
    ]);
    for (const input of passwordInputs(element)) expect(input.value).toBe("");
  });

  it("shows currentPasswordWrong on the current-password field for a 403, and clears the inputs", async () => {
    const element = await mountSignedIn();
    fetchMock.mockImplementation(async () => apiError(403));
    fillPasswords(element);
    submit(element, "password");

    await vi.waitFor(() =>
      expect(errorOf(element, "current-password").textContent).toBe(
        L.currentPasswordWrong,
      ),
    );
    expect(errorOf(element, "current-password").hidden).toBe(false);
    expect(live(element)).toBe(L.currentPasswordWrong);
    for (const input of passwordInputs(element)) expect(input.value).toBe("");
  });

  it("shows a neutral message when the API refuses the new password", async () => {
    const element = await mountSignedIn();
    fetchMock.mockImplementation(async () => apiError(400));
    fillPasswords(element);
    submit(element, "password");
    await vi.waitFor(() => expect(live(element)).toBe(L.passwordNotChanged));
  });

  it("shows tooManyAttempts for a 429", async () => {
    const element = await mountSignedIn();
    fetchMock.mockImplementation(async () => apiError(429));
    fillPasswords(element);
    submit(element, "password");
    await vi.waitFor(() => expect(live(element)).toBe(L.tooManyAttempts));
    for (const input of passwordInputs(element)) expect(input.value).toBe("");
  });

  it("shows the server-error message, which asks to wait after several tries", async () => {
    const element = await mountSignedIn();
    fetchMock.mockImplementation(async () => apiError(500));
    fillPasswords(element);
    submit(element, "password");
    await vi.waitFor(() => expect(live(element)).toBe(L.serverError));
  });

  it("checks the fields before sending", async () => {
    const element = await mountSignedIn();
    submit(element, "password");
    expect(errorOf(element, "current-password").textContent).toBe(
      L.currentPasswordRequired,
    );
    expect(errorOf(element, "new-password").textContent).toBe(
      L.passwordRequired,
    );
    expect(writes()).toEqual([]);

    fillPasswords(element, "old-password", "x".repeat(51), "x".repeat(51));
    submit(element, "password");
    expect(errorOf(element, "new-password").textContent).toBe(
      L.passwordTooLong,
    );
    expect(writes()).toEqual([]);
  });

  it("rejects a confirmation that differs, clearing the new passwords", async () => {
    const element = await mountSignedIn();
    fillPasswords(element, "old-password", "new-password-1", "other-one");
    submit(element, "password");
    expect(errorOf(element, "confirm-password").textContent).toBe(
      L.passwordMismatch,
    );
    expect($(element, "new-password").value).toBe("");
    expect($(element, "confirm-password").value).toBe("");
    expect(writes()).toEqual([]);
  });

  it("never puts a password in the page's text or attributes", async () => {
    const element = await mountSignedIn();
    fillPasswords(element);
    submit(element, "password");
    await vi.waitFor(() => expect(live(element)).toBe(L.passwordChanged));
    expect(element.outerHTML).not.toContain("new-password-1");
    expect(element.outerHTML).not.toContain("old-password");
  });

  it("uses label overrides", async () => {
    const element = await mountSignedIn({
      labels: { passwordChanged: "Done!" },
    });
    fillPasswords(element);
    submit(element, "password");
    await vi.waitFor(() => expect(live(element)).toBe("Done!"));
  });
});

describe("foxy-astro-profile: markup with only some of the hooks", () => {
  it("works with only the password form", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    signedInSession();
    const element = await mount(
      {},
      {
        default: `<form data-foxy-form="password">${PASSWORD}<button type="submit">Go</button></form>`,
      },
    );
    await revealed(element);
    await vi.waitFor(() => expect(element.hidden).toBe(false));
    // Nothing of the profile form is there to fill in, but the element still shows.
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // An empty new password is refused before anything is sent.
    fillPasswords(element, "old-password", "", "");
    submit(element, "password");
    expect($(element, "new-password").getAttribute("aria-invalid")).toBe(
      "true",
    );
    expect(document.activeElement).toBe($(element, "new-password"));
    expect(writes()).toEqual([]);

    fillPasswords(element);
    submit(element, "password");
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].body).toEqual({
      password: "new-password-1",
      password_old: "old-password",
    });
    expect($(element, "new-password").hasAttribute("aria-invalid")).toBe(false);
    expect(error).not.toHaveBeenCalled();
  });

  it("works with only the profile form", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    signedInSession();
    const element = await mount(
      {},
      { default: `<form data-foxy-form="profile">${PROFILE}</form>` },
    );
    await revealed(element);
    await vi.waitFor(() => expect($(element, "email").value).not.toBe(""));
    expect($(element, "first-name").value).toBe("Ada");
    expect($(element, "last-name").value).toBe("Lovelace");
    expect($(element, "email").value).toBe("ada@example.com");

    $(element, "first-name").value = "Augusta";
    submit(element, "profile");
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].body).toEqual({ first_name: "Augusta" });
    await vi.waitFor(() =>
      expect($(element, "first-name").value).toBe("Augusta"),
    );
    expect(error).not.toHaveBeenCalled();
  });
});
