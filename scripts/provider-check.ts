import "dotenv/config";
import OpenAI from "openai";
const model = process.env.OPENAI_SUMMARY_MODEL || "gpt-6-luna";
if (!process.env.OPENAI_API_KEY)
  throw new Error("OPENAI_API_KEY is not configured");
const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  baseURL: process.env.OPENAI_BASE_URL,
  maxRetries: 0,
  timeout: 15000,
});
try {
  const models = await client.models.list();
  const found = models.data.some((m) => m.id === model);
  console.log(
    JSON.stringify({
      model,
      accessible: found,
      listed_models: models.data.length,
      operation: "GET models metadata; no generation",
    }),
  );
  if (!found) process.exitCode = 1;
} catch (error) {
  const e = error as { status?: number; code?: string };
  console.log(
    JSON.stringify({
      model,
      accessible: false,
      http_status: e.status,
      provider_code: e.code,
      operation: "GET model metadata; no generation",
    }),
  );
  process.exitCode = 1;
}
