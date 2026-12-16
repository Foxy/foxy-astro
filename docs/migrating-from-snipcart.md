# Migrating from Snipcart

> **DRAFT.** One open item: the FAQ on importing customers and subscriptions from Snipcart. Help-center link TBD.

Snipcart and Foxy work the same way at heart: product data lives in your page's HTML, and a hosted cart does the rest. Most Snipcart attributes have a direct Foxy equivalent. In `@foxy.io/astro`, each one is a camelCase prop on `AddToCartLink` or `AddToCartForm`, so most of a migration is renaming.

**In short:** install `@foxy.io/astro`, remove Snipcart's script, swap each `snipcart-add-item` button for `AddToCartLink` or `AddToCartForm`, swap the cart button and counters for the mini-cart components, and set up shipping, tax and downloads as categories in the Foxy admin.

## Before you start

- A Foxy store, with a payment gateway connected (a test gateway is fine to start).
- Astro 7.
- A list of the Snipcart attributes your site uses. Search your project for `data-item-` and `snipcart-`.

## Steps

### 1. Install the package

```bash
npm install @foxy.io/astro
```

```js
// astro.config.mjs
import { defineConfig } from "astro/config";
import foxy from "@foxy.io/astro";

export default defineConfig({
  integrations: [foxy({ store: "mystore.foxycart.com" })],
});
```

Product verification is on by default, so set your store's cart signing key as an environment variable. Pages with a cart link or form won't build without it.

```bash
# .env
FOXY_STORE_SECRET=your-store-secret
```

### 2. Remove Snipcart's script

Delete the Snipcart snippet and `window.SnipcartSettings` from your layout. The integration loads Foxy's loader on every page, including after `<ClientRouter />` navigations, so there's nothing to add in its place.

### 3. Swap the buttons

Before:

```html
<button
  class="snipcart-add-item"
  data-item-id="astro-print"
  data-item-name="Astro Print"
  data-item-price="39.99"
  data-item-image="/images/astro-print.jpg"
  data-item-custom1-name="Frame color"
  data-item-custom1-options="Brown|Silver[+10.00]|Gold[+20.00]"
>
  Add to cart
</button>
```

After:

```astro
---
import { AddToCartForm } from "@foxy.io/astro/cart";
---

<AddToCartForm
  code="astro-print"
  name="Astro Print"
  price={39.99}
  image="/images/astro-print.jpg"
>
  <label>
    Frame color
    <select name="Frame color">
      <option value="Brown">Brown</option>
      <option value="Silver{p+10}">Silver (+10.00)</option>
      <option value="Gold{p+20}">Gold (+20.00)</option>
    </select>
  </label>
  <button type="submit">Add to cart</button>
</AddToCartForm>
```

