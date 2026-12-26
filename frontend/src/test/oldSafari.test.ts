/* Safari before 16.4 (older iPads) throws on a regex lookbehind. Vite's build turns such a literal into new RegExp(), so
   one at the top of a module stops the app before its first render: a white page. ESLint refuses the literals; this
   also covers patterns written as strings. */
const sources = import.meta.glob("../**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("older Safari", () => {
  it("finds no regex lookbehind in the app's sources", () => {
    const files = Object.entries(sources).filter(([path]) => !/\.test\.tsx?$/.test(path));
    expect(files.length).toBeGreaterThan(50);
    expect(files.filter(([, text]) => /\(\?<[=!]/.test(text)).map(([path]) => path)).toEqual([]);
  });
});
