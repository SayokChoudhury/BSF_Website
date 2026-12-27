import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawn } from "node:child_process";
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
