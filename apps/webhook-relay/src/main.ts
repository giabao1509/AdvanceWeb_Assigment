import "dotenv/config";
import { runRelay } from "../../../packages/database/src/outbox.js";
await runRelay();
