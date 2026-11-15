import { expect, it } from "vitest";
import { parse } from "dotenv";
import { compactEnv } from "../../scripts/env-cleanup.js";
it("removes obsolete/default settings while retaining exact credentials and custom overrides", () => {
  const input = [
    'OPENAI_API_KEY="literal$with`symbols#inside"',
    'CREDENTIAL_ENCRYPTION_KEY="keep+/="',
    "OPENAI_BASE_URL=https://api.river.ai/v1",
    "LAB_TEST_TOKEN=keep",
    "BUILD_CA_FILE=C:/certs/ca.crt",
    "PORT=3000",
    "MAX_TRANSCRIPT_CHARS=12345",
    "MAX_AUDIO_TOTAL_MB=200",
    "AUDIO_FALLBACK_ENABLED=false",
    "RABBITMQ_USER=broker",
    "RABBITMQ_PASSWORD=broker",
    "RABBITMQ_URL=amqp://custom",
    "UNKNOWN_SETTING=keep",
  ].join("\n");
  const result = compactEnv(input);
  const before = parse(input),
    after = parse(result);
  for (const key of [
    "OPENAI_API_KEY",
    "CREDENTIAL_ENCRYPTION_KEY",
    "OPENAI_BASE_URL",
    "LAB_TEST_TOKEN",
    "BUILD_CA_FILE",
    "MAX_TRANSCRIPT_CHARS",
    "RABBITMQ_URL",
    "UNKNOWN_SETTING",
  ])
    expect(after[key]).toBe(before[key]);
  for (const key of [
    "PORT",
    "MAX_AUDIO_TOTAL_MB",
    "AUDIO_FALLBACK_ENABLED",
    "RABBITMQ_USER",
    "RABBITMQ_PASSWORD",
  ])
    expect(after).not.toHaveProperty(key);
  expect(result).toContain('OPENAI_API_KEY="literal$with`symbols#inside"');
  expect(compactEnv(result)).toBe(result);
});
