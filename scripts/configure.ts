import { readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { parse } from "dotenv";
import { compactEnv } from "./env-cleanup.js";
let content: string;
try {
  content = await readFile(".env", "utf8");
} catch {
  content = await readFile(".env.example", "utf8");
}
const original = parse(content);
content = compactEnv(content);
const env = parse(content);
function set(name: string, value: string) {
  if (content.match(new RegExp(`^${name}=.*$`, "m")))
    content = content.replace(
      new RegExp(`^${name}=.*$`, "m"),
      () => `${name}=${value}`,
    );
  else content += `\n${name}=${value}\n`;
}
if (!env.CREDENTIAL_ENCRYPTION_KEY)
  set("CREDENTIAL_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
if (!env.WEBHOOK_SECRET) set("WEBHOOK_SECRET", randomBytes(32).toString("hex"));
if (!env.LIBRARY_DATABASE_PASSWORD)
  set("LIBRARY_DATABASE_PASSWORD", randomBytes(24).toString("hex"));
const args = process.argv.slice(2),
  urlIndex = args.indexOf("--base-url"),
  styleIndex = args.indexOf("--api-style");
if (urlIndex >= 0) {
  const u = new URL(args[urlIndex + 1]);
  if (u.protocol !== "https:" || u.username || u.password || u.search)
    throw new Error("Expected HTTPS provider base URL");
  set("OPENAI_BASE_URL", u.href.replace(/\/$/, ""));
}
if (styleIndex >= 0) {
  const value = args[styleIndex + 1];
  if (!["responses", "chat_completions"].includes(value))
    throw new Error("Expected responses or chat_completions");
  set("LLM_API_STYLE", value);
}
const cleaned = parse(content);
for (const key of [
  "OPENAI_API_KEY",
  "CREDENTIAL_ENCRYPTION_KEY",
  "LAB_TEST_TOKEN",
  "WEBHOOK_SECRET",
  "LIBRARY_DATABASE_PASSWORD",
])
  if (original[key] && original[key] !== cleaned[key])
    throw new Error(
      `Environment cleanup unexpectedly changed ${key}; file not written.`,
    );
await writeFile(".env", content, { mode: 0o600 });
const removed = Object.keys(original).filter((key) => !(key in cleaned));
if (removed.length)
  console.log("Removed unused/default settings: " + removed.join(", "));
console.log(
  "Local environment ready; existing API key preserved; encryption key is not printed.",
);
