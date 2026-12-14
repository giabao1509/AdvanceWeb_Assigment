export const VALID_COURTS = [1, 2, 3];
export const VALID_SLOTS = ['18:00', '19:00', '20:00'];

export function isValidCalendarDate(dateStr) {
  if (typeof dateStr !== 'string') return false;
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

export function isValidTimeFormat(timeStr) {
  if (typeof timeStr !== 'string') return false;
  const match = /^(\d{2}):(\d{2})$/.exec(timeStr);
  if (!match) return false;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

function parseRawInput(rawInput) {
  if (typeof rawInput === 'string') {
    try {
      return JSON.parse(rawInput);
    } catch {
      return null;
    }
  }
  return rawInput;
}

export function validateBookingSlotInput(rawInput) {
  const input = parseRawInput(rawInput);
  if (!input || typeof input !== 'object') {
    return { ok: false, code: 'INVALID_INPUT', message: 'Tham số đầu vào không hợp lệ' };
  }

  const san = Number(input.san);
  const ngay = String(input.ngay || '').trim();
  const gio = String(input.gio || '').trim();

  if (!VALID_COURTS.includes(san)) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: `Mã sân phải là một trong: ${VALID_COURTS.join(', ')}`
    };
  }
  if (!isValidCalendarDate(ngay)) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'Ngày không hợp lệ (định dạng YYYY-MM-DD)'
    };
  }
  if (!VALID_SLOTS.includes(gio)) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: `Giờ bắt đầu phải là một trong: ${VALID_SLOTS.join(', ')}`
    };
  }

  return { ok: true, value: { san, ngay, gio } };
}

export function validateScheduleQueryInput(rawInput) {
  const input = parseRawInput(rawInput);
  if (!input || typeof input !== 'object') {
    return { ok: false, code: 'INVALID_INPUT', message: 'Tham số tra cứu không hợp lệ' };
  }

  const ngay = String(input.ngay || '').trim();
  const tu_gio = input.tu_gio !== undefined && input.tu_gio !== '' ? String(input.tu_gio).trim() : '18:00';

  if (!isValidCalendarDate(ngay)) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'Ngày tra cứu không hợp lệ (định dạng YYYY-MM-DD)'
    };
  }
  if (!isValidTimeFormat(tu_gio)) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'Giờ lọc không hợp lệ (định dạng HH:MM)'
    };
  }

  return { ok: true, value: { ngay, tu_gio } };
}

export const TRA_GIO_TRONG_SCHEMA = {
  type: 'object',
  properties: {
    ngay: { type: 'string', description: 'Ngày cần kiểm tra định dạng YYYY-MM-DD' },
    tu_gio: {
      type: 'string',
      description: 'Giờ bắt đầu tối thiểu định dạng HH:MM (mặc định 18:00)'
    }
  },
  required: ['ngay']
};

export const DAT_SAN_NHAP_SCHEMA = {
  type: 'object',
  properties: {
    san: { type: 'integer', enum: VALID_COURTS, description: 'Mã sân muốn đặt (1, 2 hoặc 3)' },
    ngay: { type: 'string', description: 'Ngày đặt định dạng YYYY-MM-DD' },
    gio: { type: 'string', enum: VALID_SLOTS, description: 'Giờ bắt đầu (18:00, 19:00, 20:00)' }
  },
  required: ['san', 'ngay', 'gio']
};

/**
 * Tool 1 handler: Tra cứu giờ trống (chỉ đọc, không giữ chỗ).
 */
export function createTraGioTrongHandler({ fetchSchedule }) {
  return async function executeTraGioTrong(rawInput) {
    const validated = validateScheduleQueryInput(rawInput);
    if (!validated.ok) {
      const err = new Error(validated.message);
      err.code = validated.code;
      throw err;
    }

    const data = await fetchSchedule(validated.value.ngay, validated.value.tu_gio);
    return {
      checked_at: data.checked_at,
      ngay: data.ngay,
      tu_gio: data.tu_gio,
      khung_gio_trong: data.khung_gio_trong,
      ghi_chu: data.ghi_chu || 'Không giữ chỗ'
    };
  };
}

/**
 * Tool 2 handler: Đặt sân ở trạng thái bản nháp (không xác nhận, không giữ chỗ).
 */
export function createDatSanNhapHandler({ getContext, createDraftBooking, onDraftCreated }) {
  return async function executeDatSanNhap(rawInput) {
    const validated = validateBookingSlotInput(rawInput);
    if (!validated.ok) {
      const err = new Error(validated.message);
      err.code = validated.code;
      throw err;
    }

    const ctx = getContext();
    if (!ctx?.user) {
      const err = new Error('Bạn cần đăng nhập trên trang web trước khi đặt lịch nháp');
      err.code = 'UNAUTHORIZED';
      throw err;
    }

    const result = await createDraftBooking(validated.value);
    if (typeof onDraftCreated === 'function') {
      await onDraftCreated(result.booking);
    }

    return {
      status: 'DRAFT_CREATED',
      confirmed: false,
      booking: result.booking,
      created_at: result.created_at,
      ghi_chu:
        'Đơn đặt sân đã được ghi nháp nhưng chưa xác nhận và chưa giữ chỗ. Người dùng cần bấm nút Xác nhận đặt sân trên giao diện.'
    };
  };
}

