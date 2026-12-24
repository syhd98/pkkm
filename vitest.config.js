import path from "node:path";
import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";

const migrationsDir = path.resolve(import.meta.dirname, "migrations");

export default defineConfig(async () => {
  const migrations = await readD1Migrations(migrationsDir);

  return {
    test: {
      projects: [
        {
          plugins: [
            cloudflareTest({
              wrangler: { configPath: "./wrangler.jsonc" },
              miniflare: {
                bindings: {
                  TEST_MIGRATIONS: migrations,
                  SESSION_SECRET: "test-session-secret-0123456789abcdef0123456789abcdef",
                  TOKEN_ENCRYPTION_KEY: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
                  APP_ORIGIN: "https://pkkm-test.example",
                  GOOGLE_CLIENT_ID: "test-google-client-id.apps.googleusercontent.com",
                  GOOGLE_CLIENT_SECRET: "test-google-client-secret",
                },
              },
            }),
          ],
          test: {
            name: "workers",
            include: ["tests/**/*.test.js"],
            exclude: [
              "tests/pdf-export.test.js",
              "tests/scoring.test.js",
              "tests/evidence-ui-helpers.test.js",
              "tests/brand-hygiene.test.js",
            ],
            setupFiles: ["./tests/setup-d1.js"],
          },
        },
        {
          test: {
            name: "node",
            environment: "node",
            include: [
              "tests/pdf-export.test.js",
              "tests/scoring.test.js",
              "tests/evidence-ui-helpers.test.js",
              "tests/brand-hygiene.test.js",
            ],
          },
        },
      ],
    },
  };
});
