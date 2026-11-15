import { lookup } from "node:dns/promises";
import ipaddr from "ipaddr.js";
import { LabError } from "./errors.js";
export type LlmConfig = {
  api_style: "responses" | "chat_completions";
  base_url: string;
  model: string;
  credential_source: "server" | "user";
};
export type UserLlm = {
  api_style: unknown;
  base_url: unknown;
  model: unknown;
  api_key: unknown;
};
export const providerPresets = [
  {
    id: "openai",
    name: "OpenAI",
    base_url: "https://api.openai.com/v1",
    api_style: "responses",
    model: "gpt-6-luna",
  },
  {
    id: "river",
    name: "River",
    base_url: "https://api.river.ai/v1",
    api_style: "responses",
    model: "deepseek-ai/DeepSeek-V4.1-Flash",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    base_url: "https://api.deepseek.com",
    api_style: "chat_completions",
    model: "deepseek-flash",
  },
  {
    id: "siliconflow",
    name: "SiliconFlow",
    base_url: "https://api.siliconflow.cn/v1",
    api_style: "chat_completions",
    model: "deepseek-ai/DeepSeek-V4-Flash",
  },
  {
    id: "siliconflow-global",
    name: "SiliconFlow Global",
    base_url: "https://api.siliconflow.com/v1",
    api_style: "chat_completions",
    model: "deepseek-ai/DeepSeek-V4-Flash",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    base_url: "https://openrouter.ai/api/v1",
    api_style: "chat_completions",
    model: "",
  },
];
export function allowedHosts() {
  return [
    ...new Set([
      ...providerPresets.map((p) => new URL(p.base_url).hostname),
      ...(process.env.LLM_ALLOWED_HOSTS || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ]),
  ];
}
export function validateLlm(
  input: { api_style: unknown; base_url: unknown; model: unknown },
  source: "server" | "user",
): LlmConfig {
  try {
    if (
      !["responses", "chat_completions"].includes(String(input.api_style)) ||
      typeof input.model !== "string" ||
      !input.model.trim() ||
      input.model.length > 200 ||
      /[\r\n\x00-\x1f]/.test(input.model) ||
      typeof input.base_url !== "string"
    )
      throw 0;
    const url = new URL(input.base_url);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash ||
      !allowedHosts().includes(url.hostname) ||
      !/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]*\/?$/.test(url.pathname)
    )
      throw 0;
    return {
      api_style: input.api_style as LlmConfig["api_style"],
      base_url: url.href.replace(/\/$/, ""),
      model: input.model.trim(),
      credential_source: source,
    };
  } catch {
    throw new LabError(
      "INVALID_LLM_CONFIG",
      "Chọn đúng API protocol, model và HTTPS base URL thuộc provider được cho phép.",
      false,
      400,
    );
  }
}
export async function assertPublicEndpoint(baseUrl: string) {
  let records;
  try {
    records = await lookup(new URL(baseUrl).hostname, { all: true });
  } catch (e) {
    const temporary = (e as { code?: string }).code === "EAI_AGAIN";
    throw new LabError(
      temporary ? "PROVIDER_DNS_TEMPORARY" : "PROVIDER_DNS_FAILED",
      "Không phân giải được hostname của provider trước khi gọi AI. Kiểm tra DNS/mạng và base URL.",
      temporary,
      503,
    );
  }
  if (
    !records.length ||
    records.some((r) => ipaddr.process(r.address).range() !== "unicast")
  )
    throw new LabError(
      "PRIVATE_PROVIDER_ENDPOINT",
      "Endpoint LLM phải phân giải tới địa chỉ Internet công khai.",
      false,
      400,
    );
}
export function serverLlm(): LlmConfig {
  return validateLlm(
    {
      api_style: process.env.LLM_API_STYLE || "responses",
      base_url: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
      model: process.env.OPENAI_SUMMARY_MODEL || "gpt-6-luna",
    },
    "server",
  );
}
export function userLlm(input: unknown) {
  if (input == null) return null;
  const b = input as UserLlm;
  const config = validateLlm(b, "user");
  if (
    typeof b.api_key !== "string" ||
    b.api_key.length < 8 ||
    b.api_key.length > 512 ||
    /[\s\x00-\x1f]/.test(b.api_key)
  )
    throw new LabError(
      "INVALID_API_KEY",
      "Nhập API key riêng hợp lệ của provider đã chọn.",
      false,
      400,
    );
  return { config, apiKey: b.api_key };
}