export function getModelContext(
  doc = typeof document !== 'undefined' ? document : null,
  nav = typeof navigator !== 'undefined' ? navigator : null
) {
  if (doc?.modelContext) {
    return { mc: doc.modelContext, surface: 'document.modelContext' };
  }
  if (nav?.modelContext) {
    return { mc: nav.modelContext, surface: 'navigator.modelContext' };
  }
  return { mc: null, surface: null };
}

export function getWebMcpCapabilities(
  doc = typeof document !== 'undefined' ? document : null,
  nav = typeof navigator !== 'undefined' ? navigator : null
) {
  const { mc, surface } = getModelContext(doc, nav);
  const hasRegister = typeof mc?.registerTool === 'function';
  const hasInvoke =
    typeof mc?.getTools === 'function' && typeof mc?.executeTool === 'function';

  let mode = 'unsupported';
  if (hasRegister && hasInvoke) {
    mode = 'native';
  } else if (hasRegister) {
    mode = 'register-only';
  }

  return { hasRegister, hasInvoke, mode, surface };
}

/**
 * Registers both WebMCP tools (`tra_gio_trong` and `dat_san_nhap`) with AbortController cleanup.
 */
export function registerBookingWebMcpTools({
  getContext,
  fetchSchedule,
  createDraftBooking,
  onDraftCreated,
  doc = typeof document !== 'undefined' ? document : null,
  nav = typeof navigator !== 'undefined' ? navigator : null
}) {
  const executeTraGioTrong = createTraGioTrongHandler({ fetchSchedule });
  const executeDatSanNhap = createDatSanNhapHandler({
    getContext,
    createDraftBooking,
    onDraftCreated
  });

  const capabilities = getWebMcpCapabilities(doc, nav);
  const { mc } = getModelContext(doc, nav);

  if (!capabilities.hasRegister) {
    return {
      registered: false,
      mode: capabilities.mode,
      surface: capabilities.surface,
      handlers: { tra_gio_trong: executeTraGioTrong, dat_san_nhap: executeDatSanNhap },
      unregister() {}
    };
  }

  const controller = new AbortController();

  // Compatibility adapter: some WebMCP extensions still pass a JSON string as parameter 2
  // to executeTool while newer Chromium builds require an object.
  if (typeof mc?.executeTool === 'function' && !mc.__stringArgsCompatPatched) {
    const originalExecuteTool = mc.executeTool.bind(mc);
    try {
      Object.defineProperty(mc, 'executeTool', {
        configurable: true,
        writable: true,
        value: function compatExecuteTool(tool, args, ...rest) {
          let normalized = args;
          if (typeof args === 'string') {
            try {
              normalized = JSON.parse(args);
            } catch {
              normalized = {};
            }
          } else if (args === undefined || args === null) {
            normalized = {};
          }
          return originalExecuteTool(tool, normalized, ...rest);
        }
      });
      mc.__stringArgsCompatPatched = true;
    } catch {
      // Ignore if host object is frozen/non-configurable
    }
  }

  const tools = [
    {
      name: 'tra_gio_trong',
      description:
        'Tra cứu danh sách khung giờ sân còn trống theo ngày và giờ bắt đầu tối thiểu. Chỉ đọc dữ liệu công khai và không giữ chỗ.',
      inputSchema: TRA_GIO_TRONG_SCHEMA,
      annotations: { readOnlyHint: true },
      execute: executeTraGioTrong
    },
    {
      name: 'dat_san_nhap',
      description:
        'Tạo một đơn đặt sân mới ở trạng thái bản nháp cho người dùng đang đăng nhập trên trang. Không xác nhận chính thức và không giữ chỗ.',
      inputSchema: DAT_SAN_NHAP_SCHEMA,
      annotations: { readOnlyHint: false },
      execute: executeDatSanNhap
    }
  ];

  let registered = false;
  let registerError = null;
  try {
    for (const toolDef of tools) {
      mc.registerTool(toolDef, { signal: controller.signal });
    }
    registered = true;
  } catch (err) {
    registerError = err;
    controller.abort();
  }

  return {
    registered,
    registerError,
    mode: capabilities.mode,
    surface: capabilities.surface,
    handlers: { tra_gio_trong: executeTraGioTrong, dat_san_nhap: executeDatSanNhap },
    unregister() {
      controller.abort();
    }
  };
}
