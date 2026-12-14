export type Mode = "SYNC" | "QUEUE";
export type Options = { language: "vi" | "en"; length: "short" | "detailed" };
export type Job = {
  id: string;
  created_at?: string | Date;
  message_id: string | null;
  video_id: string;
  version: number;
  execution_mode: Mode;
  provider_mode: "mock" | "real";
  status: "QUEUED" | "DONE" | "FAILED" | "DEAD_LETTERED";
  stage: string;
  options: Options;
  correlation_id: string;
  replay_generation: number;
  test_run_id: string | null;
  test_config: Record<string, unknown>;
  last_error: unknown;
  lease_owner: string | null;
  lease_until: string | null;
  llm_config: import("./providers.js").LlmConfig | Record<string, never>;
};
export type Segment = { start_ms: number; end_ms: number; text: string };
export type Transcript = {
  text: string;
  segments: Segment[];
  source: string;
  language: string;
};
