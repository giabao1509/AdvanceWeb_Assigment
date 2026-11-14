import OpenAI from "openai";
import { pool } from "../../../../packages/database/src/db.js";
import { openCredential } from "../../../../packages/shared/src/crypto.js";
import {
  serverLlm,
  assertPublicEndpoint,
  type LlmConfig,
} from "../../../../packages/shared/src/providers.js";
import { LabError } from "../../../../packages/shared/src/errors.js";
import type { Job } from "../../../../packages/shared/src/types.js";
export async function clientForJob(job: Job) {
  const settings = (
    "api_style" in job.llm_config ? job.llm_config : serverLlm()
  ) as LlmConfig;
  let apiKey = process.env.OPENAI_API_KEY;
  if (settings.credential_source === "user") {
    const credential = (
      await pool.query(
        "SELECT ciphertext,iv,tag FROM job_credentials WHERE job_id=$1 AND expires_at>now()",
        [job.id],
      )
    ).rows[0];
    if (!credential)
      throw new LabError(
        "CREDENTIAL_EXPIRED",
        "API key riêng của job đã hết hạn hoặc được xóa. Tạo yêu cầu mới với key của bạn.",
      );
    apiKey = openCredential(credential, job.id);
  }
  if (!apiKey)
    throw new LabError(
      "OPENAI_KEY_MISSING",
      "Server chưa cấu hình API key mặc định. Bạn có thể dùng API key riêng.",
      false,
      503,
    );
  await assertPublicEndpoint(settings.base_url);
  const client = new OpenAI({
    apiKey,
    baseURL: settings.base_url,
    maxRetries: 0,
    timeout: 90000,
    fetch: (url, init) => fetch(url, { ...init, redirect: "error" }),
  });
  return { client, settings };
}
export async function generateText(
  client: OpenAI,
  settings: LlmConfig,
  instructions: string,
  input: string,
  maxTokens: number,
) {
  if (settings.api_style === "responses") {
    const r = await client.responses.create({
      model: settings.model,
      instructions,
      input,
      max_output_tokens: maxTokens,
      store: false,
    });
    if (!r.output_text?.trim() || r.status === "incomplete")
      throw new LabError(
        "LLM_OUTPUT_INCOMPLETE",
        "LLM không trả bản tóm tắt hoàn chỉnh. Kiểm tra model và giới hạn output.",
      );
    return {
      content: r.output_text,
      input_tokens: r.usage?.input_tokens,
      output_tokens: r.usage?.output_tokens,
      request_id: r.id,
    };
  }
  const r = await client.chat.completions.create({
    model: settings.model,
    messages: [
      { role: "system", content: instructions },
      { role: "user", content: input },
    ],
    max_tokens: maxTokens,
    stream: false,
  });
  const choice = r.choices[0];
  if (!choice?.message.content?.trim() || choice.finish_reason === "length")
    throw new LabError(
      "LLM_OUTPUT_INCOMPLETE",
      "LLM không trả bản tóm tắt hoàn chỉnh. Kiểm tra model và giới hạn output.",
    );
  return {
    content: choice.message.content,
    input_tokens: r.usage?.prompt_tokens,
    output_tokens: r.usage?.completion_tokens,
    request_id: r.id,
  };
}
