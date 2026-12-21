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
  { ignores: ["dist", "dist-ssr", "node_modules", "coverage", ".e2e"] },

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
      ...Object.fromEntries(Object.keys(hooks.rules).map((rule) => [rule, "error"])),

      "no-restricted-syntax": [
        "error",
        { selector: "JSXAttribute[name.name='style']", message: "No inline styles: put them in the component's CSS Module." },
        { selector: "MemberExpression[property.name='style']", message: "No inline styles: toggle a class or data attribute instead." },
      ],

      // Lists styled without bullets lose their list role in Safari/VoiceOver,
      // so role="list" is kept on purpose on <ul>/<ol>.
      "jsx-a11y/no-redundant-roles": ["error", { ul: ["list"], ol: ["list"] }],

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

  {
    files: ["sw/**/*.ts"],
    languageOptions: { globals: globals.serviceworker },
  },

  // Playwright fixtures call their callback `use`, which the hooks rules mistake for React's.
  {
    files: ["e2e/**/*.ts"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: { "react-hooks/rules-of-hooks": "off", "@eslint-react/rules-of-hooks": "off" },
  },

  // Build scripts run code in the page (page.evaluate), hence the browser globals.
  {
    files: ["**/*.{js,mjs}"],
    extends: [js.configs.recommended],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
);
