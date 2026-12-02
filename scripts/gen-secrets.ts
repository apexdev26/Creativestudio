/**
 * Generates SESSION_SECRET and ENCRYPTION_KEY.
 * If .env.local doesn't exist it is created from .env.example with fresh secrets filled in;
 * otherwise the values are printed so you can paste them where needed (never overwrites).
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";

const secrets = {
  SESSION_SECRET: randomBytes(32).toString("base64"),
  ENCRYPTION_KEY: randomBytes(32).toString("base64"),
};

if (!fs.existsSync(".env.local")) {
  let tpl = fs.readFileSync(".env.example", "utf8");
  for (const [k, v] of Object.entries(secrets)) tpl = tpl.replace(new RegExp(`^${k}=.*$`, "m"), `${k}=${v}`);
  fs.writeFileSync(".env.local", tpl, { mode: 0o600 });
  console.log("✔ Created .env.local with freshly generated secrets.");
} else {
  console.log(".env.local already exists — not modified. Generated values:");
  for (const [k, v] of Object.entries(secrets)) console.log(`${k}=${v}`);
}
