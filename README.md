# @foxy.io/astro

Astro components for selling through a [Foxy](https://www.foxy.io) store's hosted cart.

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

### Product props

Foxy's [product parameters](https://www.foxy.io/help/categories/product-parameters), in camelCase: `name`, `price`, `code`, `image`, `url`, `quantity`, `quantityMin`, `quantityMax`, `category`, `expires`, `weight`, `length`, `width`, `height`, `shipTo`, `subFrequency`, `subStartDate`, `subEndDate`, `discountQuantityAmount`, `discountQuantityPercentage`, `discountPriceAmount` and `discountPricePercentage`.

`name` and `price` are required: leaving either out fails the build. `price` is a number, or a string with a currency code, e.g. `"10CAD"`.

`ga` takes Foxy's [Google Analytics parameters](https://www.foxy.io/help/articles/google-analytics-parameters), keyed by GA4's item parameter names: `ga={{ item_id: "MUG-1", item_brand: "Acme" }}` sends `_ga_item_id` and `_ga_item_brand`. Customers don't see them.

### Cart props

Foxy's [non-product cart parameters](https://www.foxy.io/help/articles/cart-parameters-reference), in camelCase, which apply to the whole cart: `cart`, `empty`, `coupon`, `redirect`, `templateSet` and `_ke`.

`cart` only takes values that add the product: `"add"`, `"checkout"` or `"checkout_paypal_express"`. `coupon` takes one code or an array of codes.

`utm` takes UTM tags by their full names: `utm={{ utm_source: "newsletter", utm_medium: "email" }}` sends `utm_source` and `utm_medium`.

## License

MIT
