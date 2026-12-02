import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";

// Deterministic, test-only environment. Real secrets are never used in tests.
Object.assign(process.env, {
  NODE_ENV: "test",
  APP_URL: "http://localhost:3000",
  DATABASE_URL: "",
  SESSION_SECRET: randomBytes(32).toString("base64"),
  ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  STORAGE_DRIVER: "local",
  LOCAL_STORAGE_DIR: path.join(os.tmpdir(), `apex-test-uploads-${process.pid}`),
});
