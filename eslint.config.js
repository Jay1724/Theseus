import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules",
      "**/dist",
      "data",
      "tests/fixtures/**/repo",
      "apps/pitch-prototype",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // UI glue reads API JSON; typed DTOs are a follow-up (see docs/architecture/status.md).
    files: ["apps/web/**", "scripts/**"],
    rules: { "@typescript-eslint/no-explicit-any": "off" },
  },
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "no-console": ["warn", { allow: ["warn", "error", "info"] }],
    },
  },
);
