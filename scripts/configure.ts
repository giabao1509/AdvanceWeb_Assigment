import { readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { parse } from "dotenv";
let content: string;
try {
  content = await readFile(".env", "utf8");
} catch {
  content = await readFile(".env.example", "utf8");
}
content = content.replace(/^MOCK_LLM_URL=.*(?:\r?\n|$)/gm, "");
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
await writeFile(".env", content, { mode: 0o600 });
console.log(
  "Local environment ready; existing API key preserved; encryption key is not printed.",
);
