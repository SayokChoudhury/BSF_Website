import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const currentDir = dirname(fileURLToPath(import.meta.url));
const backendDir = resolve(currentDir, "../../../../backend");
const backendEnvPath = resolve(backendDir, ".env");

if (existsSync(backendEnvPath)) {
  process.loadEnvFile(backendEnvPath);
}

if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
} else if (!process.env.CI && process.env.DATABASE_URL) {
  process.env.DATABASE_URL = process.env.DATABASE_URL.replace(
    /\/bsf_db(?=\?|$)/,
    "/bsf_test_db",
  );
}

process.env.NODE_ENV = process.env.E2E_BACKEND_NODE_ENV || "development";
process.env.E2E_TEST_MODE = "true";
process.env.PORT = "4000";

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL or TEST_DATABASE_URL is required for frontend E2E tests.",
  );
}

const testDatabaseUrl = new URL(process.env.DATABASE_URL);
const testDatabaseName = testDatabaseUrl.pathname
  .replace(/^\/+/, "")
  .toLowerCase();

const localDatabaseHosts = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
]);

if (
  !localDatabaseHosts.has(testDatabaseUrl.hostname.toLowerCase()) ||
  !testDatabaseName.includes("test")
) {
  throw new Error(
    `[Frontend E2E safety guard] Refusing to start against host="${testDatabaseUrl.hostname}" database="${testDatabaseName}". Use a local test database.`,
  );
}

// Rebuild the Admin UI from the checked-out source before starting the API.
// This ensures E2E tests use the current opacity slider configuration.
const buildOptions = {
  cwd: backendDir,
  env: process.env,
  stdio: "inherit",
};

const adminBuild =
  process.platform === "win32"
    ? spawnSync(
      process.env.ComSpec || "cmd.exe",
      ["/d", "/s", "/c", "npm run build:admin"],
      buildOptions,
    )
    : spawnSync("npm", ["run", "build:admin"], buildOptions);

if (adminBuild.error || adminBuild.status !== 0) {
  throw (
    adminBuild.error ??
    new Error("Unable to build the Admin UI for frontend E2E tests.")
  );
}

// Seed deterministic carousel fixtures before starting the backend.
const fixtureSeed = spawnSync(
  process.execPath,
  [
    "./node_modules/tsx/dist/cli.mjs",
    "./src/scripts/seed-frontend-carousel-e2e.ts",
  ],
  {
    cwd: backendDir,
    env: process.env,
    stdio: "inherit",
  },
);

if (fixtureSeed.error || fixtureSeed.status !== 0) {
  throw (
    fixtureSeed.error ??
    new Error("Unable to seed frontend carousel E2E fixtures.")
  );
}

// Start the backend after the Admin UI build and fixture seeding succeed.
const child = spawn(process.execPath, ["dist/main.js"], {
  cwd: backendDir,
  env: process.env,
  stdio: "inherit",
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    child.kill(signal);
  });
}

child.on("exit", (code) => {
  process.exit(code ?? 0);
});

child.on("error", (error) => {
  console.error("[Frontend E2E] Failed to start backend:", error);
  process.exit(1);
});