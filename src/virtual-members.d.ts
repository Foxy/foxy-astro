// Types for the members virtual module, which only the integration's middleware entry imports.
// The integration provides it when its `members` option is set, with Astro's `base` added.
declare module "virtual:@foxy.io/astro/members" {
  const options: import("./server/members").MembersOptions;
  export default options;
  /** True in `astro build`, where the integration reports prerendered pages itself. */
  export const quietPrerender: boolean;
}
