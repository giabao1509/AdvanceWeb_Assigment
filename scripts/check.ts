import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { ready } from './runtime.js';

// Own data and ports: automated checks never spend the interactive demo's balance.
const kind = process.argv[2] || 'api';
process.env.LAB_DATA_ROOT = resolve('.local', 'checks', `${kind}-${Date.now()}`);
process.env.LAB_PORT_OFFSET = kind === 'ui' ? '4000' : '3000';
const { setup } = await import('./setup.js');
const { config } = await import('../shared/config.js');
await setup();
const supervisor = spawn(process.execPath, ['--import', 'tsx', 'scripts/run.ts', 'both'], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true, env: process.env });
try {
  await ready([config('baseline'), config('secure')]);
  if (kind === 'ui') {
    const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/ui.ts'], { stdio: 'inherit', windowsHide: true, env: process.env });
    process.exitCode = await new Promise<number>(resolve => child.on('exit', code => resolve(code ?? 1)));
  } else {
    await import('./pricing-check.js');
    const { smoke } = await import('./smoke.js');
    for (const mode of ['baseline', 'secure'] as const) { const result = await smoke(config(mode)); console.log(`${mode}: PASS (${result.checks.length} API groups)`); }
    const { bookingIdentityCheck }=await import('./booking-identity-check.js');
    for(const mode of ['baseline','secure'] as const)await bookingIdentityCheck(mode);
    const availability = spawn(process.execPath, ['--import', 'tsx', 'scripts/availability-check.ts'], { stdio: 'inherit', windowsHide: true, env: process.env });
    const code = await new Promise<number>(resolve => availability.on('exit', code => resolve(code ?? 1)));
    if (code !== 0) throw new Error('AS availability regression failed');
  }
} finally { if (supervisor.connected) supervisor.send('shutdown'); else supervisor.kill('SIGTERM'); }
