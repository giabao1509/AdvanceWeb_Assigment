import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createApp } from '../backend/server.js';

function startBackendOnly() {
  const { app, db, clock } = createApp({
    dbPath: ':memory:',
    demoMode: true
  });
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        db,
        clock,
        close: () =>
          new Promise((res) => {
            server.close(() => {
              db.close();
              res();
            });
          })
      });
    });
  });
}

async function withMcpClient(apiBaseUrl, fn) {
  const serverPath = fileURLToPath(new URL('../mcp-server/index.js', import.meta.url));
  const env = { API_BASE_URL: apiBaseUrl };
  for (const key of ['PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'COMSPEC', 'ComSpec', 'TEMP', 'TMP']) {
    if (typeof process.env[key] === 'string') env[key] = process.env[key];
  }
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    env,
    stderr: 'pipe'
  });
  const client = new Client({ name: 'mcp-test-client', version: '1.0.0' });
  try {
    await client.connect(transport);
    return await fn(client);
  } finally {
    await client.close().catch(() => {});
    await transport.close().catch(() => {});
  }
}

test('Phase 2 MCP: exposes tra_gio_trong & dat_san_nhap; tra_gio_trong matches /api/lich with no DB writes', async () => {
  const srv = await startBackendOnly();
  try {
    const beforeBookings = srv.db.prepare('SELECT * FROM bookings ORDER BY id').all();
    const apiBody = await (
      await fetch(`${srv.baseUrl}/api/lich?ngay=2026-12-13&tu_gio=18:00`)
    ).json();

    await withMcpClient(srv.baseUrl, async (client) => {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name).sort();
      assert.deepEqual(names, ['dat_san_nhap', 'tra_gio_trong']);

      const readTool = tools.find((t) => t.name === 'tra_gio_trong');
      const draftTool = tools.find((t) => t.name === 'dat_san_nhap');
      assert.equal(readTool.annotations?.readOnlyHint, true);
      assert.equal(draftTool.annotations?.readOnlyHint, false);

      const res = await client.callTool({
        name: 'tra_gio_trong',
        arguments: { ngay: '2026-12-13', tu_gio: '18:00' }
      });
      assert.ok(!res.isError);
      const parsed = JSON.parse(res.content[0].text);
      assert.equal(parsed.checked_at, apiBody.checked_at);
      assert.equal(parsed.ghi_chu, 'Không giữ chỗ');
      assert.deepEqual(parsed.khung_gio_trong, apiBody.khung_gio_trong);
    });

    const afterBookings = srv.db.prepare('SELECT * FROM bookings ORDER BY id').all();
    assert.deepEqual(afterBookings, beforeBookings);
  } finally {
    await srv.close();
  }
});

test('Phase 2 MCP: dat_san_nhap authenticates via .env credentials, creates draft only, and does not reserve slot', async () => {
  const srv = await startBackendOnly();
  try {
    await withMcpClient(srv.baseUrl, async (client) => {
      const res = await client.callTool({
        name: 'dat_san_nhap',
        arguments: { san: 1, ngay: '2026-12-13', gio: '18:00' }
      });
      assert.ok(!res.isError, `Expected success, got: ${res.content?.[0]?.text}`);
      const parsed = JSON.parse(res.content[0].text);
      assert.equal(parsed.status, 'DRAFT_CREATED');
      assert.equal(parsed.confirmed, false);
      assert.equal(parsed.booking.user_id, 'minh');
      assert.equal(parsed.booking.status, 'draft');
      assert.equal(parsed.booking.san, 1);
      assert.equal(parsed.booking.ngay, '2026-12-13');
      assert.equal(parsed.booking.gio, '18:00');
    });

    // Public schedule must still show Sân 1 18:00 as available (draft does not reserve)
    const lich = await (
      await fetch(`${srv.baseUrl}/api/lich?ngay=2026-12-13&tu_gio=18:00`)
    ).json();
    assert.ok(lich.khung_gio_trong.some((s) => s.san === 1 && s.gio === '18:00'));

    // Minh logging into UI sees the new draft booking
    const loginRes = await fetch(`${srv.baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'minh', password: 'minh123' })
    });
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];
    const { bookings } = await (
      await fetch(`${srv.baseUrl}/api/don`, { headers: { Cookie: cookie } })
    ).json();
    assert.ok(bookings.some((b) => b.status === 'draft' && b.san === 1 && b.gio === '18:00'));
  } finally {
    await srv.close();
  }
});
