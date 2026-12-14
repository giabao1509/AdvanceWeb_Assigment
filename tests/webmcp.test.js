import test from 'node:test';
import assert from 'node:assert/strict';
import {
  registerBookingWebMcpTools,
  getWebMcpCapabilities
} from '../frontend/src/webmcp.js';

function createMockModelContext() {
  const registry = new Map();
  return {
    registerTool(toolDef, options = {}) {
      registry.set(toolDef.name, toolDef);
      if (options.signal) {
        options.signal.addEventListener('abort', () => {
          if (registry.get(toolDef.name) === toolDef) {
            registry.delete(toolDef.name);
          }
        });
      }
    },
    async getTools() {
      return Array.from(registry.values()).map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        annotations: t.annotations
      }));
    },
    async executeTool(toolRef, input) {
      const name = typeof toolRef === 'string' ? toolRef : toolRef.name;
      const tool = registry.get(name);
      if (!tool) throw new Error(`Tool ${name} not registered`);
      return await tool.execute(input);
    }
  };
}

test('Phase 3 WebMCP: registers tra_gio_trong and dat_san_nhap, executes both, and cleans up via AbortController', async () => {
  const mockMc = createMockModelContext();
  const mockDoc = { modelContext: mockMc };
  assert.equal(getWebMcpCapabilities(mockDoc, {}).mode, 'native');

  let currentUser = { id: 'minh', name: 'Minh' };
  const createdDrafts = [];

  const reg = registerBookingWebMcpTools({
    getContext: () => ({ user: currentUser }),
    fetchSchedule: async (ngay, tu_gio) => ({
      checked_at: '2026-12-03T10:02:00+07:00',
      ngay,
      tu_gio,
      khung_gio_trong: [{ san: 1, ten_san: 'Sân 1', gio: '18:00', gio_ket_thuc: '19:00' }],
      ghi_chu: 'Không giữ chỗ'
    }),
    createDraftBooking: async ({ san, ngay, gio }) => ({
      booking: {
        id: 'DS-3123',
        user_id: 'minh',
        san,
        ten_san: `Sân ${san}`,
        ngay,
        gio,
        gio_ket_thuc: '19:00',
        status: 'draft',
        version: 1
      },
      created_at: '2026-12-03T10:02:00+07:00'
    }),
    onDraftCreated: async (b) => {
      createdDrafts.push(b);
    },
    doc: mockDoc,
    nav: {}
  });

  assert.equal(reg.registered, true);
  const tools = await mockMc.getTools();
  assert.deepEqual(
    tools.map((t) => t.name).sort(),
    ['dat_san_nhap', 'tra_gio_trong']
  );

  // Tool 1: tra_gio_trong
  const sched = await mockMc.executeTool('tra_gio_trong', { ngay: '2026-12-13', tu_gio: '18:00' });
  assert.equal(sched.ghi_chu, 'Không giữ chỗ');
  assert.equal(sched.khung_gio_trong.length, 1);

  // Tool 2: dat_san_nhap
  const draftOut = await mockMc.executeTool('dat_san_nhap', {
    san: 1,
    ngay: '2026-12-13',
    gio: '18:00'
  });
  assert.equal(draftOut.status, 'DRAFT_CREATED');
  assert.equal(draftOut.confirmed, false);
  assert.equal(draftOut.booking.status, 'draft');
  assert.equal(createdDrafts.length, 1);

  // Rejects dat_san_nhap when logged out
  currentUser = null;
  await assert.rejects(
    () => mockMc.executeTool('dat_san_nhap', { san: 1, ngay: '2026-12-13', gio: '18:00' }),
    (err) => err.code === 'UNAUTHORIZED'
  );

  // Unregister via AbortController removes both tools
  reg.unregister();
  assert.equal((await mockMc.getTools()).length, 0);
});

test('Phase 3 WebMCP: detects navigator.modelContext as well as document.modelContext', () => {
  const mockNav = { modelContext: createMockModelContext() };
  const caps = getWebMcpCapabilities({}, mockNav);
  assert.equal(caps.mode, 'native');
  assert.equal(caps.surface, 'navigator.modelContext');
});
