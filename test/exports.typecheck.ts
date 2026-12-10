// Type-level checks, verified by `npm run check`: each `@ts-expect-error` must have an error under it.
import foxy, { type FoxyMembersOptions } from "@foxy.io/astro";
import {
  AddToCartForm,
  AddToCartLink,
  CartEmpty,
  CartItemLabel,
  CartLink,
  CartNotEmpty,
  CartQuantity,
  CartTotal,
} from "@foxy.io/astro/cart";
import type { ComponentProps } from "astro/types";
import config from "virtual:@foxy.io/astro/config";

foxy({ store: "mystore.foxycart.com" });

// @ts-expect-error `store` is required.
foxy({});

// @ts-expect-error `store` must be a string.
foxy({ store: 42 });

// @ts-expect-error options are required.
foxy();

foxy({ store: "mystore.foxycart.com", productVerification: true });

// @ts-expect-error `productVerification` must be a boolean.
foxy({ store: "mystore.foxycart.com", productVerification: "true" });

config.storeDomain satisfies string;
config.loaderUrl satisfies string;
config.hostedCartUrl satisfies string;
config.productVerification satisfies boolean;

// @ts-expect-error the config module has no field for any secret.
void config.secret;

type LinkProps = ComponentProps<typeof AddToCartLink>;

({ name: "Mug", price: 10 }) satisfies LinkProps;
({
  name: "Mug",
  price: "10CAD",
  class: "buy",
  target: "_blank",
}) satisfies LinkProps;
({
  name: "Mug",
  quantityMin: 1,
  subStartDate: "7d",
  shipTo: "Mom",
}) satisfies LinkProps;

// @ts-expect-error `name` is required.
({ price: 10 }) satisfies LinkProps;

// @ts-expect-error `price` is a number or a string.
({ name: "Mug", price: true }) satisfies LinkProps;

// @ts-expect-error the component sets `href`.
({ name: "Mug", price: 10, href: "/x" }) satisfies LinkProps;

// @ts-expect-error props are camelCase, not Foxy's names.
({ name: "Mug", price: 10, quantity_min: 1 }) satisfies LinkProps;

// @ts-expect-error `parent_code` is not a product prop.
({ name: "Mug", price: 10, parentCode: "X" }) satisfies LinkProps;

({
  name: "Mug",
  price: 10,
  cart: "checkout",
  empty: "reset",
  coupon: ["A", "B"],
}) satisfies LinkProps;
({
  name: "Mug",
  price: 10,
  templateSet: "eur",
  utm: { utm_source: "x", utm_content: "y" },
  _ke: "k",
}) satisfies LinkProps;

// @ts-expect-error `cart="view"` adds nothing.
({ name: "Mug", price: 10, cart: "view" }) satisfies LinkProps;

// @ts-expect-error cart props are camelCase, not Foxy's names.
({ name: "Mug", price: 10, template_set: "eur" }) satisfies LinkProps;

// @ts-expect-error `output` is for JSON requests, not a cart prop.
({ name: "Mug", price: 10, output: "json" }) satisfies LinkProps;

({
  name: "Mug",
  price: 10,
  ga: { item_id: "MUG-1", item_category5: "x" },
}) satisfies LinkProps;

// @ts-expect-error `ga` keys are GA4's item parameter names.
({ name: "Mug", price: 10, ga: { item_sku: "X" } }) satisfies LinkProps;

// @ts-expect-error `ga` keys are GA4's snake_case names, not camelCase.
({ name: "Mug", price: 10, ga: { itemId: "X" } }) satisfies LinkProps;

// @ts-expect-error `utm` keys are the full standard names.
({ name: "Mug", price: 10, utm: { source: "x" } }) satisfies LinkProps;

// @ts-expect-error UTM tags go in `utm`, not flat props.
({ name: "Mug", price: 10, utmSource: "x" }) satisfies LinkProps;

({
  name: "Mug",
  price: 10,
  customOptions: { "Gift Wrap": "Yes{p+3}", size: 12 },
  sessionVariables: { referrer: "fair", shipto_residential: true },
}) satisfies LinkProps;

({
  name: "Mug",
  price: 10,
  // @ts-expect-error Custom Option values are strings or numbers.
  customOptions: { color: ["Red"] },
}) satisfies LinkProps;

({
  name: "Mug",
  price: 10,
  // @ts-expect-error Session Variable values are strings, numbers or booleans.
  sessionVariables: { a: { b: 1 } },
}) satisfies LinkProps;

type FormProps = ComponentProps<typeof AddToCartForm>;

({
  name: "Mug",
  price: 10,
  class: "buy",
  id: "mug-form",
  target: "_blank",
  customOptions: { color: "Red" },
  sessionVariables: { referrer: "fair" },
  coupon: "A",
}) satisfies FormProps;

// @ts-expect-error `name` is required.
({ price: 10 }) satisfies FormProps;

// @ts-expect-error the component sets `action`.
({ name: "Mug", price: 10, action: "/x" }) satisfies FormProps;

// @ts-expect-error the component sets `method`.
({ name: "Mug", price: 10, method: "get" }) satisfies FormProps;

