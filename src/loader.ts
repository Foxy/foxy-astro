/**
 * The inline script the integration puts in every page's `<head>`. It adds Foxy's loader once the
 * page is parsed, so the loader never blocks rendering and the page's own inline scripts (which may
 * set Foxy hooks such as `FC.onLoad`) run first. With `<ClientRouter />`, it adds a fresh loader
 * after each client-side navigation, removing any previous one.
 *
 * - The window flag makes it register its listeners once per tab, however often the script runs.
 * - `astro:page-load` also fires on the first load (after `DOMContentLoaded`); comparing
 *   `document.body`, which `<ClientRouter />` replaces on each navigation, stops the loader being
 *   added twice for the same page.
 */
export function loaderBootstrap(loaderUrl: string): string {
  return `(function (src) {
  if (window.__foxyAstroLoader) return;
  window.__foxyAstroLoader = true;
  var loadedFor;
  function load() {
    if (loadedFor === document.body) return;
    loadedFor = document.body;
    document.querySelectorAll("script[data-foxy-astro-loader]").forEach(function (old) {
      old.remove();
    });
    var script = document.createElement("script");
    script.src = src;
    script.setAttribute("data-cfasync", "false");
    script.setAttribute("data-foxy-astro-loader", "");
    document.body.appendChild(script);
  }
  document.addEventListener("DOMContentLoaded", load);
  document.addEventListener("astro:page-load", load);
})(${JSON.stringify(loaderUrl)});`;
}
