# @foxy.io/astro

Astro components for selling through a [Foxy](https://www.foxy.io) store's hosted cart, plus customer portal components and a members middleware built on the store's Customer API.

## Installation

Requires Astro 7.

```bash
npm install @foxy.io/astro
```

Add the integration to your Astro config with your store domain:

```js
// astro.config.mjs
import { defineConfig } from "astro/config";
import foxy from "@foxy.io/astro";

export default defineConfig({
  integrations: [foxy({ store: "mystore.foxycart.com" })],
});
```

## Options

### `store` (required)

Your Foxy store's `foxycart.com` domain or custom domain, as a bare domain: no protocol, path, port or trailing slash, e.g. `mystore.foxycart.com` or `cart.example.com`.

### `members`

Protects pages on the server and registers the members middleware for you. It takes the middleware's options, except `base` and `fetch`. See [Members middleware](#members-middleware).

## Foxy's loader

The integration loads Foxy's loader on every page, so don't add Foxy's loader snippet to your layouts.

### Foxy hooks

Your own inline scripts run before the loader, so you can set Foxy's hooks anywhere in the page:

```astro
<script is:inline>
  var FC = FC || {};
  FC.onLoad = function () {
    FC.client.on("ready.done", function () {
      // ...
    });
  };
</script>
```

Use `is:inline`: in Astro's bundled scripts, `var FC` isn't a global.

### `<ClientRouter />`

Works with no extra setup. After each client-side navigation, the integration loads a fresh copy of the loader, so Foxy picks up the new page's forms, links and mini-cart.

## Add-to-cart link

```astro
---
import { AddToCartLink } from "@foxy.io/astro/cart";
---

<AddToCartLink name="Mug" price={12.5} code="MUG-1" class="button">
  Buy a mug
</AddToCartLink>
```

Renders a link to your store's hosted cart, with the props as URL-encoded query parameters. The link's content is whatever you put inside it, and other attributes, such as `class` or `target`, go on the `<a>`.

## Add-to-cart form

```astro
---
import { AddToCartForm } from "@foxy.io/astro/cart";
---

<AddToCartForm name="Mug" price={12.5} code="MUG-1" class="product-form">
  <label>
    Size
    <select name="size">
      <option value="Small">Small</option>
      <option value="Large{p+2}">Large (+2.00)</option>
    </select>
  </label>
  <label>
    Engraving
    <input type="text" name="engraving" maxlength="20" />
  </label>
  <label>
    Quantity
    <input type="number" name="quantity" value="1" min="1" />
  </label>
  <button type="submit">Add to cart</button>
</AddToCartForm>
```

Renders a form that posts to your store's hosted cart. The props become hidden fields, followed by the markup you put inside the form: the inputs customers choose from and fill in, and the submit button. Fields in your markup are sent as written: a field named after a Foxy parameter, such as `quantity`, sets it, and other names, such as `size` above, become [custom options](#custom-options). Other attributes, such as `class` or `id`, go on the `<form>`, and the [props](#props) are the same as the link's.

A field can be set by a prop or by your markup, not both: `quantity={2}` together with a `quantity` input fails the build, naming the field and the product. To let customers choose, leave the prop out.

## Props

The form and the link take the same props.

### Product props

Foxy's [product parameters](https://www.foxy.io/help/categories/product-parameters), in camelCase: `name`, `price`, `code`, `image`, `url`, `quantity`, `quantityMin`, `quantityMax`, `category`, `expires`, `weight`, `length`, `width`, `height`, `shipTo`, `subFrequency`, `subStartDate`, `subEndDate`, `discountQuantityAmount`, `discountQuantityPercentage`, `discountPriceAmount` and `discountPricePercentage`.

`name` and `price` are required: leaving either out fails the build. The one exception is a form with a `price` field, such as a donation form. `price` is a number, or a string with a currency code, e.g. `"10CAD"`.

`ga` takes Foxy's [Google Analytics parameters](https://www.foxy.io/help/articles/google-analytics-parameters), keyed by GA4's item parameter names: `ga={{ item_id: "MUG-1", item_brand: "Acme" }}` sends `_ga_item_id` and `_ga_item_brand`. Customers don't see them.

### Custom options

`customOptions` adds fixed product fields that aren't Foxy parameters, such as a color or a gift-wrap choice. Each key is sent exactly as written, and Foxy stores it with the product:

```astro
<AddToCartLink
  name="Mug"
  price={12.5}
  customOptions={{ color: "Red", "Gift Wrap": "Yes{p+3}" }}
>
  Buy a red mug, gift-wrapped
</AddToCartLink>
```

Values can use Foxy's [option modifiers](https://www.foxy.io/help/articles/modify-price-weight-code-or-category-with-option-modifiers), such as `{p+3}` to add 3 to the price.

### Session variables

`sessionVariables` stores [session variables](https://www.foxy.io/help/articles/pass-session-variables-through-the-cart) on the whole cart rather than on the product. Each key is sent with Foxy's `h:` prefix: `sessionVariables={{ referrer: "spring-fair" }}` sends `h:referrer=spring-fair`.

> [!WARNING]
> Session variables are never verified, even with Foxy's product verification turned on. Customers can see and change them, so never trust them: don't use them for prices, discounts, permissions or anything else that matters if a customer edits it.

### Cart props

Foxy's [non-product cart parameters](https://www.foxy.io/help/articles/cart-parameters-reference), in camelCase, which apply to the whole cart: `cart`, `empty`, `coupon`, `redirect`, `templateSet` and `_ke`.

`cart` only takes values that add the product: `"add"`, `"checkout"` or `"checkout_paypal_express"`. `coupon` takes one code or an array of codes.

`utm` takes UTM tags by their full names: `utm={{ utm_source: "newsletter", utm_medium: "email" }}` sends `utm_source` and `utm_medium`.

## Customer portal

The portal components let a visitor sign in, sign up, manage their profile, see orders and subscriptions, and update a saved card, on pages of your own Astro site.

### Install and set up

Install the package and add the integration with your store domain, as described in [Installation](#installation). The portal components and the members middleware read the store domain from the integration's `store` option, so there is nothing else to configure and no store prop or environment variable.

Import the stylesheet once, for example in your layout:

```astro
---
import "@foxy.io/astro/portal/styles.css";
---
```

The stylesheet also hides components until they are ready (see [Show](#show)), so import it even if you restyle everything.

Store requirements:

- The customer portal is enabled for the store.
- Your site's origin is in the store's allowed origins for the portal.
- Your site is served over HTTPS. The session cookies are set with `Secure`.

### Entry points

| Import                             | What it gives you                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------- |
| `@foxy.io/astro/portal`            | The components and their types.                                                       |
| `@foxy.io/astro/portal/client`     | The browser client: `getClient`, `baseFor`, `PortalClient`, `PortalError`.            |
| `@foxy.io/astro/portal/styles.css` | The default styles and design tokens.                                                 |
| `@foxy.io/astro/server`            | The members middleware: `foxyMembers`, `getCustomer`, `requireCustomer`, `matchPath`. |

### How the components work

- They render in the light DOM. Class names start with `foxy-` and tokens start with `--foxy-`, so your CSS can reach every element.
- The `labels` prop replaces the messages and texts a component writes. The keys are in `src/portal/labels.ts`. The headless components use them only for messages and formatted values. The rest of their text is yours.
- Every component takes `storage` (`"cookie"` by default, or `"local"`), `labels` and `class`.
- `unstyled` turns off the default styles of `SignInForm`, `SignUpForm` and `PaymentMethod`. On `Show` and `SignOutButton` it only passes `unstyled` on to components inside them. The headless components have no default styles to turn off.
- The session cookies are readable by JavaScript. This is by design, as in Foxy's own portal. A cross-site scripting hole on your site would expose the session, so set a Content Security Policy. Every component calls the Customer API on your store's domain, so the policy needs `connect-src https://<your store domain>`. SignUpForm and PaymentMethod need more (see below).
- The session cookies are set for your site's hostname (`Domain=<hostname>`, `Secure`, `SameSite=Lax`), so the browser also sends them to its subdomains. On `localhost` and IP addresses they are host-only.

### Headless components

`<CustomerProfile>`, `<OrderHistory>` and `<SubscriptionList>` render only the markup you put inside them. They add no markup of their own and have no default styles.

You tell a component where to put data and which forms to handle with hooks, which are attributes on your markup:

- `data-foxy="…"` marks a part of the component, such as the list of rows or an input.
- `data-foxy-field="…"` marks a spot inside a row.
- `data-foxy-form="…"` marks a form the component handles.
- `data-foxy-live` marks the element that gets status messages.

Each component's section below has a hook table and a starting example with its accessibility hooks (labels, `aria-describedby` and a live region). Copy the example and restyle it.

- Still import `@foxy.io/astro/portal/styles.css`: it holds the `[hidden]` and cloak rules that keep hidden parts hidden.
- Put everything in the default slot. Named slots are ignored, so markup with a `slot` attribute is dropped.
- The row template of `OrderHistory` and `SubscriptionList` must hold one element, and must sit outside the rows container. The component empties the container each time it renders, so a template inside it would be removed.
- `labels` still sets the messages and the formatted values, such as dates, totals and frequencies.
- The component checks your markup for its required hooks. A problem is reported with a message that names the hook. On a page that is prerendered, and in `astro dev`, the error is thrown: the build fails, or the dev error overlay shows it. On a page rendered on demand in production, the check runs each time the page renders. The error is logged with `console.error` and the page renders anyway, so a broken template does not turn the page into a server error.

### Components

#### SignInForm

```astro
---
import { SignInForm } from "@foxy.io/astro/portal";
---

<SignInForm redirect="/account" />
```

- Props: `redirect`, `allowExternalRedirect`, `skipPasswordReset`.
- Wrap it in `<Show when="signed-out">`, or pass `redirect`, so a signed-in visitor does not see a form.
- A visitor who arrives already signed in is sent on to the redirect target once the Customer API confirms the session. If the session is no longer valid, the form is shown instead. If the visitor was sent on from this form a few seconds ago and has come straight back (for example because the members middleware refused the page), the form shows a message instead of sending them on again. That check uses `sessionStorage` (the target and a time, no token) and is skipped when storage is blocked.
- After sign-in the visitor goes to the `?redirect=` URL parameter when it is a path on your site. Any other value of that parameter is ignored, always. If there is no valid parameter, the `redirect` prop is used.
- `redirect` must be a path on your site, such as `/account`, or an address with your site's origin. Anything else is ignored, with a console warning. `allowExternalRedirect` also accepts an http(s) address on another site; then set `redirect` to a constant, because a value taken from the URL or user input could send visitors to another site.
- "Forgot password?" emails a temporary password. Signing in with it asks for a new password. `skipPasswordReset` turns that step off.
- On a generic server error, the default label asks the visitor to wait a while if they have tried several times.

#### SignUpForm

```astro
---
import { SignUpForm } from "@foxy.io/astro/portal";
---

<SignUpForm redirect="/account" />
```

- Props: `redirect`, `allowExternalRedirect`. After sign-up the visitor goes to the `?redirect=` URL parameter when it is a path on your site, as in SignInForm; otherwise to `redirect`.
- `redirect` and `allowExternalRedirect` work as in SignInForm: a path on your site by default, another site only with the opt-in.
- The form is offered only when the store's settings enable sign-up. If the settings cannot be loaded, the component shows an error message instead of the form.
- The form needs the store's security check to be hCaptcha. The hCaptcha script loads from `https://js.hcaptcha.com/`, and only when the form is offered. Your CSP must allow hCaptcha in `script-src`, `frame-src`, `style-src` and `connect-src`, for `https://hcaptcha.com` and `https://*.hcaptcha.com`. hCaptcha asks you not to list individual subdomains; see [hCaptcha's CSP documentation](https://docs.hcaptcha.com/) for the current list.
- The component checks the terms checkbox in the browser only and does not send the visitor's acceptance. When the store's settings hide the terms, the component shows no checkbox and does not require one.
- If the account is created but the automatic sign-in fails, the form shows "account created, sign in". `foxy:signup` has already fired.

#### SignOutButton

```astro
---
import { SignOutButton } from "@foxy.io/astro/portal";
---

<SignOutButton redirect="/">Log out</SignOutButton>
```

- Props: `redirect`, `allowExternalRedirect`. The slot replaces the button text.
- `redirect` must be a path on your site, or an address with your site's origin; anything else is ignored. With `allowExternalRedirect` it may be an http(s) address on another site; then set it to a constant, not a value from the URL or user input.

#### Show

```astro
---
import { Show } from "@foxy.io/astro/portal";
---

<Show when="signed-in">Welcome back.</Show>
<Show when="subscribed" code="gold">
  Gold content.
</Show>
<Show when="attribute" name="plan" value="pro">
  Pro content.
</Show>
```

- Props: `when` (`"signed-in"`, `"signed-out"`, `"subscribed"` or `"attribute"`), `code`, `name`, `value`.
- `when="subscribed"` without `code` means any active subscription.
- `<Show>` is cosmetic. The content is in the page's HTML and is hidden with CSS and JavaScript. It is not access control. Put private content behind the [members middleware](#members-middleware).
- Without JavaScript, the content stays hidden, as long as the stylesheet is loaded.
- If the check fails, the content stays hidden.

#### CustomerProfile

```astro
---
import { CustomerProfile } from "@foxy.io/astro/portal";
---

<CustomerProfile>
  <p data-foxy-live role="status" aria-live="polite"></p>
  <div data-foxy="content">
    <section aria-labelledby="profile-title">
      <h2 id="profile-title">Your profile</h2>
      <div data-foxy="summary-name"></div>
      <div data-foxy="summary-email"></div>
      <form data-foxy-form="profile" method="post" novalidate>
        <div>
          <label for="profile-first-name">First name</label>
          <input
            id="profile-first-name"
            data-foxy="first-name"
            name="first_name"
            type="text"
            autocomplete="given-name"
            maxlength="50"
            aria-describedby="profile-first-name-error"
          />
          <p
            id="profile-first-name-error"
            data-foxy="first-name-error"
            hidden
          ></p>
        </div>
        <div>
          <label for="profile-last-name">Last name</label>
          <input
            id="profile-last-name"
            data-foxy="last-name"
            name="last_name"
            type="text"
            autocomplete="family-name"
            maxlength="50"
            aria-describedby="profile-last-name-error"
          />
          <p
            id="profile-last-name-error"
            data-foxy="last-name-error"
            hidden
          ></p>
        </div>
        <div>
          <label for="profile-email">Email</label>
          <input
            id="profile-email"
            data-foxy="email"
            name="email"
            type="email"
            autocomplete="email"
            required
            maxlength="100"
            aria-describedby="profile-email-error"
          />
          <p id="profile-email-error" data-foxy="email-error" hidden></p>
        </div>
        <p>To change your email, also enter your current password.</p>
        <div>
          <label for="profile-profile-password">Current password</label>
          <input
            id="profile-profile-password"
            data-foxy="profile-password"
            name="current-password"
            type="password"
            autocomplete="current-password"
            maxlength="50"
            aria-describedby="profile-profile-password-error"
          />
          <p
            id="profile-profile-password-error"
            data-foxy="profile-password-error"
            hidden
          ></p>
        </div>
        <button type="submit">Save changes</button>
      </form>
    </section>
    <section aria-labelledby="profile-password-title">
      <h2 id="profile-password-title">Change password</h2>
      <form data-foxy-form="password" method="post" novalidate>
        <div>
          <label for="profile-current-password">Current password</label>
          <input
            id="profile-current-password"
            data-foxy="current-password"
            name="current-password"
            type="password"
            autocomplete="current-password"
            required
            maxlength="50"
            aria-describedby="profile-current-password-error"
          />
          <p
            id="profile-current-password-error"
            data-foxy="current-password-error"
            hidden
          ></p>
        </div>
        <div>
          <label for="profile-new-password">New password</label>
          <input
            id="profile-new-password"
            data-foxy="new-password"
            name="new-password"
            type="password"
            autocomplete="new-password"
            required
            maxlength="50"
            aria-describedby="profile-new-password-error"
          />
          <p
            id="profile-new-password-error"
            data-foxy="new-password-error"
            hidden
          ></p>
        </div>
        <div>
          <label for="profile-confirm-password">Confirm new password</label>
          <input
            id="profile-confirm-password"
            data-foxy="confirm-password"
            name="confirm-password"
            type="password"
            autocomplete="new-password"
            required
            maxlength="50"
            aria-describedby="profile-confirm-password-error"
          />
          <p
            id="profile-confirm-password-error"
            data-foxy="confirm-password-error"
            hidden
          ></p>
        </div>
        <button type="submit">Change password</button>
      </form>
    </section>
  </div>
</CustomerProfile>
```

| Hook                               | Required             | What it does                                                                                                                                                                                                                                    |
| ---------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<form data-foxy-form="profile">`  | one of the two forms | Edits the name and email. Needs inputs with `data-foxy` set to `first-name`, `last-name`, `email` and `profile-password`. The element sends only what changed. Changing the email needs the current password, which goes in `profile-password`. |
| `<form data-foxy-form="password">` | one of the two forms | Changes the password. Needs inputs with `data-foxy` set to `current-password`, `new-password` and `confirm-password`.                                                                                                                           |
| `data-foxy="content"`              | no                   | Holds the forms. Hidden while the profile cannot be loaded.                                                                                                                                                                                     |
| `data-foxy="summary-name"`         | no                   | Gets the customer's full name.                                                                                                                                                                                                                  |
| `data-foxy="summary-email"`        | no                   | Gets the customer's email.                                                                                                                                                                                                                      |
| `data-foxy="<input>-error"`        | no                   | Next to each input, for example `data-foxy="email-error"` for the input `data-foxy="email"`. Gets the error for that input, and is hidden when there is none. Point the input's `aria-describedby` at it.                                       |
| `data-foxy-live`                   | no                   | Gets the message when the profile cannot be loaded, a save fails or succeeds, and is emptied otherwise. Use `role="status"` and `aria-live="polite"`.                                                                                           |

- Needs at least one of the two forms. A form needs all of its inputs, and a missing one is reported as an error.
- The example uses fixed `profile-…` ids. A page with two profiles must give the second one different ids, so that each `for` and `aria-describedby` still points at its own element.
- Changing the email needs the current password.
- A save that has started is not cancelled when the element is removed from the page.

#### OrderHistory

```astro
---
import { OrderHistory } from "@foxy.io/astro/portal";
---

<OrderHistory pageSize={10}>
  <h2>Your orders</h2>
  <p data-foxy-live role="status" aria-live="polite"></p>
  <p data-foxy="empty" hidden>
    You have no orders yet.
  </p>
  <ul data-foxy="rows"></ul>
  <button type="button" data-foxy="more" hidden>
    Load more
  </button>
  <template data-foxy="row">
    <li>
      <div data-foxy-field="id"></div>
      <time data-foxy-field="date"></time>
      <div data-foxy-field="total"></div>
      <div data-foxy-field="status"></div>
      <a data-foxy-field="receipt">View receipt</a>
    </li>
  </template>
</OrderHistory>
```

| Hook                         | Required | What it does                                                                                                                            |
| ---------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `data-foxy="rows"`           | yes      | The list the orders go in. The element empties it and adds one copy of the row for each order.                                          |
| `<template data-foxy="row">` | yes      | One element, outside `rows`, copied for each order.                                                                                     |
| `data-foxy="empty"`          | no       | Shown when the customer has no orders. Hidden otherwise.                                                                                |
| `data-foxy="more"`           | no       | A button, shown while more orders remain. A click loads the next page. It is disabled while a page loads.                               |
| `data-foxy-live`             | no       | Gets the message when orders cannot be loaded, and is emptied otherwise. Use `role="status"` and `aria-live="polite"`.                  |
| `data-foxy-field="id"`       | no       | Gets the order number.                                                                                                                  |
| `data-foxy-field="date"`     | no       | Gets the order date, formatted for the page language. A `<time>` element also gets its `datetime` attribute.                            |
| `data-foxy-field="total"`    | no       | Gets the order total, with its currency.                                                                                                |
| `data-foxy-field="status"`   | no       | Gets the order status. The element is hidden when the status is empty.                                                                  |
| `data-foxy-field="receipt"`  | no       | A link to the order's receipt. The element sets its `href`, and its text when it has none. It is removed when the order has no receipt. |

- Props: `pageSize` (default 10, kept between 1 and 300).

#### SubscriptionList

```astro
---
import { SubscriptionList } from "@foxy.io/astro/portal";
---

<SubscriptionList>
  <h2>Your subscriptions</h2>
  <p data-foxy-live role="status" aria-live="polite"></p>
  <p data-foxy="empty" hidden>
    You have no subscriptions yet.
  </p>
  <ul data-foxy="rows"></ul>
  <template data-foxy="row">
    <li>
      <ul data-foxy-field="items"></ul>
      <p data-foxy-field="status"></p>
      <p>
        Frequency: <span data-foxy-field="frequency"></span>
      </p>
      <p data-foxy-field="next-date">
        Next payment: <time data-foxy-field="next-date-value"></time>
      </p>
      <p data-foxy-field="total">
        Total: <span data-foxy-field="total-value"></span>
      </p>
      <div>
        <a data-foxy-field="billing">Update billing</a>
      </div>
      <div>
        <a data-foxy-field="cancel">Cancel subscription</a>
      </div>
      <div>
        <a data-foxy-field="modify">Change items</a>
      </div>
      <div>
        <button type="button" data-foxy-field="edit">
          Edit subscription
        </button>
      </div>
      <div data-foxy-field="edit-form"></div>
    </li>
  </template>
  <template data-foxy="edit-form">
    <form data-foxy-form="subscription" method="post" novalidate>
      <div data-foxy="frequency-field">
        <label data-foxy="frequency-label">Frequency</label>
        <select
          data-foxy="frequency"
          name="frequency"
          aria-describedby="foxy-subscription-frequency-error"
        ></select>
        <p
          id="foxy-subscription-frequency-error"
          data-foxy="frequency-error"
          hidden
        ></p>
      </div>
      <div data-foxy="next-date-field">
        <label data-foxy="next-date-label">Next payment date</label>
        <input
          data-foxy="next-date"
          name="next_transaction_date"
          type="date"
          aria-describedby="foxy-subscription-next-date-error"
        />
        <p
          id="foxy-subscription-next-date-error"
          data-foxy="next-date-error"
          hidden
        ></p>
      </div>
      <div>
        <button type="submit">Save</button>
      </div>
      <div>
        <button type="button" data-foxy="edit-close">
          Close
        </button>
      </div>
    </form>
  </template>
</SubscriptionList>
```

| Hook                                | Required                        | What it does                                                                                                                                                                            |
| ----------------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data-foxy="rows"`                  | yes                             | The list the subscriptions go in. The element empties it and adds one copy of the row for each subscription, active ones first.                                                         |
| `<template data-foxy="row">`        | yes                             | One element, outside `rows`, copied for each subscription.                                                                                                                              |
| `<template data-foxy="edit-form">`  | when the row has an edit button | Holds a `<form data-foxy-form="subscription">` with a `data-foxy="frequency"` select and/or a `data-foxy="next-date"` date input. A copy goes into the row being edited, one at a time. |
| `data-foxy="empty"`                 | no                              | Shown when the customer has no subscriptions. Hidden otherwise.                                                                                                                         |
| `data-foxy-live`                    | no                              | Gets the message when subscriptions cannot be loaded or a change is not saved, and is emptied otherwise. Use `role="status"` and `aria-live="polite"`.                                  |
| `data-foxy-field="items"`           | no                              | Gets one `<li>` for each item of the subscription, so use a list. It is hidden when there are no items.                                                                                 |
| `data-foxy-field="status"`          | no                              | Gets the status: active, inactive, payment failed, or the end date.                                                                                                                     |
| `data-foxy-field="frequency"`       | no                              | Gets the frequency in words, for example "Every month".                                                                                                                                 |
| `data-foxy-field="next-date"`       | no                              | The next payment. Hidden unless the subscription is active and has a next date.                                                                                                         |
| `data-foxy-field="next-date-value"` | no                              | Gets the next payment date, formatted for the page language. A `<time>` element also gets its `datetime` attribute.                                                                     |
| `data-foxy-field="total"`           | no                              | The subscription total. Hidden when the subscription has none.                                                                                                                          |
| `data-foxy-field="total-value"`     | no                              | Gets the total, with its currency.                                                                                                                                                      |
| `data-foxy-field="billing"`         | no                              | A link to update billing. The element sets its `href`, and its text when it has none. It is removed when there is no link.                                                              |
| `data-foxy-field="cancel"`          | no                              | A link to cancel the subscription. Same behaviour as `billing`. It is removed for inactive subscriptions and ones that already have an end date.                                        |
| `data-foxy-field="modify"`          | no                              | A link to change the items. Same behaviour as `billing`.                                                                                                                                |
| `data-foxy-field="edit"`            | no                              | A button that opens or closes the edit form. It gets `aria-expanded`, and is removed for inactive subscriptions.                                                                        |
| `data-foxy-field="edit-form"`       | no                              | Where the edit form goes. Without it, the form goes at the end of the row.                                                                                                              |
| `data-foxy="frequency-field"`       | no                              | Wraps the frequency control. Removed when the store allows no frequency change.                                                                                                         |
| `data-foxy="frequency-label"`       | no                              | Gets `for`, pointing at the frequency select.                                                                                                                                           |
| `data-foxy="frequency-error"`       | no                              | Gets the error for the frequency. Hidden when there is none.                                                                                                                            |
| `data-foxy="next-date-field"`       | no                              | Wraps the date control. Removed when the store allows no date change.                                                                                                                   |
| `data-foxy="next-date-label"`       | no                              | Gets `for`, pointing at the date input.                                                                                                                                                 |
| `data-foxy="next-date-error"`       | no                              | Gets the error for the date. Hidden when there is none.                                                                                                                                 |
| `data-foxy="edit-close"`            | no                              | A button that closes the form.                                                                                                                                                          |

- The example uses fixed `foxy-subscription-…` ids. A page with two lists must give the second one different ids, so that each `aria-describedby` still points at its own element.
- Lists up to 300 subscriptions and says so when it cuts the list.
- Edit (frequency and next payment date) is offered for active subscriptions only, within the store's rules. When the store refuses a change, its message is shown.
- When the slot has an edit-form template, its form needs at least one of the `frequency` and `next-date` controls. With neither, the check reports an error, whether or not a row has an edit button. A row with an edit button needs the edit-form template. Both errors are reported as described in [Headless components](#headless-components).
- Near midnight, the component's limits on the next date can be up to one day stricter than the store's.
- In allowed-days rules, the component accepts Sunday as 0 or 7.
- Dates are shown as the store's calendar dates.

#### PaymentMethod

```astro
---
import { PaymentMethod } from "@foxy.io/astro/portal";
---

<PaymentMethod templateSetId="1" />
```

- Props: `templateSetId` or `embedUrl`. "Update card" is offered only when one of them is set.
- Card details are typed into Foxy's hosted form in an iframe on `https://embed.foxy.io`. The page only receives a token. `embedUrl` must be on that origin; any other address is refused. Use a constant, not a value from the URL or user input.
- The site font is not passed to the card form: the hosted form may load a named font from a third-party service.
- The colour, radius and space tokens are passed on. Give them absolute values (hex or `rgb()` colours, `px` lengths). `rem`, `currentColor` and `calc()` are not forwarded reliably.
- "Remove card" asks for confirmation. Removing a card can stop subscription renewals.
- Hardening for pages with the card form: send `Cross-Origin-Opener-Policy: same-origin`, and a CSP with `frame-ancestors 'self'` and `frame-src https://embed.foxy.io`.

### Styling

Import `@foxy.io/astro/portal/styles.css` for the default look of `SignInForm`, `SignUpForm` and `PaymentMethod`. The headless components (`CustomerProfile`, `OrderHistory`, `SubscriptionList`) have no default styles: style your own markup. Every selector in it is inside `:where()`, so it adds no specificity, except the warning sign on errors, which is a `::before` rule (specificity of one pseudo-element). Your own CSS wins without `!important`. The one exception is the package's `[hidden]` rules, which use `display: none !important` so that an element the components hide stays hidden whatever your CSS sets.

Set a token anywhere that reaches the components, such as `:root`:

```css
:root {
  --foxy-color-primary: #7c3aed;
  --foxy-radius: 2px;
}
```

| Token                           | Default                 | Used for                             |
| ------------------------------- | ----------------------- | ------------------------------------ |
| `--foxy-color-primary`          | `#1d4ed8`               | Buttons, links, focus outline.       |
| `--foxy-color-primary-contrast` | `#ffffff`               | Text on a primary button.            |
| `--foxy-color-text`             | `#1f2937`               | Body text.                           |
| `--foxy-color-muted`            | `#4b5563`               | Hints and secondary text.            |
| `--foxy-color-surface`          | `#ffffff`               | Inputs, cards and secondary buttons. |
| `--foxy-color-border`           | `#6b7280`               | Input and card borders.              |
| `--foxy-color-danger`           | `#b91c1c`               | Error text and invalid inputs.       |
| `--foxy-radius`                 | `6px`                   | Corner radius.                       |
| `--foxy-space`                  | `16px`                  | Base spacing.                        |
| `--foxy-font`                   | `system-ui, sans-serif` | Font family.                         |

The tokens are registered with `@property` (`inherits: true`) so a value on `:root` or on a wrapper reaches the components and the defaults still apply when you set nothing. Every use of a token in the stylesheet also carries the same default as a `var()` fallback, so the defaults apply in browsers without `@property` too. The colour tokens must be colours and the radius and space tokens lengths. An invalid value is ignored and the default is used.

`@property` registration is document-wide. If your site uses a custom property with one of these names for something else on the same page, the registration changes how it is parsed.

Class hooks:

| Class                    | Element                                                                    |
| ------------------------ | -------------------------------------------------------------------------- |
| `foxy-form`              | A form.                                                                    |
| `foxy-field`             | A label, its input and its error.                                          |
| `foxy-label`             | A field label.                                                             |
| `foxy-input`             | An input or select.                                                        |
| `foxy-button`            | Every button. Without a modifier it has the primary look (submit buttons). |
| `foxy-button--secondary` | Added to `foxy-button` for the other buttons, which get the outlined look. |
| `foxy-error`             | An error message next to a field.                                          |
| `foxy-heading`           | A component heading.                                                       |

Errors have a left bar and a warning sign as well as the danger colour, so they do not rely on colour alone. The stylesheet turns off its transitions when the visitor prefers reduced motion, and keyboard focus is always outlined.

The `unstyled` prop adds `data-foxy-unstyled` to the component and leaves the default look off it. `Show` and `SignOutButton` have no visual styling, so on them the prop only passes `unstyled` on to the components inside. Everything inside an unstyled component stays unstyled, even when it sits inside another, styled component such as `<Show>`. The same holds the other way round: components inside an unstyled `<Show>` are unstyled too. The rules that keep the component working stay: hiding content before it is ready, `[hidden]`, and `display: contents` on `Show` and `SignOutButton` so they stay out of the layout.

```astro
<SignInForm unstyled class="my-sign-in" />
```

Your own `display` rules, such as `section { display: block }`, do not show hidden elements again: the package's `[hidden]` rules use `!important`.

### Events

The client fires these on `document`:

| Event                | When                                                         |
| -------------------- | ------------------------------------------------------------ |
| `foxy:signin`        | After a sign-in. `event.detail` is `{ forcePasswordReset }`. |
| `foxy:signout`       | After a sign-out, or when the server ends the session.       |
| `foxy:signup`        | As soon as an account exists, before `foxy:signin`.          |
| `foxy:passwordreset` | After the password is changed.                               |
| `foxy:error`         | When a request fails. `event.detail` is a `PortalError`.     |

```js
document.addEventListener("foxy:signin", () => {
  console.log("signed in");
});
```

### Browser client

```ts
import { baseFor, getClient, PortalError } from "@foxy.io/astro/portal/client";

const client = getClient({ base: baseFor("shop.example.com") });

if (client.isSignedIn()) {
  try {
    const customer = await client.get("/");
  } catch (error) {
    if (error instanceof PortalError) console.log(error.code);
  }
}
```

## Members middleware

The middleware protects pages on the server. Use it for anything private: `<Show>` only hides content in the browser. It uses the store you set in the integration's `store` option.

Set it up with the integration's `members` option:

```js
// astro.config.mjs
import { defineConfig } from "astro/config";
import foxy from "@foxy.io/astro";

export default defineConfig({
  integrations: [
    foxy({
      store: "mystore.foxycart.com",
      members: {
        signInUrl: "/sign-in",
        deniedUrl: "/upgrade",
        rules: [
          // The first rule that matches decides, so the most specific goes first.
          { paths: ["/members/gold/*"], activeSubscription: { code: "gold" } },
          { paths: ["/members/*"] },
          { paths: ["/pro/*"], attribute: { name: "plan", value: "pro" } },
        ],
      },
    }),
  ],
});
```

The integration registers the middleware to run before your own, gives it Astro's configured `base`, and checks every option when Astro starts (rules, URLs, conditions and `cacheSeconds`, with the same checks and messages as `foxyMembers`), so a bad value fails `astro dev` and `astro build` with a clear message. `members` takes every option below except `base` and `fetch`. The type is `FoxyMembersOptions`, exported from `@foxy.io/astro`.

Alternatively, register the middleware yourself in `src/middleware.ts`. Do this when you need `fetch`, or to combine it with your own middleware with Astro's `sequence`:

```ts
// src/middleware.ts
import { foxyMembers } from "@foxy.io/astro/server";

export const onRequest = foxyMembers({
  signInUrl: "/sign-in",
  deniedUrl: "/upgrade",
  rules: [{ paths: ["/members/*"] }],
});
```

Use one or the other. If you set `members` on the integration and also register `foxyMembers`, the middleware runs twice.

Options:

- `signInUrl`: where signed-out visitors go, with `?redirect=<path>`. This page is never gated.
- `deniedUrl`: where signed-in visitors who fail a rule go. Default: `signInUrl`.
- `rules`: a list of `{ paths, activeSubscription?, attribute? }`.
- `cacheSeconds`: how long Customer API answers are reused per session. Default 60.
- `base`: the site's `base`. Not an option of the integration's `members`, which always uses Astro's configured base. With `foxyMembers`, the default is Astro's configured base (`import.meta.env.BASE_URL`), or `/` when that is not available. You usually do not need to pass it. Pass it when your site has a `base` and the default does not reach the middleware in your setup.
- `fetch`: a custom `fetch` for Customer API requests. Only with `foxyMembers`: a function cannot pass from the integration's config to the middleware.

Rule kinds:

- No condition: the visitor must be signed in.
- `activeSubscription: true`: any active subscription. `{ code: "gold" }`: an active subscription with an item of that code.
- `attribute: { name, value? }`: a customer attribute, with that exact value if you give one. Only attributes the customer can see are readable. A rule on a private attribute never passes. Use attributes that only the store sets.

Details:

- The middleware reads the session from the `fx.customer` cookie, so the portal components on your site must use the default `storage="cookie"`. With `storage="local"` the middleware never sees the session.
- `deniedUrl` should not be a page whose SignInForm sends signed-in visitors on to a protected path: a customer who fails the rule would be sent back and forth. Point it at a page that explains the requirement, such as an upgrade page.
- It needs on-demand rendering (an adapter). With Astro's default static output, each protected page needs `export const prerender = false`; with `output: "server"` pages are on-demand already. Prerendered pages are not protected: a rule that matches one redirects everyone to sign-in. With the integration's `members` option, the build ends with one warning that lists each prerendered page a rule covers, as served (with your `base`). The sign-in and denied pages are never listed, including when you give them as absolute URLs. The build still succeeds, so fix the pages or set `output: "server"`. The integration's middleware does not also log a line per page during the build. The middleware does log a warning when it handles such a page in `astro dev`, and with `foxyMembers` in `src/middleware.ts`, where there is no build summary.
- A rule covers the paths it lists. Static assets are not checked. Endpoints, actions and server islands have their own paths, so a page's rule does not cover them: add rules for their paths or check the customer inside them.
- Paths are case-sensitive. A rule matches with or without the site's `base`.
- Subscription rules read up to 300 subscriptions and trust the subscription's active flag. Attribute rules read the first 300 attributes.
- Customer API answers are cached for 60 seconds by default, under a hashed copy of the session token. A customer who cancels can keep access for up to that long. A session token the Customer API refuses is remembered for as long, so a bad cookie is not checked again on every request. Set `cacheSeconds` to change it.
- Responses for protected pages, and for any page where a signed-in customer was loaded, carry `Cache-Control: private, no-store`. A `Cache-Control` the page sets itself stays only when it has `private` or `no-store` without an argument and has neither `public` nor `s-maxage`. Any other value is replaced, because shared caches may store the response: a plain `max-age`, `no-cache` on its own, and `private="..."` or `no-cache="..."`, which cover only the named header fields. `requireCustomer` and `getCustomer` apply the same rule in a page.
- Malformed paths (dot segments, backslashes, over-long paths) get a 400.
- If the Customer API cannot be reached, a visitor to a path a rule covers gets a 503. On other paths the page renders with `Astro.locals.foxy.customer` set to `null`.

Check a customer inside a page or endpoint the middleware does not cover:

```astro
---
import { getCustomer, requireCustomer } from "@foxy.io/astro/server";
import { members } from "../members";

// With static output, a page that calls requireCustomer must be on-demand.
export const prerender = false;

const blocked = await requireCustomer(Astro, members, {
  activeSubscription: true,
});
if (blocked) return blocked;

const customer = await getCustomer(Astro);
---
```

Here `members` is the same options object as in your setup, kept in a module both can import, such as `src/members.ts` with `export const members = { signInUrl: "/sign-in", rules: [...] }`. `astro.config.mjs` can import a `.ts` file, because Astro loads the config through Vite. Import it in `astro.config.mjs` for `foxy({ store, members })`, or in `src/middleware.ts` for `foxyMembers(members)`. Type it with `satisfies FoxyMembersOptions` from `@foxy.io/astro`. If you do not return the response `requireCustomer` gives you, the page renders for everyone.

In an endpoint, `requireCustomer` and `getCustomer` cannot set `Cache-Control`: an endpoint has no response object until it builds one. Set `Cache-Control: private, no-store` on the response your endpoint returns.

To type `Astro.locals.foxy`, add to `src/env.d.ts`:

```ts
declare namespace App {
  interface Locals {
    foxy: import("@foxy.io/astro/server").FoxyLocals;
  }
}
```

## Status

Checked in Chrome against a development store's API: sign-in (including a temporary password), sign-up with an hCaptcha check (test keys) and a required terms checkbox, an email already in use, sign-out, the profile, order history, the subscription list, removing a card, the members middleware (both setups), and arriving from another site. The default styles were checked at desktop and phone widths.

Not yet verified: saving a card (the hosted card form's tokens cannot be used with a development store), a successful subscription change as the customer sees it, and browsers other than Chrome.

## License

MIT
