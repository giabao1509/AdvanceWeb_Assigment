import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_ENV_PATH = path.resolve(__dirname, '../.env');

function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(ROOT_ENV_PATH);

const API_BASE_URL = (process.env.API_BASE_URL || 'http://127.0.0.1:3001').replace(/\/+$/, '');
const VALID_COURTS = [1, 2, 3];
const VALID_SLOTS = ['18:00', '19:00', '20:00'];

function isValidCalendarDate(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function isValidTime(timeStr) {
  const match = /^(\d{2}):(\d{2})$/.exec(timeStr);
  if (!match) return false;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

const server = new McpServer({
  name: 'booking-mcp-server',
  version: '1.1.0'
});

// Tool 1: Tra cứu giờ còn trống (chỉ đọc, không giữ chỗ)
server.tool(
  'tra_gio_trong',
  'Tra cứu danh sách khung giờ sân còn trống theo ngày và giờ bắt đầu tối thiểu. Chỉ đọc dữ liệu công khai, không giữ chỗ.',
  {
    ngay: z
      .string()
      .refine(isValidCalendarDate, 'Ngày phải đúng định dạng YYYY-MM-DD và là ngày hợp lệ'),
    tu_gio: z
      .string()
      .default('18:00')
      .refine(isValidTime, 'tu_gio phải đúng định dạng HH:MM hợp lệ')
  },
  {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false
  },
  async ({ ngay, tu_gio }) => {
    const url = new URL('/api/lich', API_BASE_URL);
    url.searchParams.set('ngay', ngay);
    if (tu_gio) {
      url.searchParams.set('tu_gio', tu_gio);
    }

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' }
      });

      const body = await response.json().catch(() => null);
      if (!response.ok) {
        const message = body?.message || `Backend trả mã lỗi HTTP ${response.status}`;
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({ error: body?.error || 'API_ERROR', message })
            }
          ]
        };
      }

      const payload = {
        checked_at: body.checked_at,
        ngay: body.ngay,
        tu_gio: body.tu_gio,
        khung_gio_trong: body.khung_gio_trong,
        ghi_chu: body.ghi_chu || 'Không giữ chỗ'
      };

      return {
        content: [{ type: 'text', text: JSON.stringify(payload) }]
      };
    } catch (err) {
      console.error('[mcp-server] tra_gio_trong error:', err?.message || err);
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: 'BACKEND_UNREACHABLE',
              message: `Không gọi được Backend API (${API_BASE_URL}): ${err?.message || err}`
            })
          }
        ]
      };
    }
  }
);

// Tool 2: Đặt sân ở trạng thái bản nháp (không xác nhận, không giữ chỗ)
server.tool(
  'dat_san_nhap',
  'Tạo một đơn đặt sân mới ở trạng thái bản nháp (draft) cho người dùng. Không xác nhận chính thức và không giữ chỗ; người dùng phải tự bấm Xác nhận trên website. Nếu không truyền username/password sẽ tự động dùng tài khoản demo trong file .env.',
  {
    san: z
      .number()
      .int()
      .refine((v) => VALID_COURTS.includes(v), 'Mã sân phải là 1, 2 hoặc 3'),
    ngay: z
      .string()
      .refine(isValidCalendarDate, 'Ngày phải đúng định dạng YYYY-MM-DD và là ngày hợp lệ'),
    gio: z
      .string()
      .refine((v) => VALID_SLOTS.includes(v), `Giờ bắt đầu phải thuộc: ${VALID_SLOTS.join(', ')}`),
    username: z.string().optional(),
    password: z.string().optional()
  },
  {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false
  },
  async ({ san, ngay, gio, username, password }) => {
    const loginUser = (username || process.env.DEMO_USER || '').trim();
    const loginPass = password || process.env.DEMO_PASSWORD || '';

    if (!loginUser || !loginPass) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: 'MISSING_CREDENTIALS',
              message:
                'Thiếu thông tin đăng nhập. Vui lòng cấu hình DEMO_USER và DEMO_PASSWORD trong file .env hoặc truyền tham số.'
            })
          }
        ]
      };
    }

    try {
      // 1. Đăng nhập lấy session cookie thật từ Backend
      const loginRes = await fetch(new URL('/api/login', API_BASE_URL), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: loginUser, password: loginPass })
      });
      const loginBody = await loginRes.json().catch(() => null);
      if (!loginRes.ok) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: loginBody?.error || 'LOGIN_FAILED',
                message: loginBody?.message || 'Đăng nhập tài khoản demo thất bại'
              })
            }
          ]
        };
      }

      const setCookie = loginRes.headers.get('set-cookie');
      if (!setCookie) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: 'NO_SESSION_COOKIE',
                message: 'Không nhận được session cookie từ Backend sau khi đăng nhập'
              })
            }
          ]
        };
      }
      const cookieHeader = setCookie.split(';')[0];

      // 2. Tạo đơn đặt sân ở trạng thái bản nháp (KHÔNG xác nhận)
      const draftRes = await fetch(new URL('/api/don/nhap', API_BASE_URL), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieHeader
        },
        body: JSON.stringify({ san, ngay, gio })
      });
      const draftBody = await draftRes.json().catch(() => null);
      if (!draftRes.ok) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: draftBody?.error || 'DRAFT_FAILED',
                message: draftBody?.message || `Không thể tạo đơn nháp (HTTP ${draftRes.status})`
              })
            }
          ]
        };
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              status: 'DRAFT_CREATED',
              confirmed: false,
              booking: draftBody.booking,
              created_at: draftBody.created_at,
              ghi_chu:
                'Đơn đặt sân đã được ghi nháp trên hệ thống nhưng chưa xác nhận và chưa giữ chỗ. Người dùng cần mở website và bấm Xác nhận để đặt sân chính thức.'
            })
          }
        ]
      };
    } catch (err) {
      console.error('[mcp-server] dat_san_nhap error:', err?.message || err);
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: 'BACKEND_UNREACHABLE',
              message: `Không gọi được Backend API (${API_BASE_URL}): ${err?.message || err}`
            })
          }
        ]
      };
    }
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`[mcp-server] ready over STDIO (API_BASE_URL=${API_BASE_URL})`);
