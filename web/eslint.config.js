import js from "@eslint/js";
import { plugin as shadcn } from "@shadcn/lint";
import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

const tokenRules = [
  "shadcn/no-raw-colors",
  "shadcn/no-arbitrary-values",
  "shadcn/no-inline-styles",
  "shadcn/no-unknown-classes",
  "shadcn/require-static-classes",
];

// The spacing scale (index.css, plan 11): a padding, margin or gap is 0, px,
// 1, 2, 3, 4 or 6, which is 4, 8, 12, 16 or 24 px. Tailwind makes every
// multiple of its 4 px, so the rest are refused here, in a class however
// it's written: an attribute, a cn() argument or a template.
const offScale = String.raw`(?:^|[\s:])-?(?:p[xytrblse]?|m[xytrblse]?|gap(?:-[xy])?|space-[xy])-(?!(?:0|1|2|3|4|6)(?![\w.]))[\d.]+(?![\w.])`;
const offScaleMessage =
  "Off the spacing scale: a padding, margin or gap is 1, 2, 3, 4 or 6 (4, 8, 12, 16 or 24 px), each with its job in index.css.";

export default defineConfig([
  globalIgnores([
    "dist",
    "src/gen",
    "test-results",
    "playwright-report",
    "packages",
  ]),
  js.configs.recommended,
  tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  {
    languageOptions: { globals: globals.browser },
  },
  {
    // Theme tokens only (web.md): no raw colours, arbitrary values or inline
    // styles, and no classes Tailwind can't generate or can't read.
    files: ["src/**/*.{ts,tsx}"],
    plugins: { shadcn },
    rules: {
      ...Object.fromEntries(tokenRules.map((rule) => [rule, "error"])),
      // nokey isn't a style: it tells React Flow to leave alone the keys
      // pressed inside an element.
      "shadcn/no-unknown-classes": ["error", { allow: ["nokey"] }],
    },
  },
  {
    // shadcn's generated components use arbitrary values of their own.
    files: ["src/components/ui/**"],
    rules: Object.fromEntries(tokenRules.map((rule) => [rule, "off"])),
  },
  {
    // A component's own geometry, under components/ui, is the shadcn CLI's.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/components/ui/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: `Literal[value=/${offScale}/]`, message: offScaleMessage },
        {
          selector: `TemplateElement[value.raw=/${offScale}/]`,
          message: offScaleMessage,
        },
      ],
    },
  },
]);
