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

### `productVerification`

Set `true` to sign add-to-cart links and forms with your store's secret. Default `false`. See [Product verification](#product-verification).

### `members`

Protects pages on the server and registers the members middleware for you. It takes the middleware's options, except `base` and `fetch`. See [Members middleware](docs/members.md).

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

### Child products

`childProducts` adds further products with the main one, in one form or link. Each takes the same props as the main product, except `sessionVariables` and the cart props, which apply to the whole cart:

```astro
<AddToCartForm
  name="Mug"
  price={12.5}
  code="MUG-1"
  childProducts={[
    { name: "Lid", price: 2 },
    { name: "Coaster set", price: 8, isChild: false },
  ]}
>
  <button type="submit">Add to cart</button>
</AddToCartForm>
```

- Products are child products by default: Foxy links each one to the main product by its `code`, and removes it from the cart with it. So the main product needs a `code`.
- `isChild: false` adds the product on its own.

In a form, a field you write belongs to the main product. To point it at another product, give it `data-foxy-product` with that product's `code`. The component numbers the field for that product and removes the attribute:

```astro
<AddToCartForm
  name="Mug"
  price={12.5}
  code="MUG-1"
  childProducts={[{ name: "Lid", price: 2, code: "LID-1" }]}
>
  <select name="color" data-foxy-product="LID-1">
    <option>Red</option>
    <option>Blue</option>
  </select>
  <input type="hidden" name="quantity" value="0" data-foxy-product="LID-1" />
  <label>
    <input
      type="checkbox"
      name="quantity"
      value="1"
      data-foxy-product="LID-1"
    />
    Add a lid
  </label>
  <button type="submit">Add to cart</button>
</AddToCartForm>
```

### Session variables

`sessionVariables` stores [session variables](https://www.foxy.io/help/articles/pass-session-variables-through-the-cart) on the whole cart rather than on the product. Each key is sent with Foxy's `h:` prefix: `sessionVariables={{ referrer: "spring-fair" }}` sends `h:referrer=spring-fair`.

> [!WARNING]
> Session variables are never verified, even with Foxy's product verification turned on. Customers can see and change them, so never trust them: don't use them for prices, discounts, permissions or anything else that matters if a customer edits it.

### Cart props

Foxy's [non-product cart parameters](https://www.foxy.io/help/articles/cart-parameters-reference), in camelCase, which apply to the whole cart: `cart`, `empty`, `coupon`, `redirect`, `templateSet` and `_ke`.

`cart` only takes values that add the product: `"add"`, `"checkout"` or `"checkout_paypal_express"`. `coupon` takes one code or an array of codes.

`utm` takes UTM tags by their full names: `utm={{ utm_source: "newsletter", utm_medium: "email" }}` sends `utm_source` and `utm_medium`.

## Product verification

Foxy's [HMAC product verification](https://www.foxy.io/help/articles/product-security-overview) stops customers from changing a product's price or other fields before adding it to the cart. Once it's on in your store, Foxy rejects every add-to-cart field that isn't signed with your store's secret.

To use it:

1. In the Foxy admin, turn on product verification: under **Settings › Cart**, in the Advanced section, enable "Prevent product link and form tampering".
2. Set the `FOXY_STORE_SECRET` environment variable to your store's secret. Locally, put it in a `.env` file at the root of your project, and keep that file out of version control:

   ```bash
   # .env
   FOXY_STORE_SECRET=your-store-secret
   ```

   When you deploy, set it wherever your host keeps environment variables. Pages rendered on demand read it on each request, so it must be set where they run as well as where you build.

3. Turn on the integration's `productVerification` option:

   ```js
   // astro.config.mjs
   export default defineConfig({
     integrations: [
       foxy({ store: "mystore.foxycart.com", productVerification: true }),
     ],
   });
   ```

With `productVerification` on:

- Every product needs a `code` prop, each product in `childProducts` included, because each product is signed with its code.
- A page with a form or link fails if `FOXY_STORE_SECRET` isn't set: when you build, for prerendered pages, and when it's requested, for pages rendered on demand.

## Mini-cart

A summary of the customer's cart, which Foxy fills in on page load and updates after each add and each change in the sidecart. Copy this arrangement and adapt it:

```astro
---
import {
  CartEmpty,
  CartItemLabel,
  CartLink,
  CartNotEmpty,
  CartQuantity,
  CartTotal,
} from "@foxy.io/astro/cart";
---

<div aria-live="polite" aria-atomic="true">
  <CartNotEmpty>
    <CartLink>
      <CartQuantity /> <CartItemLabel singular="item" plural="items" />: $
      <CartTotal />
    </CartLink>
  </CartNotEmpty>
  <CartEmpty>Your cart is empty</CartEmpty>
</div>
```

- `<CartNotEmpty>` and `<CartEmpty>` start hidden until Foxy shows the right one, so the empty state never flashes. Set `display` with a class, not `style`, which Foxy clears. `as="span"` renders a `span` instead of a `div`.
- `<CartQuantity>` and `<CartTotal>` show their content, such as `0`, until Foxy fills them in.
- `<CartTotal>` is the order total after discounts, written `10` or `10.50` with no currency symbol: add your own, such as `€<CartTotal />`.
- `<CartItemLabel>` shows `singular` for exactly 1 item and `plural` otherwise, including 0. It takes no other attributes.
- `<CartLink>` links to the hosted cart's cart view.
- All other parts pass attributes, such as `class`, to their element.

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
- `OrderHistory`: your markup. Lists the customer's orders.
- `SubscriptionList`: your markup. Lists the customer's subscriptions and handles changes.

The three components marked "your markup" are headless: they render only what you put inside them.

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

## License

MIT
