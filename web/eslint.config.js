// Strict lint setup. Run with `npm run lint`; warnings fail the run too.
import js from "@eslint/js";
import eslintReact from "@eslint-react/eslint-plugin";
import { defineConfig } from "eslint/config";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

const hooks = reactHooks.configs.flat["recommended-latest"];

export default defineConfig(
  { ignores: ["dist", "node_modules"] },

  // App code: TypeScript with full type information.
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.strictTypeChecked,
      tseslint.configs.stylisticTypeChecked,
      eslintReact.configs["strict-type-checked"],
      hooks,
      reactRefresh.configs.vite,
      jsxA11y.flatConfigs.strict,
    ],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // Rules of React and the React Compiler's checks: every one is an error.
      ...Object.fromEntries(Object.keys(hooks.rules).map((rule) => [rule, "error"])),

      // Project rule: no inline styles. Styles live in CSS Modules.
      "no-restricted-syntax": [
        "error",
        { selector: "JSXAttribute[name.name='style']", message: "No inline styles: put them in the component's CSS Module." },
        { selector: "MemberExpression[property.name='style']", message: "No inline styles: toggle a class or data attribute instead." },
      ],

      // Lists styled without bullets lose their list role in Safari/VoiceOver,
      // so role="list" is kept on purpose on <ul>/<ol>.
      "jsx-a11y/no-redundant-roles": ["error", { ul: ["list"], ol: ["list"] }],

      // Extra strictness on top of the presets.
      eqeqeq: ["error", "always"],
      curly: ["error", "multi-line"],
      "no-console": "error",
      "prefer-const": "error",
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/no-floating-promises": ["error", { ignoreVoid: true }],
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
    },
  },

  // The service worker runs outside the page, with its own globals.
  {
    files: ["sw/**/*.ts"],
    languageOptions: { globals: globals.serviceworker },
  },

  // Node scripts and this config file. The audit script also runs code in the
  // page (inside page.evaluate), hence the browser globals.
  {
    files: ["**/*.{js,mjs}"],
    extends: [js.configs.recommended],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
);
