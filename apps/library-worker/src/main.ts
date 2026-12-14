import "dotenv/config";
import {
  libraryPool,
  migrateLibrary,
} from "../../../packages/library-database/src/db.js";
import { applyOne } from "../../../packages/library-database/src/inbox.js";
import { heartbeat, sleep } from "../../../packages/events/src/runtime.js";
await migrateLibrary();
for (;;) {
  try {
    await heartbeat(libraryPool, "library-worker");
    await applyOne();
  } catch {
    console.error(JSON.stringify({ event: "LIBRARY_APPLY_RETRY" }));
  }
  await sleep(200);
}
