/* Lint for the app's TypeScript sources (npm run lint). The packages are the ones the app already had. */
module.exports = {
  root: true,
  env: { browser: true, es2022: true },
  parser: "@typescript-eslint/parser",
  parserOptions: { ecmaVersion: 2022, sourceType: "module", ecmaFeatures: { jsx: true } },
  plugins: ["@typescript-eslint"],
  extends: ["eslint:recommended", "plugin:@typescript-eslint/recommended"],
  rules: {
    // The Hub's responses are untyped JSON: `any` is the honest type at those edges.
    "@typescript-eslint/no-explicit-any": "off",
    "@typescript-eslint/no-non-null-assertion": "off",
    // Safari before 16.4 throws on a lookbehind: at the top of a module it leaves the whole app blank.
    "no-restricted-syntax": [
      "error",
      { selector: "Literal[regex.pattern=/\\(\\?<[=!]/]", message: "No regex lookbehind: Safari before 16.4 does not support it." },
    ],
  },
  overrides: [
    {
      files: ["*.test.ts", "*.test.tsx", "src/test/**"],
      globals: { vi: "readonly", describe: "readonly", it: "readonly", expect: "readonly", afterEach: "readonly", beforeEach: "readonly", beforeAll: "readonly", afterAll: "readonly" },
    },
  ],
};
