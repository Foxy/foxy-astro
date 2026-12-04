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

## License

MIT
