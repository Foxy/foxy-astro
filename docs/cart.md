# Cart components

The cart components add products to your store's hosted cart and show a summary of the customer's cart, on pages of your own Astro site.

They render plain HTML on the server: links and forms that point at the hosted cart, and elements that Foxy's loader fills in. They add no JavaScript of their own. Props are checked when the page renders, so a mistake fails the build, or the request for a page rendered on demand, with an error naming the component, the page and the product.

Contents:

- [Set up](#set-up)
- [Foxy's loader](#foxys-loader)
- [`<AddToCartLink>`](#addtocartlink)
- [`<AddToCartForm>`](#addtocartform)
- [Props](#props)
- [Child products](#child-products)
- [Product verification](#product-verification)
- [Mini-cart](#mini-cart)
- [Errors](#errors)

## Set up

Install the package and add the integration with your store domain, as described in [Installation](../README.md#installation). The components read the store domain from the integration's `store` option.

Every cart component is imported from `@foxy.io/astro/cart`:

| Component       | Renders                                          |
| --------------- | ------------------------------------------------ |
| `AddToCartLink` | A link that adds products to the cart.           |
| `AddToCartForm` | A form that adds products to the cart.           |
| `CartNotEmpty`  | Content shown when the cart has items.           |
| `CartEmpty`     | Content shown when the cart is empty.            |
| `CartQuantity`  | The number of items in the cart.                 |
| `CartTotal`     | The order total.                                 |
| `CartItemLabel` | "item" or "items", to match the number of items. |
| `CartLink`      | A link to the cart.                              |

## Foxy's loader

The integration loads Foxy's loader on every page, so don't add Foxy's loader snippet to your layouts. The loader opens the sidecart when a customer adds a product, and fills in the [mini-cart](#mini-cart).

The loader is added once the page is parsed, so it never blocks rendering.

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

### ClientRouter

`<ClientRouter />` works with no extra setup. After each client-side navigation, the integration loads a fresh copy of the loader, so Foxy picks up the new page's forms, links and mini-cart.

## `<AddToCartLink>`

A link that adds a product to the cart:

```astro
---
import { AddToCartLink } from "@foxy.io/astro/cart";
---

<AddToCartLink name="Mug" price={12.5} code="MUG-1" class="button">
  Buy a mug
</AddToCartLink>
```

The props become URL-encoded query parameters of a link to your store's hosted cart:

```html
<a
  class="button"
  href="https://mystore.foxycart.com/cart?name=Mug&price=12.5&code=MUG-1"
>
  Buy a mug
</a>
```

- The link's content is whatever you put inside it.
- Other attributes, such as `class` or `target`, go on the `<a>`. The component sets `href`, so an `href` you pass is ignored.
- It takes the [props](#props) that any product takes.

Use a link when the customer has nothing to choose. To let them pick a size or type an engraving, use a form.

## `<AddToCartForm>`

A form that posts to your store's cart:

```astro
---
import { AddToCartForm } from "@foxy.io/astro/cart";
---

<AddToCartForm name="Mug" price={12.5} code="MUG-1" class="product-form">
  <label for="size">Size</label>
  <select id="size" name="size">
    <option value="Small">Small</option>
    <option value="Large{p+2}">Large (+2.00)</option>
  </select>
  <label for="engraving">Engraving</label>
  <input id="engraving" type="text" name="engraving" maxlength="20" />
  <label for="quantity">Quantity</label>
  <input id="quantity" type="number" name="quantity" value="1" min="1" />
  <button type="submit">Add to cart</button>
</AddToCartForm>
```

The props become hidden fields, followed by the markup you put inside the form:

```html
<form
  class="product-form"
  action="https://mystore.foxycart.com/cart"
  method="post"
>
  <input type="hidden" name="name" value="Mug" />
  <input type="hidden" name="price" value="12.5" />
  <input type="hidden" name="code" value="MUG-1" />
  <label for="size">Size</label>
  <select id="size" name="size">
    …
  </select>
  …
</form>
```

- Other attributes, such as `class` or `id`, go on the `<form>`. The component sets `action` and `method`, so ones you pass are ignored.
- It takes the same [props](#props) as the link.

### A prop or a field, not both

A field can be set by a prop or by your markup, not both. `quantity={2}` together with a `quantity` input fails the build:

```text
@foxy.io/astro: <AddToCartForm> on page /shop/mug/: product "Mug" has the field "quantity" set both by a prop and in the slot.
```

To let customers choose, leave the prop out. The same goes for object props: `customOptions={{ color: "Red" }}` together with a `color` field fails.

## Props

The form and the link take the same props. Props you leave out, or give as `undefined`, `null` or an empty string, send nothing.

### Product props

Foxy's [product parameters](https://www.foxy.io/help/categories/product-parameters) in camelCase:

| Prop                         | Parameter                      | Value                                                            |
| ---------------------------- | ------------------------------ | ---------------------------------------------------------------- |
| `name`                       | `name`                         | Required. Shown in the cart.                                     |
| `price`                      | `price`                        | Required. A number, or a string with a currency code: `"10CAD"`. |
| `code`                       | `code`                         | The product's SKU.                                               |
| `image`                      | `image`                        | A URL, or a path on the store domain.                            |
| `url`                        | `url`                          | The product's page.                                              |
| `quantity`                   | `quantity`                     | A whole number. Default 1.                                       |
| `quantityMin`                | `quantity_min`                 | The fewest of this product a cart can hold.                      |
| `quantityMax`                | `quantity_max`                 | The most of this product a cart can hold.                        |
| `category`                   | `category`                     | The code of a category set up in the store.                      |
| `expires`                    | `expires`                      | Minutes until it leaves the cart, or a Unix timestamp.           |
| `weight`                     | `weight`                       | In the category's weight unit.                                   |
| `length`, `width`, `height`  | `length`, `width`, `height`    | Stored with the product.                                         |
| `shipTo`                     | `shipto`                       | The shipping address's name, for multiship stores.               |
| `subFrequency`               | `sub_frequency`                | How often a subscription renews: `"1m"`, `"2w"`.                 |
| `subStartDate`               | `sub_startdate`                | `YYYYMMDD`, a day of the month, or relative: `"7d"`.             |
| `subEndDate`                 | `sub_enddate`                  | `YYYYMMDD`, or relative: `"1y"`.                                 |
| `discountQuantityAmount`     | `discount_quantity_amount`     | A quantity discount: `"Bulk{allunits\|5-2}"`.                    |
| `discountQuantityPercentage` | `discount_quantity_percentage` | A quantity discount in percent.                                  |
| `discountPriceAmount`        | `discount_price_amount`        | A discount by the product's total price.                         |
| `discountPricePercentage`    | `discount_price_percentage`    | A discount in percent by the product's total price.              |

Leaving out `name` or `price` fails the build. The one exception is a form with a `price` field, such as a donation form that asks for the amount.

### Google Analytics

`ga` takes Foxy's [Google Analytics parameters](https://www.foxy.io/help/articles/google-analytics-parameters), keyed by GA4's item parameter names. Customers don't see them.

| Prop                                                    | Sends                                           |
| ------------------------------------------------------- | ----------------------------------------------- |
| `ga={{ item_id: "MUG-1" }}`                             | `_ga_item_id=MUG-1`                             |
| `ga={{ item_brand: "Acme", item_category: "Kitchen" }}` | `_ga_item_brand=Acme&_ga_item_category=Kitchen` |

The keys are `item_id`, `item_name`, `affiliation`, `item_brand`, `item_category` to `item_category5`, `item_list_id`, `item_list_name`, `item_variant` and `location_id`. Another key, or a value over 255 characters, fails the build.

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

These fail the build:

| Custom option                        | Why                                              |
| ------------------------------------ | ------------------------------------------------ |
| `{ price: "5" }`, `{ quantity: 2 }`  | A Foxy parameter: use its prop, such as `price`. |
| `{ "h:referrer": "fair" }`           | A session variable: use `sessionVariables`.      |
| A name over 100 characters           | Over Foxy's limit.                               |
| A value over 1024 characters         | Over Foxy's limit.                               |
| More than 100 options on one product | Over Foxy's limit.                               |

### Session variables

`sessionVariables` stores [session variables](https://www.foxy.io/help/articles/pass-session-variables-through-the-cart) on the whole cart rather than on the product. Each key is sent with Foxy's `h:` prefix, which you leave out:

| Prop                                                 | Sends                    |
| ---------------------------------------------------- | ------------------------ |
| `sessionVariables={{ referrer: "spring-fair" }}`     | `h:referrer=spring-fair` |
| `sessionVariables={{ "h:referrer": "spring-fair" }}` | Fails the build.         |

> [!WARNING]
> Session variables are never verified, even with product verification on. Customers can see and change them, so never trust them: don't use them for prices, discounts, permissions or anything else that matters if a customer edits it.

### Cart props

Foxy's [non-product cart parameters](https://www.foxy.io/help/articles/cart-parameters-reference) in camelCase. They apply to the whole cart, and are never signed.

| Prop          | Parameter      | Value                                                                                                                             |
| ------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `cart`        | `cart`         | `"add"` (Foxy's default), `"checkout"` or `"checkout_paypal_express"`.                                                            |
| `empty`       | `empty`        | `true` empties the cart first, `"reset"` also resets the session.                                                                 |
| `coupon`      | `coupon`       | One code, or an array of codes: `["SPRING", "VIP"]` sends `SPRING,VIP`.                                                           |
| `redirect`    | `redirect`     | A path on the store domain to go to after adding.                                                                                 |
| `templateSet` | `template_set` | The code of a template set.                                                                                                       |
| `_ke`         | `_ke`          | Passed on to Klaviyo.                                                                                                             |
| `utm`         | `utm_*`        | UTM tags, keyed by `utm_source`, `utm_medium`, `utm_campaign`, `utm_term` or `utm_content`: `utm={{ utm_source: "newsletter" }}`. |

`cart` only takes values that add the product: `cart="view"` fails the build. To link to the cart, use [`<CartLink>`](#cartlink).

## Child products

`childProducts` adds further products with the main one, in one form or link. Each takes the same props as the main product, except `sessionVariables` and the cart props, which apply to the whole cart:

```astro
<AddToCartLink
  name="Mug"
  price={12.5}
  code="MUG-1"
  childProducts={[
    { name: "Lid", price: 2 },
    { name: "Coaster set", price: 8, isChild: false },
  ]}
>
  Buy a mug with a lid and coasters
</AddToCartLink>
```

The component numbers each product's parameters with Foxy's multi-product prefixes, in array order, so you never write them:

| Product     | Parameters (before URL encoding)           |
| ----------- | ------------------------------------------ |
| Mug         | `name=Mug&price=12.5&code=MUG-1`           |
| Lid         | `2:name=Lid&2:price=2&2:parent_code=MUG-1` |
| Coaster set | `3:name=Coaster set&3:price=8`             |

- Products are child products by default: Foxy links each one to the main product by its `code`, and removes it from the cart with it. So the main product needs a `code`, or the build fails.
- `isChild: false` adds the product on its own, with no `parent_code`.

### Form fields for another product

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
  <input
    id="add-lid"
    type="checkbox"
    name="quantity"
    value="1"
    data-foxy-product="LID-1"
  />
  <label for="add-lid">Add a lid</label>
  <button type="submit">Add to cart</button>
</AddToCartForm>
```

Here the lid's fields go out as `2:color` and `2:quantity`. The lid is added only when the box is checked: then the form sends both quantities, and Foxy uses the last.

These fail the build:

| Markup                                                       | Why                                                  |
| ------------------------------------------------------------ | ---------------------------------------------------- |
| `data-foxy-product="LID-2"`, with no product of that code    | It names no product.                                 |
| `data-foxy-product="LID-1"`, with two products coded `LID-1` | It names more than one.                              |
| `<input name="2:color">`, with no child products             | Numbered for no product in the form.                 |
| `<input name="coupon" data-foxy-product="LID-1">`            | `coupon` applies to the whole cart, not one product. |

## Product verification

Foxy's [HMAC product verification](https://www.foxy.io/help/articles/product-security-overview) stops anyone from changing a product's price or other fields before adding it to the cart. Once it's on in your store, Foxy rejects every add-to-cart field that isn't signed with your store's secret.

### Set it up

The integration's `productVerification` option is on by default, so it signs every add-to-cart link and form. To use it:

1. In the Foxy admin, go to **Settings › Cart**. In the Advanced section, enable "Prevent product link and form tampering".
2. Set the `FOXY_STORE_SECRET` environment variable to the cart signing key:

   ```bash
   # .env
   FOXY_STORE_SECRET=your-store-secret
   ```

The secret is read on the server only. Astro fails the build if browser code imports it, and it never appears in a page.

With `productVerification` on:

- Every product needs a `code`, each product in `childProducts` included, because each product is signed with its code. In a form, the main product's code can instead come from a fixed field, such as `<input type="hidden" name="code" value="MUG-1">`.
- A page with a form or link fails if `FOXY_STORE_SECRET` isn't set: when you build, for prerendered pages, and when it's requested, for pages rendered on demand.

> [!WARNING]
> The components sign whatever values you give them. Never pass a value that a visitor controls, such as a URL parameter, a cookie, form input or a header, to a component's props or to a fixed field in its slot. On a page rendered on demand, `<AddToCartLink code="MUG-1" price={Astro.url.searchParams.get("price")}>` hands any visitor a validly signed link at the price they choose. Take prices and other product data only from sources you control, such as your code, content collections or your own CMS. To let customers set a value on purpose, use an [open field](#open-foxy-parameters).

### What's signed

A signed field's value is fixed: Foxy rejects the add if a customer changes it. An open field is signed so that Foxy accepts any value a customer gives it.

In a link, every product parameter is signed with its value. In a form, the props' hidden fields are too, and the fields in your markup are signed by what customers can do with them:

| Field in your markup                                 | Signed as                                                               |
| ---------------------------------------------------- | ----------------------------------------------------------------------- |
| `<input type="hidden" name="note" value="Hi">`       | Fixed.                                                                  |
| `<input type="checkbox" name="gift" value="Yes">`    | Fixed.                                                                  |
| `<input type="radio" name="color" value="Red">`      | Fixed, each radio on its own value.                                     |
| `<select name="size">` with `<option>` values        | Fixed, each option on its own value.                                    |
| `<button name="plan" value="Pro">`                   | Fixed.                                                                  |
| `<input name="color" value="Red" readonly>`          | Fixed.                                                                  |
| `<input type="text" name="engraving">`               | Open: customers type anything.                                          |
| `<input type="number" name="quantity" value="1">`    | Open.                                                                   |
| `<textarea name="message">`                          | Open.                                                                   |
| `<input type="hidden" name="note" value="">`         | Open, because its value is empty.                                       |
| `<input type="hidden" name="note" value="--OPEN--">` | Open. The marker is removed.                                            |
| `<option value="">Choose a size</option>`            | Not signed. Foxy drops an empty value, and the select stays `required`. |
| `<input type="radio" name="color" value="">`         | Not signed. Foxy drops an empty value.                                  |
| `<input type="radio" name="color" value="--OPEN--">` | Fails the build: customers can't type into a radio.                     |
| `<input type="file">`                                | Not signed.                                                             |

`readonly` fixes only text-like inputs and textareas: browsers ignore it on inputs such as a range or a color picker, which stay open.

Fields inside a `<template>` in the form are signed too, so a script can add them to the form later. Fields a script creates any other way are not signed.

### Fields that are never signed

Foxy leaves some fields out of verification, so the component never signs them, and customers can change them:

- The [cart props](#cart-props): `cart`, `empty`, `coupon`, `redirect`, `template_set`, `_ke` and the UTM tags.
- Session variables, and any field starting with `h:`, `x:`, `__` or `utm_`.
- Checkout prefill fields, such as `customer_email` or `billing_city`.

### Open Foxy parameters

A Foxy parameter other than `quantity`, such as `price`, `code` or `weight`, that customers can type into or leave empty fails the build, so that no price is left open by accident. To let customers set it on purpose, such as the amount in a donation form, give the field the value `--OPEN--`. The component removes the marker, so customers see an empty field:

| Field in your markup                                  | Result                                       |
| ----------------------------------------------------- | -------------------------------------------- |
| `<input type="number" name="price">`                  | Fails the build.                             |
| `<input type="number" name="price" value="--OPEN--">` | Open on purpose, such as for a donation.     |
| `<input type="radio" name="price" value="10">`        | Fixed: customers choose one of your amounts. |
| `<input type="text" name="code">`                     | Fails the build: the code must be fixed.     |

### Turn it off

If your store doesn't use product verification, turn the option off:

```js
// astro.config.mjs
export default defineConfig({
  integrations: [
    foxy({ store: "mystore.foxycart.com", productVerification: false }),
  ],
});
```

With it off, links and forms aren't signed, products don't require a `code` (except a main product with child products), and `FOXY_STORE_SECRET` isn't read.

> [!WARNING]
> Turn off "Prevent product link and form tampering" in the Foxy admin too. If it's still enabled, Foxy rejects every add from an unsigned link or form.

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

The parts carry Foxy's mini-cart hooks, so they work anywhere in the page, in any arrangement. The `aria-live` wrapper makes screen readers announce the change when Foxy updates the cart.

### `<CartNotEmpty>` and `<CartEmpty>`

Shown when the cart has items, and when it's empty. Both start hidden until Foxy shows the right one, so the empty state never flashes.

- Foxy shows an element by clearing its inline `display`, so set `display` with a class, not `style`.
- `as="span"` renders a `span` instead of a `div`, for use inside inline content.
- Other attributes go on the element.

### `<CartQuantity>` and `<CartTotal>`

A `<span>` that Foxy fills in with the number of items, or the order total.

- They show their content, such as `0`, until Foxy fills them in: `<CartQuantity>0</CartQuantity>`.
- `<CartTotal>` is the order total after discounts, written `10` or `10.50` with no currency symbol: add your own, such as `€<CartTotal />`.
- Other attributes go on the `<span>`.

### `<CartItemLabel>`

The word for the items, to match their number:

| Items in the cart | `<CartItemLabel singular="item" plural="items" />` shows |
| ----------------- | -------------------------------------------------------- |
| 0                 | items                                                    |
| 1                 | item                                                     |
| 2 and more        | items                                                    |

It renders one `<span>` for each word and takes no other attributes. To style it, style its parent.

### `<CartLink>`

A link to show the cart: `https://mystore.foxycart.com/cart?cart=view`. Its content is whatever you put inside it. Other attributes go on the `<a>`. The component sets `href`, so an `href` you pass is ignored.

## Errors

Every error names the component, the page and the product, and Astro shows it with a hint on how to fix it:

```text
@foxy.io/astro: <AddToCartLink> on page /shop/mug/: product "Mug" has no `price`.

Give the product a price, such as price={10} or price="10CAD".
```

A prerendered page fails the build. A page rendered on demand fails the request, with the same error.

A product in `childProducts` is named by its name, its code, or else its place in the array, such as `childProducts[1]`.
