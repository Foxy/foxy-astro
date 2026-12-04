// Types for the config virtual module, which components import on the server.
// It holds no secrets: anything here can end up in client bundles if a client script imports it.
declare module "virtual:@foxy.io/astro/config" {
  const config: import("./config.ts").FoxyConfig;
  export default config;
}
