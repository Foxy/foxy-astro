# @foxy.io/astro

Astro components for selling through a [Foxy](https://www.foxy.io) store's hosted cart, plus customer portal components and a members middleware built on the store's Customer API.

- **Cart**: add-to-cart links and forms, and a mini-cart, rendered as plain HTML on the server.
- **Product verification**: links and forms signed with your store's secret, so the price or any product parameters cannot be tampered.
- **Customer portal**: sign-in, sign-up, profile, orders, subscriptions and saved card, on your own pages.
- **Members middleware**: protect pages on the server by sign-in, subscription or customer attribute.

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

[Product verification](#productverification) is on by default so add-to-cart links and forms are signed. Set the `FOXY_STORE_SECRET` environment variable to your store's secret, or turn it off with `productVerification: false`.

The integration loads Foxy's loader on every page, so don't add Foxy's loader snippet to your layouts. Foxy's hooks and `<ClientRouter />` work too: see [Foxy's loader](docs/cart.md#foxys-loader).

### Options

#### `store` (required)

Your store's `foxycart.com` domain or custom domain, as a bare domain with no protocol, path, port or trailing slash, e.g. `mystore.foxycart.com` or `cart.example.com`.

#### `productVerification`

Default `true`. Signs add-to-cart links and forms with your store's secret. When it's on, set the `FOXY_STORE_SECRET` environment variable to that secret. Set it to `false` if your store doesn't use product verification. See [Product verification](docs/cart.md#product-verification).

#### `members`

Protects pages on the server and registers the members middleware for you. Takes the middleware's options, except `base` and `fetch`. See [Members middleware](docs/members.md).

## Cart

Add a product with a link:

```astro
---
import { AddToCartLink } from "@foxy.io/astro/cart";
---

<AddToCartLink name="Mug" price={12.5} code="MUG-1" class="button">
  Buy a mug
</AddToCartLink>
```

Or with a form, when customers choose options or fill in fields:

```astro
---
import { AddToCartForm } from "@foxy.io/astro/cart";
---

<AddToCartForm name="Mug" price={12.5} code="MUG-1">
  <select name="size">
    <option value="Small">Small</option>
    <option value="Large{p+2}">Large (+2.00)</option>
  </select>
  <input type="number" name="quantity" value="1" min="1" />
  <button type="submit">Add to cart</button>
</AddToCartForm>
```

Both take Foxy's product parameters as camelCase props, such as `name`, `price`, `code` and `subFrequency`, plus `customOptions`, `childProducts`, `sessionVariables` and the cart parameters. Fields in a form are sent as written: `quantity` sets the quantity, and `size` becomes a custom option.

Show a summary of the customer's cart, which Foxy keeps up to date:

```astro
---
import {
  CartEmpty,
  CartLink,
  CartNotEmpty,
  CartQuantity,
  CartTotal,
} from "@foxy.io/astro/cart";
---

<CartNotEmpty>
  <CartLink>
    <CartQuantity /> in cart: $<CartTotal />
  </CartLink>
</CartNotEmpty>
<CartEmpty>Your cart is empty</CartEmpty>
```

Every prop, child products, product verification and the mini-cart parts are in the [cart components guide](docs/cart.md).

## Customer portal

The portal components let a visitor sign in, sign up, manage their profile, see orders and subscriptions, and update a saved card, on pages of your own Astro site.

Import the stylesheet once, for example in your layout, then use a component. The store domain comes from the integration's `store` option.

```astro
---
import "@foxy.io/astro/portal/styles.css";
import { SignInForm } from "@foxy.io/astro/portal";
---

<SignInForm redirect="/account" />
```

The store needs the customer portal enabled, your site's origin in its allowed origins for the portal, and HTTPS, as [Install and set up](docs/portal.md#install-and-set-up) explains.

Components:

- `SignInForm`: signs a customer in, with a "forgot password" step.
- `SignUpForm`: creates a customer account, with an hCaptcha check.
- `SignOutButton`: signs the customer out.
- `Show`: shows or hides content by sign-in state, subscription or customer attribute.
- `PaymentMethod`: shows the saved card, and updates or removes it.
- `CustomerProfile`: your markup. Shows and edits the customer's details.
- `DefaultAddress`: your markup. Shows and edits the customer's default billing or shipping address.
- `OrderHistory`: your markup. Lists the customer's orders.
- `SubscriptionList`: your markup. Lists the customer's subscriptions and handles changes.

The four components marked "your markup" are headless: they render only what you put inside them.

Setup requirements, every prop and hook, examples, styling, events and the browser client are in the [customer portal guide](docs/portal.md). For the headless components, see [Headless components](docs/portal.md#headless-components).

## Members middleware

The middleware protects pages on the server, by sign-in, active subscription or customer attribute. Set it up with the integration's `members` option:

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
        rules: [{ paths: ["/members/*"] }],
      },
    }),
  ],
});
```

The options, rule kinds and caveats are in the [members middleware guide](docs/members.md).

## Documentation

- [Cart components](docs/cart.md): add-to-cart links and forms, their props, child products, product verification and the mini-cart.
- [Customer portal](docs/portal.md): the portal components, their hooks and examples, styling, events and the browser client.
- [Members middleware](docs/members.md): protect pages on the server by sign-in, subscription or customer attribute.
- [Migrating from Snipcart](docs/migrating-from-snipcart.md): map Snipcart's attributes and cart classes to these components.

## Development

```bash
npm test          # run the tests
npm run check     # type-check with astro check
npm run format    # format with Prettier
```

## License

MIT
