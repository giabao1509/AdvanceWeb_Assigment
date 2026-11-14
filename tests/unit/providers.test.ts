import { it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import OpenAI from "openai";
import {
  sealCredential,
  openCredential,
} from "../../packages/shared/src/crypto.js";
import { validateLlm, userLlm } from "../../packages/shared/src/providers.js";
import { generateText } from "../../apps/worker/src/summarizers/llm-client.js";
it("encrypts credentials with job-bound authenticated encryption", () => {
  const key = randomBytes(32).toString("base64"),
    secret = "fake-user-key-for-offline-test";
  const encrypted = sealCredential(secret, "job-a", key);
  expect(encrypted.ciphertext).not.toContain(secret);
  expect(openCredential(encrypted, "job-a", key)).toBe(secret);
  expect(() => openCredential(encrypted, "job-b", key)).toThrow();
  expect(() =>
    openCredential(
      { ...encrypted, tag: randomBytes(16).toString("base64") },
      "job-a",
      key,
    ),
  ).toThrow();
});
it.each([
  "http://api.river.ai/v1",
  "https://127.0.0.1/v1",
  "https://api.river.ai.evil.com/v1",
  "https://user:pass@api.river.ai/v1",
  "https://api.river.ai/v1?key=x",
])("rejects unsafe provider URL %s", (base_url) =>
  expect(() =>
    validateLlm({ base_url, api_style: "responses", model: "test" }, "user"),
  ).toThrow(),
);
it("requires a separate key for user-selected endpoint", () => {
  expect(() =>
    userLlm({
      base_url: "https://api.river.ai/v1",
      api_style: "responses",
      model: "test",
    }),
  ).toThrow();
});
it("uses independent wire adapters without real provider calls", async () => {
  const requests: { url: string; body: any }[] = [];
  const client = new OpenAI({
    apiKey: "fake-offline-key",
    baseURL: "https://api.river.ai/v1",
    maxRetries: 0,
    fetch: async (url, init) => {
      const body = JSON.parse(String(init?.body));
      requests.push({ url: String(url), body });
      const response = String(url).endsWith("/responses")
        ? {
            id: "resp-test",
            object: "response",
            status: "completed",
            output: [
              {
                id: "msg-test",
                type: "message",
                status: "completed",
                role: "assistant",
                content: [
                  {
                    type: "output_text",
                    text: "Summary from Responses",
                    annotations: [],
                  },
                ],
              },
            ],
            usage: { input_tokens: 12, output_tokens: 8 },
          }
        : {
            id: "chat-test",
            object: "chat.completion",
            choices: [
              {
                index: 0,
                finish_reason: "stop",
                message: { role: "assistant", content: "Summary from Chat" },
              },
            ],
            usage: { prompt_tokens: 12, completion_tokens: 8 },
          };
      return new Response(JSON.stringify(response), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  const config = {
    base_url: "https://api.river.ai/v1",
    api_style: "responses" as const,
    model: "test-model",
    credential_source: "user" as const,
  };
  expect(
    (await generateText(client, config, "instructions", "transcript", 500))
      .content,
  ).toBe("Summary from Responses");
  expect(
    (
      await generateText(
        client,
        { ...config, api_style: "chat_completions" },
        "instructions",
        "transcript",
        500,
      )
    ).content,
  ).toBe("Summary from Chat");
  expect(requests[0].body.store).toBe(false);
  expect(requests[0].body.input).toBe("transcript");
  expect(requests[1].body.messages[1].content).toBe("transcript");
});
