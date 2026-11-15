import { parse } from "dotenv";

const obsolete = new Set([
  "MOCK_LLM_URL",
  "AUDIO_FALLBACK_ENABLED",
  "MAX_AUDIO_TOTAL_MB",
  "RABBITMQ_USER",
  "RABBITMQ_PASSWORD",
]);
const defaults: Record<string, string> = {
  PORT: "3000",
  DATABASE_URL: "postgres://broker:broker@127.0.0.1:54328/brokerlab",
  RABBITMQ_URL: "amqp://broker:broker@127.0.0.1:56728",
  RABBITMQ_MANAGEMENT_URL: "http://127.0.0.1:15678",
  LAB_VIDEO_URL: "https://www.youtube.com/watch?v=JnfBXjWm7hc",
  LLM_ALLOWED_HOSTS: "",
  MAX_YOUTUBE_DURATION_SEC: "7200",
  MAX_TRANSCRIPT_CHARS: "300000",
  MAX_LLM_CALLS_PER_JOB: "12",
  YTDLP_TIMEOUT_SEC: "120",
  DEFAULT_EXECUTION_MODE: "QUEUE",
  TEST_RUNS_DIR: "./test-results",
};
export function compactEnv(content: string) {
  content = content.replace(
    /^DEFAULT_EXECUTION_MODE=["']?V([0-3])["']?\s*$/gm,
    (_line, value) =>
      `DEFAULT_EXECUTION_MODE=${value === "0" ? "SYNC" : "QUEUE"}`,
  );
  return (
    content
      .split(/\r?\n/)
      .filter((line) => {
        const name = line.match(
          /^\s*(?:export\s+)?([A-Za-z_][A-Za-z_0-9]*)\s*=/,
        )?.[1];
        if (!name) return true;
        if (obsolete.has(name)) return false;
        return !(name in defaults && parse(line)[name] === defaults[name]);
      })
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trimEnd() + "\n"
  );
}