// @ts-expect-error props are camelCase, not Foxy's names.
({ name: "Mug", price: 10, quantity_min: 1 }) satisfies FormProps;

({
  name: "Mug",
  price: 10,
  code: "MUG-1",
  childProducts: [
    { name: "Lid", price: 2, customOptions: { color: "Red" } },
    { name: "Card", price: "3CAD", isChild: false },
  ],
}) satisfies FormProps;

({
  name: "Mug",
  price: 10,
  childProducts: [{ name: "Lid", price: 2, ga: { item_brand: "Acme" } }],
}) satisfies LinkProps;

({
  name: "Mug",
  price: 10,
  // @ts-expect-error a child product needs a name.
  childProducts: [{ price: 2 }],
}) satisfies LinkProps;

({
  name: "Mug",
  price: 10,
  // @ts-expect-error `isChild` is a boolean.
  childProducts: [{ name: "Lid", price: 2, isChild: "no" }],
}) satisfies FormProps;

({
  name: "Mug",
  price: 10,
  // @ts-expect-error session variables apply to the whole cart, not a child product.
  childProducts: [{ name: "Lid", price: 2, sessionVariables: { a: "b" } }],
}) satisfies FormProps;

({
  name: "Mug",
  price: 10,
  // @ts-expect-error cart props apply to the whole cart, not a child product.
  childProducts: [{ name: "Lid", price: 2, coupon: "A" }],
}) satisfies LinkProps;

({
  name: "Mug",
  price: 10,
  // @ts-expect-error a child product has no child products of its own.
  childProducts: [{ name: "Lid", price: 2, childProducts: [] }],
}) satisfies LinkProps;

type NotEmptyProps = ComponentProps<typeof CartNotEmpty>;
type EmptyProps = ComponentProps<typeof CartEmpty>;

({}) satisfies NotEmptyProps;
({}) satisfies EmptyProps;
({ as: "div" }) satisfies NotEmptyProps;
({ as: "span" }) satisfies EmptyProps;
({
  class: "summary",
  "class:list": ["a", { b: true }],
  id: "cart",
  "data-test": "x",
  "aria-label": "Cart",
  style: { color: "red" },
}) satisfies NotEmptyProps;
({ class: "empty", style: "color:red" }) satisfies EmptyProps;

// @ts-expect-error `as` is `div` or `span`.
({ as: "p" }) satisfies NotEmptyProps;

// @ts-expect-error `as` is `div` or `span`.
({ as: "button" }) satisfies EmptyProps;

type QuantityProps = ComponentProps<typeof CartQuantity>;
type TotalProps = ComponentProps<typeof CartTotal>;

({}) satisfies QuantityProps;
({
  class: "count",
  id: "n",
  "data-test": "x",
  "aria-hidden": "true",
}) satisfies QuantityProps;
({ class: "total", "class:list": ["a"] }) satisfies TotalProps;

// @ts-expect-error the currency symbol goes in the surrounding markup.
({ currency: "EUR" }) satisfies TotalProps;

type ItemLabelProps = ComponentProps<typeof CartItemLabel>;

({ singular: "item", plural: "items" }) satisfies ItemLabelProps;

// @ts-expect-error `plural` is required.
({ singular: "item" }) satisfies ItemLabelProps;

// @ts-expect-error `singular` is required.
({ plural: "items" }) satisfies ItemLabelProps;

({
  singular: "item",
  plural: "items",
  // @ts-expect-error the label takes no other attributes.
  class: "label",
}) satisfies ItemLabelProps;

type CartLinkProps = ComponentProps<typeof CartLink>;

({}) satisfies CartLinkProps;
({
  class: "cart",
  id: "c",
  target: "_top",
  "aria-label": "Cart",
}) satisfies CartLinkProps;

// @ts-expect-error the component sets `href`.
({ href: "/cart" }) satisfies CartLinkProps;

// The `members` option takes the middleware's options, except `base` and `fetch`.
foxy({
  store: "mystore.foxycart.com",
  members: {
    signInUrl: "/sign-in",
    deniedUrl: "/upgrade",
    cacheSeconds: 30,
    rules: [
      { paths: ["/members/*"], activeSubscription: { code: "gold" } },
      { paths: ["/pro/*"], attribute: { name: "plan", value: "pro" } },
    ],
  },
});

// @ts-expect-error `members` needs `signInUrl`.
foxy({ store: "mystore.foxycart.com", members: { rules: [] } });

// @ts-expect-error `members` needs `rules`.
foxy({ store: "mystore.foxycart.com", members: { signInUrl: "/sign-in" } });

type Members = FoxyMembersOptions;

({ signInUrl: "/sign-in", rules: [] }) satisfies Members;

// @ts-expect-error the integration passes Astro's `base`.
({ signInUrl: "/sign-in", rules: [], base: "/shop" }) satisfies Members;

// @ts-expect-error a function cannot cross from the config into the middleware.
({ signInUrl: "/sign-in", rules: [], fetch }) satisfies Members;

foxy({
  store: "mystore.foxycart.com",
  // @ts-expect-error `base` is Astro's, not a members option.
  members: { signInUrl: "/sign-in", rules: [], base: "/shop" },
});
