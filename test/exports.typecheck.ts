// Type-level checks, verified by `npm run check`: each `@ts-expect-error` must have an error under it.
import foxy from "@foxy.io/astro";
import "@foxy.io/astro/cart";
import config from "virtual:@foxy.io/astro/config";

foxy({ store: "mystore.foxycart.com" });

// @ts-expect-error `store` is required.
foxy({});

// @ts-expect-error `store` must be a string.
foxy({ store: 42 });

// @ts-expect-error options are required.
foxy();

config.storeDomain satisfies string;
config.loaderUrl satisfies string;
config.hostedCartUrl satisfies string;

// @ts-expect-error the config module has no field for any secret.
void config.secret;
