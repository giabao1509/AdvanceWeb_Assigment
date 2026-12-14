export const VALID_SLOTS = ['18:00', '19:00', '20:00'];
export const MIN_RESCHEDULE_HOURS = 3;

export class ServiceError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message);
    this.name = 'ServiceError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function computeEndTime(startTime) {
  const match = /^(\d{2}):(\d{2})$/.exec(String(startTime || ''));
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 22 || minute !== 0) return null;
  return `${String(hour + 1).padStart(2, '0')}:00`;
}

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

export function parseDateTimeVN(dateStr, timeStr) {
  return Date.parse(`${dateStr}T${timeStr}:00+07:00`);
}

function formatBookingRow(row) {
  return {
    id: row.id,
    user_id: row.user_id,
    san: row.court_id,
    ten_san: row.court_name,
    ngay: row.date,
    gio: row.start_time,
    gio_ket_thuc: computeEndTime(row.start_time),
    status: row.status,
    version: row.version
  };
}

export function createBookingService(db, clock) {
  function getCourts() {
    return db.prepare('SELECT id, name FROM courts ORDER BY id ASC').all();
  }

  function getUserById(userId) {
    return db.prepare('SELECT id, name FROM users WHERE id = ?').get(userId) || null;
  }

  function getAvailableSlots({ ngay, tu_gio = '18:00' }) {
    if (!isValidCalendarDate(ngay)) {
      throw new ServiceError(400, 'INVALID_DATE', 'Ngày không hợp lệ (định dạng YYYY-MM-DD)');
    }
    if (tu_gio !== undefined && tu_gio !== '' && !isValidTimeFormat(tu_gio)) {
      throw new ServiceError(400, 'INVALID_TIME', 'Giờ lọc không hợp lệ (định dạng HH:MM)');
    }
    const filterTime = tu_gio && tu_gio !== '' ? tu_gio : '18:00';
    const courts = getCourts();
    const occupiedRows = db
      .prepare(
        `SELECT court_id, start_time FROM bookings WHERE date = ? AND status = 'confirmed'`
      )
      .all(ngay);

    const occupiedSet = new Set(occupiedRows.map((r) => `${r.court_id}|${r.start_time}`));
    const available = [];

    for (const court of courts) {
      for (const slot of VALID_SLOTS) {
        if (slot >= filterTime && !occupiedSet.has(`${court.id}|${slot}`)) {
          available.push({
            san: court.id,
            ten_san: court.name,
            gio: slot,
            gio_ket_thuc: computeEndTime(slot)
          });
        }
      }
    }

    return {
      checked_at: clock.nowIso(),
      ngay,
      tu_gio: filterTime,
      khung_gio_trong: available,
      ghi_chu: 'Không giữ chỗ'
    };
  }

  function getUserBookings(userId) {
    const rows = db
      .prepare(
        `SELECT b.id, b.user_id, b.court_id, c.name AS court_name, b.date, b.start_time, b.status, b.version
         FROM bookings b
         JOIN courts c ON c.id = b.court_id
         WHERE b.user_id = ?
         ORDER BY b.id ASC`
      )
      .all(userId);
    return rows.map(formatBookingRow);
  }

  function getUserBookingById(userId, bookingId) {
    const row = db
      .prepare(
        `SELECT b.id, b.user_id, b.court_id, c.name AS court_name, b.date, b.start_time, b.status, b.version
         FROM bookings b
         JOIN courts c ON c.id = b.court_id
         WHERE b.id = ?`
      )
      .get(bookingId);

    if (!row) {
      throw new ServiceError(404, 'NOT_FOUND', `Không tìm thấy đơn ${bookingId}`);
    }
    if (row.user_id !== userId) {
      throw new ServiceError(403, 'FORBIDDEN', 'Bạn không có quyền truy cập đơn này');
    }
    return formatBookingRow(row);
  }

  function rescheduleBooking({ userId, bookingId, san, ngay, gio, version }) {
    const courtId = Number(san);
    const expectedVersion = Number(version);

    if (!Number.isInteger(courtId) || courtId <= 0) {
      throw new ServiceError(400, 'INVALID_INPUT', 'Mã sân không hợp lệ');
    }
    if (!isValidCalendarDate(ngay)) {
      throw new ServiceError(400, 'INVALID_INPUT', 'Ngày đặt không hợp lệ');
    }
    if (!VALID_SLOTS.includes(gio)) {
      throw new ServiceError(
        400,
        'INVALID_INPUT',
        `Giờ bắt đầu phải thuộc các khung giờ hợp lệ: ${VALID_SLOTS.join(', ')}`
      );
    }
    if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
      throw new ServiceError(400, 'INVALID_INPUT', 'Version không hợp lệ');
    }

    const court = db.prepare('SELECT id, name FROM courts WHERE id = ?').get(courtId);
    if (!court) {
      throw new ServiceError(400, 'INVALID_INPUT', `Sân ${courtId} không tồn tại`);
    }

    const nowMs = clock.nowMs();
    const targetMs = parseDateTimeVN(ngay, gio);
    if (Number.isNaN(targetMs) || targetMs <= nowMs) {
      throw new ServiceError(400, 'PAST_TIME', 'Không thể đổi sang thời điểm đã qua');
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = db
        .prepare(
          `SELECT id, user_id, court_id, date, start_time, status, version
           FROM bookings WHERE id = ?`
        )
        .get(bookingId);

      if (!existing) {
        throw new ServiceError(404, 'NOT_FOUND', `Không tìm thấy đơn ${bookingId}`);
      }
      if (existing.user_id !== userId) {
        throw new ServiceError(403, 'FORBIDDEN', 'Bạn không có quyền sửa đơn này');
      }
      if (existing.status !== 'confirmed') {
        throw new ServiceError(409, 'INVALID_STATUS', 'Trạng thái đơn không cho phép đổi lịch');
      }
      if (existing.version !== expectedVersion) {
        throw new ServiceError(
          409,
          'VERSION_CONFLICT',
          `Phiên bản đơn đã thay đổi (gửi lên v${expectedVersion}, hiện tại v${existing.version})`,
          { currentVersion: existing.version }
        );
      }

      const currentStartMs = parseDateTimeVN(existing.date, existing.start_time);
      const minLeadMs = MIN_RESCHEDULE_HOURS * 60 * 60 * 1000;
      if (currentStartMs - nowMs < minLeadMs) {
        throw new ServiceError(
          422,
          'RESCHEDULE_TOO_LATE',
          `Chỉ được đổi lịch trước giờ bắt đầu hiện tại ít nhất ${MIN_RESCHEDULE_HOURS} giờ`
        );
      }

      const conflict = db
        .prepare(
          `SELECT id FROM bookings
           WHERE court_id = ? AND date = ? AND start_time = ? AND status = 'confirmed' AND id != ?`
        )
        .get(courtId, ngay, gio, bookingId);

      if (conflict) {
        throw new ServiceError(
          409,
          'SLOT_UNAVAILABLE',
          `Khung giờ Sân ${courtId} ngày ${ngay} lúc ${gio} đã có người đặt`
        );
      }

      const updateResult = db
        .prepare(
          `UPDATE bookings
           SET court_id = ?, date = ?, start_time = ?, version = version + 1
           WHERE id = ? AND version = ?`
        )
        .run(courtId, ngay, gio, bookingId, expectedVersion);

      if (updateResult.changes !== 1) {
        throw new ServiceError(409, 'VERSION_CONFLICT', 'Đơn đã bị thay đổi đồng thời');
      }

      const updated = db
        .prepare(
          `SELECT b.id, b.user_id, b.court_id, c.name AS court_name, b.date, b.start_time, b.status, b.version
           FROM bookings b
           JOIN courts c ON c.id = b.court_id
           WHERE b.id = ?`
        )
        .get(bookingId);

      db.exec('COMMIT');
      return {
        booking: formatBookingRow(updated),
        saved_at: clock.nowIso()
      };
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error if already rolled back
      }
      if (err instanceof ServiceError) throw err;
      if (String(err?.message || '').includes('UNIQUE constraint failed')) {
        throw new ServiceError(
          409,
          'SLOT_UNAVAILABLE',
          `Khung giờ Sân ${courtId} ngày ${ngay} lúc ${gio} đã có người đặt`
        );
      }
      throw err;
    }
  }

  function createBooking({ userId, san, ngay, gio, bookingId }) {
    const courtId = Number(san);
    if (!Number.isInteger(courtId) || courtId <= 0) {
      throw new ServiceError(400, 'INVALID_INPUT', 'Mã sân không hợp lệ');
    }
    if (!isValidCalendarDate(ngay)) {
      throw new ServiceError(400, 'INVALID_INPUT', 'Ngày đặt không hợp lệ');
    }
    if (!VALID_SLOTS.includes(gio)) {
      throw new ServiceError(400, 'INVALID_INPUT', 'Giờ bắt đầu không hợp lệ');
    }

    const user = getUserById(userId);
    if (!user) {
      throw new ServiceError(400, 'INVALID_INPUT', 'Người dùng không tồn tại');
    }
    const court = db.prepare('SELECT id, name FROM courts WHERE id = ?').get(courtId);
    if (!court) {
      throw new ServiceError(400, 'INVALID_INPUT', `Sân ${courtId} không tồn tại`);
    }

    const nowMs = clock.nowMs();
    const targetMs = parseDateTimeVN(ngay, gio);
    if (Number.isNaN(targetMs) || targetMs <= nowMs) {
      throw new ServiceError(400, 'PAST_TIME', 'Không thể đặt khung giờ đã qua');
    }

    const newId = bookingId || `DS-${Math.floor(3000 + Math.random() * 6000)}`;

    db.exec('BEGIN IMMEDIATE');
    try {
      const conflict = db
        .prepare(
          `SELECT id FROM bookings
           WHERE court_id = ? AND date = ? AND start_time = ? AND status = 'confirmed'`
        )
        .get(courtId, ngay, gio);

      if (conflict) {
        throw new ServiceError(
          409,
          'SLOT_UNAVAILABLE',
          `Khung giờ Sân ${courtId} ngày ${ngay} lúc ${gio} đã có người đặt`
        );
      }

      db.prepare(
        `INSERT INTO bookings (id, user_id, court_id, date, start_time, status, version)
         VALUES (?, ?, ?, ?, ?, 'confirmed', 1)`
      ).run(newId, userId, courtId, ngay, gio);

      const created = db
        .prepare(
          `SELECT b.id, b.user_id, b.court_id, c.name AS court_name, b.date, b.start_time, b.status, b.version
           FROM bookings b
           JOIN courts c ON c.id = b.court_id
           WHERE b.id = ?`
        )
        .get(newId);

      db.exec('COMMIT');
      return {
        booking: formatBookingRow(created),
        created_at: clock.nowIso()
      };
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      if (err instanceof ServiceError) throw err;
      if (String(err?.message || '').includes('UNIQUE constraint failed')) {
        throw new ServiceError(
          409,
          'SLOT_UNAVAILABLE',
          `Khung giờ Sân ${courtId} ngày ${ngay} lúc ${gio} đã có người đặt`
        );
      }
      throw err;
    }
  }

  function createDraftBooking({ userId, san, ngay, gio, bookingId }) {
    const courtId = Number(san);
    if (!Number.isInteger(courtId) || courtId <= 0) {
      throw new ServiceError(400, 'INVALID_INPUT', 'Mã sân không hợp lệ');
    }
    if (!isValidCalendarDate(ngay)) {
      throw new ServiceError(400, 'INVALID_INPUT', 'Ngày đặt không hợp lệ');
    }
    if (!VALID_SLOTS.includes(gio)) {
      throw new ServiceError(
        400,
        'INVALID_INPUT',
        `Giờ bắt đầu phải thuộc các khung giờ hợp lệ: ${VALID_SLOTS.join(', ')}`
      );
    }

    const user = getUserById(userId);
    if (!user) {
      throw new ServiceError(400, 'INVALID_INPUT', 'Người dùng không tồn tại');
    }
    const court = db.prepare('SELECT id, name FROM courts WHERE id = ?').get(courtId);
    if (!court) {
      throw new ServiceError(400, 'INVALID_INPUT', `Sân ${courtId} không tồn tại`);
    }

    const nowMs = clock.nowMs();
    const targetMs = parseDateTimeVN(ngay, gio);
    if (Number.isNaN(targetMs) || targetMs <= nowMs) {
      throw new ServiceError(400, 'PAST_TIME', 'Không thể đặt khung giờ đã qua');
    }

    const newId = bookingId || `DS-${Math.floor(3000 + Math.random() * 6000)}`;

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        `INSERT INTO bookings (id, user_id, court_id, date, start_time, status, version)
         VALUES (?, ?, ?, ?, ?, 'draft', 1)`
      ).run(newId, userId, courtId, ngay, gio);

      const created = db
        .prepare(
          `SELECT b.id, b.user_id, b.court_id, c.name AS court_name, b.date, b.start_time, b.status, b.version
           FROM bookings b
           JOIN courts c ON c.id = b.court_id
           WHERE b.id = ?`
        )
        .get(newId);

      db.exec('COMMIT');
      return {
        booking: formatBookingRow(created),
        created_at: clock.nowIso()
      };
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      if (err instanceof ServiceError) throw err;
      throw err;
    }
  }

  function confirmDraftBooking({ userId, bookingId, version }) {
    const nowMs = clock.nowMs();

    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = db
        .prepare(
          `SELECT id, user_id, court_id, date, start_time, status, version
           FROM bookings WHERE id = ?`
        )
        .get(bookingId);

      if (!existing) {
        throw new ServiceError(404, 'NOT_FOUND', `Không tìm thấy đơn ${bookingId}`);
      }
      if (existing.user_id !== userId) {
        throw new ServiceError(403, 'FORBIDDEN', 'Bạn không có quyền xác nhận đơn này');
      }
      if (existing.status !== 'draft') {
        throw new ServiceError(409, 'INVALID_STATUS', 'Đơn này không ở trạng thái bản nháp');
      }
      if (version !== undefined && existing.version !== Number(version)) {
        throw new ServiceError(
          409,
          'VERSION_CONFLICT',
          `Phiên bản đơn đã thay đổi (gửi lên v${version}, hiện tại v${existing.version})`,
          { currentVersion: existing.version }
        );
      }

      const targetMs = parseDateTimeVN(existing.date, existing.start_time);
      if (Number.isNaN(targetMs) || targetMs <= nowMs) {
        throw new ServiceError(400, 'PAST_TIME', 'Khung giờ của đơn nháp đã qua');
      }

      const conflict = db
        .prepare(
          `SELECT id FROM bookings
           WHERE court_id = ? AND date = ? AND start_time = ? AND status = 'confirmed'`
        )
        .get(existing.court_id, existing.date, existing.start_time);

      if (conflict) {
        throw new ServiceError(
          409,
          'SLOT_UNAVAILABLE',
          `Khung giờ Sân ${existing.court_id} ngày ${existing.date} lúc ${existing.start_time} đã có người đặt`
        );
      }

      const result = db
        .prepare(
          `UPDATE bookings
           SET status = 'confirmed', version = version + 1
           WHERE id = ? AND version = ? AND status = 'draft'`
        )
        .run(bookingId, existing.version);

      if (result.changes !== 1) {
        throw new ServiceError(409, 'VERSION_CONFLICT', 'Đơn nháp đã bị thay đổi đồng thời');
      }

      const confirmed = db
        .prepare(
          `SELECT b.id, b.user_id, b.court_id, c.name AS court_name, b.date, b.start_time, b.status, b.version
           FROM bookings b
           JOIN courts c ON c.id = b.court_id
           WHERE b.id = ?`
        )
        .get(bookingId);

      db.exec('COMMIT');
      return {
        booking: formatBookingRow(confirmed),
        confirmed_at: clock.nowIso()
      };
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      if (err instanceof ServiceError) throw err;
      if (String(err?.message || '').includes('UNIQUE constraint failed')) {
        throw new ServiceError(409, 'SLOT_UNAVAILABLE', 'Khung giờ này vừa có người khác đặt');
      }
      throw err;
    }
  }

  function deleteDraftBooking({ userId, bookingId }) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = db
        .prepare(`SELECT id, user_id, status FROM bookings WHERE id = ?`)
        .get(bookingId);

      if (!existing) {
        throw new ServiceError(404, 'NOT_FOUND', `Không tìm thấy đơn ${bookingId}`);
      }
      if (existing.user_id !== userId) {
        throw new ServiceError(403, 'FORBIDDEN', 'Bạn không có quyền xóa đơn này');
      }
      if (existing.status !== 'draft') {
        throw new ServiceError(409, 'INVALID_STATUS', 'Chỉ có thể hủy đơn đang ở trạng thái bản nháp');
      }

      db.prepare(`DELETE FROM bookings WHERE id = ? AND status = 'draft'`).run(bookingId);
      db.exec('COMMIT');
      return { ok: true, deletedId: bookingId };
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      if (err instanceof ServiceError) throw err;
      throw err;
    }
  }

  return {
    getCourts,
    getUserById,
    getAvailableSlots,
    getUserBookings,
    getUserBookingById,
    rescheduleBooking,
    createBooking,
    createDraftBooking,
    confirmDraftBooking,
    deleteDraftBooking
  };
}
