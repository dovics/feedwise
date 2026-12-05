import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Build artifacts, not source. Prisma's client ships its own JS/typings
    // (thousands of rule violations); worker-dist is `tsc` output of worker/.
    "src/generated/**",
    "worker-dist/**",
  ]),
]);

export default eslintConfig;