For a product with no choices, use `AddToCartLink` with the same props. See [Products](#products) and [Custom fields](#custom-fields) for every attribute, and the [cart components guide](cart.md) for every prop.

### 4. Swap the cart button and counters

```astro
---
import { CartLink, CartQuantity, CartTotal } from "@foxy.io/astro/cart";
---

<CartLink>
  Cart (<CartQuantity />) $<CartTotal />
</CartLink>
```

See [Cart buttons and displays](#cart-buttons-and-displays).

### 5. Move shipping, tax and downloads to categories

In Snipcart these are set on each product. In Foxy they're set on a category in the Foxy admin: create one category per combination you need (for example "shipped", "not shipped", "digital"), then point each product at one with `category`. See [Shipping, tax and digital goods](#shipping-tax-and-digital-goods).

### 6. Convert subscriptions

Replace Snipcart's payment-interval attributes with `subFrequency`, and a trial with `subStartDate`. See [Subscriptions](#subscriptions).

### 7. Turn on tampering protection in the Foxy admin

Snipcart re-reads your product pages to check prices. Foxy signs them during the build instead. The package signs every link and form by default, using the `FOXY_STORE_SECRET` from step 1. In the Foxy admin, go to **Settings › Cart** and enable "Prevent product link and form tampering" so Foxy rejects anything unsigned. Every product needs a `code`, which your Snipcart `data-item-id` values already give you. See [Set it up](cart.md#set-it-up).

### 8. Set up the rest in the Foxy admin

Payment gateway, shipping rates, tax rates, store emails and receipt branding. None of these move over from Snipcart automatically.

### 9. Test, then go live

Place a test order for each kind of product you sell (shipped, digital, subscription), with product verification on. Then switch your gateway to live.

## Products

| Snipcart attribute                          | Foxy parameter                | `@foxy.io/astro` prop                 | Notes                                                                                                                                                                                                                                                             |
| ------------------------------------------- | ----------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data-item-id`                              | `code`                        | `code`                                | Required, because product verification is on by default.                                                                                                                                                                                                          |
| `data-item-name`                            | `name`                        | `name`                                | Required in both.                                                                                                                                                                                                                                                 |
| `data-item-price`                           | `price`                       | `price`                               | Required in both. For multicurrency stores, add the currency code: `price="10CAD"`.                                                                                                                                                                               |
| `data-item-url`                             | `url`                         | `url`                                 | Snipcart uses it to re-check prices. Foxy uses it as the product's link in the cart. See [Price checking](#price-checking).                                                                                                                                       |
| `data-item-description`                     | none                          | `customOptions`                       | No description parameter. Drop it, or pass it as a custom option if it should show in the cart.                                                                                                                                                                   |
| `data-item-image`                           | `image`                       | `image`                               |                                                                                                                                                                                                                                                                   |
| `data-item-quantity`                        | `quantity`                    | `quantity`                            |                                                                                                                                                                                                                                                                   |
| `data-item-min-quantity`                    | `quantity_min`                | `quantityMin`                         |                                                                                                                                                                                                                                                                   |
| `data-item-max-quantity`                    | `quantity_max`                | `quantityMax`                         |                                                                                                                                                                                                                                                                   |
| `data-item-quantity-step`                   | none                          | none                                  | No equivalent.                                                                                                                                                                                                                                                    |
| `data-item-stackable`                       | none                          | none                                  | Not needed. Foxy stacks identical products into one line, and shows products that differ in any field, such as a custom option, as separate lines. For items that need their own line, like tickets, add a field that differs per unit, such as an attendee name. |
| `data-item-weight`                          | `weight`                      | `weight`                              | Snipcart uses grams. Foxy uses the weight unit set on the product's category, so convert if it isn't grams.                                                                                                                                                       |
| `data-item-length` / `-width` / `-height`   | `length` / `width` / `height` | `length` / `width` / `height`         | Snipcart uses centimeters. Foxy uses the dimension unit set on the product's category, so convert if it isn't centimeters.                                                                                                                                        |
| `data-item-categories`                      | `category`                    | `category`                            | Not one-for-one. Snipcart takes several free-text names. Foxy takes one category code set up in the Foxy admin, and that category controls shipping, tax and delivery type.                                                                                       |
| `data-item-metadata`                        | none                          | `customOptions` or `sessionVariables` | No direct equivalent. Custom options are stored with the product and shown to the customer. Session variables apply to the whole cart and are never verified.                                                                                                     |
| `data-item-price-{list}` (alternate prices) | none                          | none                                  | No equivalent. Coupons or the discount props may cover the same need.                                                                                                                                                                                             |

## Custom fields

| Snipcart attribute                                 | Foxy equivalent                                                 | Notes                                                                                                                                                                           |
| -------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data-item-customX-name` + `-options` (dropdown)   | A `<select>` inside `AddToCartForm`                             | The field's `name` becomes the option name.                                                                                                                                     |
| Price modifier `Gold[+20.00]`                      | `Gold{p+20}`                                                    | Foxy's option modifiers also handle weight, code and category.                                                                                                                  |
| `data-item-customX-type="textarea"` / `"checkbox"` | `<textarea>` / `<input type="checkbox">` inside `AddToCartForm` | Plain HTML fields.                                                                                                                                                              |
| `data-item-customX-type="hidden"` / `"readonly"`   | `customOptions` prop                                            | A fixed value set by you, not the customer.                                                                                                                                     |
| `data-item-customX-required`                       | The `required` attribute on the field                           | Checked by the browser. Foxy has no required setting for custom options. To enforce it on the server, use Foxy's pre-payment webhook, which can reject an order before payment. |
| `data-item-customX-value`                          | The field's `value` attribute                                   |                                                                                                                                                                                 |
| `data-item-customX-placeholder`                    | The field's `placeholder` attribute                             |                                                                                                                                                                                 |

## Shipping, tax and digital goods

In Foxy these are set on a category in the Foxy admin, not on each product. Create the categories, then point products at them with `category`.

| Snipcart attribute                                                       | Foxy equivalent                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `data-item-shippable="false"`                                            | A category whose delivery type is "not shipped"                                                                                                                                                                                                        |
| `data-item-taxable` / `data-item-taxes` / `data-item-has-taxes-included` | Tax settings on the category                                                                                                                                                                                                                           |
| `data-item-file-guid` (digital goods)                                    | A downloadable product created in the Foxy admin (file, name, code and price), in a category whose delivery type is "Downloaded by the customer". The add-to-cart only needs that product's `code` and `category`; name and price come from the admin. |

## Subscriptions

| Snipcart attribute                               | `@foxy.io/astro` prop | Notes                                                                                                                                                                   |
| ------------------------------------------------ | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data-item-payment-interval` + `-interval-count` | `subFrequency`        | `Month` × 2 becomes `"2m"`. Foxy uses `d`, `w`, `m` and `y`.                                                                                                            |
| `data-item-payment-trial` (days)                 | `subStartDate`        | A start date in the future is a free trial: a 30-day trial is `subStartDate="30d"`. The subscription is created at checkout, and the first charge is on the start date. |
| `data-item-recurring-shipping`                   | none                  | Not needed. Foxy charges shipping on each renewal of a shipped subscription.                                                                                            |
| none                                             | `subEndDate`          | Foxy can end a subscription automatically, e.g. after `"1y"`. A relative end date counts from today, not from the start date.                                           |

These are Snipcart's attribute-based subscriptions. Snipcart v3 also has plan-based subscriptions, still in early access, which aren't covered here.

## Cart buttons and displays

| Snipcart                                     | Foxy                                                                                   |
| -------------------------------------------- | -------------------------------------------------------------------------------------- |
| `class="snipcart-add-item"` on a button      | `AddToCartLink` or `AddToCartForm`                                                     |
| `class="snipcart-checkout"` (opens the cart) | `<CartLink>` (opens the sidecart)                                                      |
| `class="snipcart-items-count"`               | `<CartQuantity />`                                                                     |
| `class="snipcart-total-price"`               | `<CartTotal />`. No currency symbol: add your own, e.g. `$<CartTotal />`.              |
| No equivalent                                | `<CartEmpty>` / `<CartNotEmpty>` / `<CartItemLabel>` for empty states and "item/items" |
| Snipcart script and `SnipcartSettings`       | Nothing to add. The integration loads Foxy's loader on every page.                     |

## Price checking

| Snipcart                                                                          | Foxy                                                                                                                                                        |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Crawls `data-item-url` at checkout to check each product's price against the page | Signs each product during the build (HMAC), on by default. Set `FOXY_STORE_SECRET` and turn on "Prevent product link and form tampering" in the Foxy admin. |
| `data-item-id` required                                                           | `code` required on every product, because verification is on by default. Map `data-item-id` → `code`.                                                       |
| The product URL must be reachable by Snipcart's crawler                           | No crawler, so products on pages behind a login or on localhost work too.                                                                                   |

## FAQ

**Do I have to rebuild my product pages?**
No. Your layout, styles and content stay. You replace the buttons and the cart display, and the rest of the page is untouched.

**Can my customers' accounts and orders move over?**
Not automatically. ⚠️ Confirm whether Foxy can import customers or subscriptions, and how existing Snipcart subscriptions should be handled.

**Can I keep the cart on my own site?**
Foxy's sidecart opens over your page, like Snipcart's. Checkout is on Foxy's hosted, PCI-compliant page.

**Do I need a server?**
No. Product verification signs links and forms during the build, so fully static sites work. You only need on-demand rendering for the members middleware.
