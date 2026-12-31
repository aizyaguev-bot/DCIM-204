// The pure part of LazyPart.jsx: a part's code loader that remembers a failed attempt (so Try again fetches the code
// again, and a part that loaded is never swapped for a new copy), and the error a failed load becomes. Only a
// PartLoadError is shown as "could not load"; any other error goes to the parent, as it did before parts were lazy.

export class PartLoadError extends Error {
  constructor(cause) {
    super(`Lab Manager could not load part of the page: ${cause?.message || String(cause)}`, { cause });
    this.name = "PartLoadError";
  }
}

export const sentence = text => (text ? text[0].toUpperCase() + text.slice(1) : "");

// load: () => import("./Page.jsx"); name: the export shown ("default"). attempt() resolves to { default: component }
// for React.lazy. retry() answers whether the last attempt failed (and forgets it): only then is a new lazy needed.
export function partLoader(load, { name = "default" } = {}) {
  let failed = false;
  return {
    attempt: () => Promise.resolve().then(load).then(module => {
      const component = module?.[name];
      if (!component) throw new Error(`the module has no ${name} export`);
      return { default: component };
    }).catch(cause => {
      failed = true;
      throw new PartLoadError(cause);
    }),
    retry() {
      const was = failed;
      failed = false;
      return was;
    },
  };
}
