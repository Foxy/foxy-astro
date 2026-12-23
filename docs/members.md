# Members middleware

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

## An adapter in production

The middleware runs on the server, per request: it reads the visitor's cookie and can redirect before a page renders. `astro dev` runs it with no extra setup, because the dev server is a server. A deployed site needs one too. That is Astro's adapter: the piece that runs your on-demand pages on your host instead of only writing static files at build time.

Without an adapter there is nothing to run the middleware in production. Pages are prerendered at build time, before any visitor arrives, so no per-visitor check can happen. Adding an adapter is not enough on its own either: with an adapter, a page is still prerendered unless you render it on demand (below).

Pick the adapter for where you deploy. Astro ships official ones for Node.js, Cloudflare, Vercel and Netlify, and others exist for other hosts. The middleware uses only web-standard APIs (`fetch`, `crypto.subtle`, `Request` and `Response`), so it is not tied to one of them; what differs is the host's setup, not the middleware. `npx astro add <name>` installs the adapter and edits `astro.config.mjs` for you (`node`, `cloudflare`, `vercel`, `netlify`). By hand, it is the package plus one line in the config, next to the `foxy` integration above:

Node.js (a standalone server you run yourself, `node dist/server/entry.mjs`):

```js
// astro.config.mjs
import node from "@astrojs/node";

export default defineConfig({
  adapter: node({ mode: "standalone" }),
});
```

Cloudflare (Workers):

```js
// astro.config.mjs
import cloudflare from "@astrojs/cloudflare";

export default defineConfig({
  adapter: cloudflare(),
});
```

Vercel:

```js
// astro.config.mjs
import vercel from "@astrojs/vercel";

export default defineConfig({
  adapter: vercel(),
});
```

Then render the protected pages on demand, one of two ways:

- `output: "server"`: every page renders on demand. Prerender individual pages that never change with `export const prerender = true`.
- Default static output: add `export const prerender = false;` at the top of each protected page — and of any endpoint or page that calls `requireCustomer` or `getCustomer`. The rest of the site stays prerendered.

```astro
---
// src/pages/members/index.astro
export const prerender = false;
---
```

On Vercel, leave ISR caching off for protected routes, or exclude their paths from it. With ISR on, middleware bundled into the function runs only when the cached page is regenerated, not on every request.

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
- It needs on-demand rendering, which takes an adapter in production: see [An adapter in production](#an-adapter-in-production). With Astro's default static output, each protected page also needs `export const prerender = false`; with `output: "server"` pages are on-demand already. Prerendered pages are not protected: a rule that matches one redirects everyone to sign-in. With the integration's `members` option, the build ends with one warning that lists each prerendered page a rule covers, as served (with your `base`). The sign-in and denied pages are never listed, including when you give them as absolute URLs. The build still succeeds, so fix the pages or set `output: "server"`. The integration's middleware does not also log a line per page during the build. The middleware does log a warning when it handles such a page in `astro dev`, and with `foxyMembers` in `src/middleware.ts`, where there is no build summary.
- A rule covers the paths it lists. Static assets are not checked. Endpoints, actions and server islands have their own paths, so a page's rule does not cover them: add rules for their paths or check the customer inside them.
- Paths are case-sensitive. A rule matches with or without the site's `base`.
- Subscription rules read up to 300 subscriptions and trust the subscription's active flag. Attribute rules read the first 300 attributes.
- Customer API answers are cached for 60 seconds by default, under a hashed copy of the session token. A customer who cancels can keep access for up to that long. A session token the Customer API refuses is remembered for as long, so a bad cookie is not checked again on every request. Set `cacheSeconds` to change it.
- Each new session cookie value on a path a rule covers costs one Customer API call, so set a request limit per visitor for those paths at your host, CDN or firewall.
- The middleware asks the Customer API about the visitor only on paths a rule covers. On other paths it makes no call and `Astro.locals.foxy.customer` is `null`, whether or not the visitor is signed in: call [`getCustomer`](#check-a-customer-in-a-page) in a page that needs the customer.
- Responses for protected pages, and for any other on-demand page when the visitor has a session cookie, carry `Cache-Control: private, no-store`. A `Cache-Control` the page sets itself stays only when it has `private` or `no-store` without an argument and has neither `public` nor `s-maxage`. Any other value is replaced, because shared caches may store the response: a plain `max-age`, `no-cache` on its own, and `private="..."` or `no-cache="..."`, which cover only the named header fields. `requireCustomer` and `getCustomer` apply the same rule in a page's own frontmatter. In a component or layout they run too late to set the header: without the middleware, set `Cache-Control: private, no-store` in the page yourself.
- Malformed paths (dot segments, backslashes, over-long paths) get a 400.
- If the Customer API cannot be reached, a visitor to a path a rule covers gets a 503.

## Check a customer in a page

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
