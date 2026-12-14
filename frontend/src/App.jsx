import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import BookingForm from './BookingForm.jsx';
import {
  VALID_COURTS,
  VALID_SLOTS,
  getWebMcpCapabilities,
  registerBookingWebMcpTools,
  validateBookingSlotInput
} from './webmcp.js';

export default function App() {
  const [user, setUser] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [clock, setClock] = useState('2026-12-03T10:02:00+07:00');

  // Login form state
  const [username, setUsername] = useState('minh');
  const [password, setPassword] = useState('minh123');
  const [loginError, setLoginError] = useState('');

  // New booking form state
  const [newSan, setNewSan] = useState(1);
  const [newNgay, setNewNgay] = useState('2026-12-13');
  const [newGio, setNewGio] = useState('18:00');
  const [newBookingError, setNewBookingError] = useState('');
  const [newBookingNotice, setNewBookingNotice] = useState('');

  // Bookings & schedule state
  const [bookings, setBookings] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [booking, setBooking] = useState(null);
  const [rescheduleDraft, setRescheduleDraft] = useState(null);

  const [scheduleDate, setScheduleDate] = useState('2026-12-13');
  const [schedule, setSchedule] = useState(null);

  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');

  const webMcpCaps = useMemo(() => getWebMcpCapabilities(), []);
  const liveContextRef = useRef({ user: null });
  const bookingFetchSeqRef = useRef(0);

  useEffect(() => {
    liveContextRef.current = { user };
  }, [user]);

  const refreshSchedule = useCallback(
    async (dateToLoad) => {
      const targetDate = dateToLoad || scheduleDate;
      const data = await api.getSchedule(targetDate, '18:00');
      setSchedule(data);
      if (data.checked_at) setClock(data.checked_at);
      return data;
    },
    [scheduleDate]
  );

  const loadBookingById = useCallback(async (id) => {
    const seq = ++bookingFetchSeqRef.current;
    setRescheduleDraft(null);
    setActionError('');
    setActionNotice('');
    setSelectedId(id);

    if (!id) {
      setBooking(null);
      return null;
    }

    const data = await api.getBooking(id);
    if (seq !== bookingFetchSeqRef.current) return null;
    setBooking(data.booking);
    if (data.clock) setClock(data.clock);
    return data.booking;
  }, []);

  const refreshAllData = useCallback(
    async (preferId = null) => {
      const [donData, schedData] = await Promise.all([
        api.getBookings(),
        api.getSchedule(scheduleDate, '18:00')
      ]);
      setBookings(donData.bookings);
      setSchedule(schedData);
      if (donData.clock) setClock(donData.clock);

      const candidateId = preferId || selectedId;
      const nextId =
        candidateId && donData.bookings.some((b) => b.id === candidateId)
          ? candidateId
          : donData.bookings[0]?.id || '';

      if (nextId) {
        const current = donData.bookings.find((b) => b.id === nextId) || null;
        setSelectedId(nextId);
        setBooking(current);
      } else {
        setSelectedId('');
        setBooking(null);
      }
      return donData.bookings;
    },
    [scheduleDate, selectedId]
  );

  // Initial session check
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const me = await api.getMe();
        if (!active) return;
        setUser(me.user);
        liveContextRef.current = { user: me.user };
        if (me.clock) setClock(me.clock);
        if (me.user) {
          const [donData, schedData] = await Promise.all([
            api.getBookings(),
            api.getSchedule('2026-12-13', '18:00')
          ]);
          if (!active) return;
          setBookings(donData.bookings);
          setSchedule(schedData);
          if (donData.bookings[0]) {
            setSelectedId(donData.bookings[0].id);
            setBooking(donData.bookings[0]);
          }
        } else {
          await refreshSchedule('2026-12-13');
        }
      } catch (err) {
        console.error(err);
      } finally {
        if (active) setAuthChecked(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Auto-refresh when browser tab regains focus (e.g. after MCP Agent creates a draft booking)
  useEffect(() => {
    if (!user) return undefined;
    const onFocus = () => {
      refreshAllData().catch(() => {});
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [user, refreshAllData]);

  // Register WebMCP tools (`tra_gio_trong` and `dat_san_nhap`) with AbortController cleanup
  useEffect(() => {
    const handle = registerBookingWebMcpTools({
      getContext: () => liveContextRef.current,
      fetchSchedule: (ngay, tu_gio) => api.getSchedule(ngay, tu_gio),
      createDraftBooking: (payload) => api.createDraftBooking(payload),
      onDraftCreated: async (createdBooking) => {
        await refreshAllData(createdBooking.id);
        setActionNotice(
          `Một đơn đặt sân nháp mới (${createdBooking.id}) vừa được tạo cho ${createdBooking.ten_san}, ngày ${createdBooking.ngay} lúc ${createdBooking.gio}. Bạn hãy bấm xác nhận đặt sân nếu đồng ý.`
        );
      }
    });

    return () => {
      handle.unregister();
    };
  }, [user?.id, refreshAllData]);

  async function handleLogin(e) {
    e.preventDefault();
    setLoginError('');
    try {
      const data = await api.login(username, password);
      setUser(data.user);
      liveContextRef.current = { user: data.user };
      if (data.clock) setClock(data.clock);
      const [donData, schedData] = await Promise.all([
        api.getBookings(),
        api.getSchedule(scheduleDate, '18:00')
      ]);
      setBookings(donData.bookings);
      setSchedule(schedData);
      if (donData.bookings[0]) {
        setSelectedId(donData.bookings[0].id);
        setBooking(donData.bookings[0]);
      }
    } catch (err) {
      setLoginError(err.message);
    }
  }

  async function handleLogout() {
    bookingFetchSeqRef.current++;
    setRescheduleDraft(null);
    setBooking(null);
    setBookings([]);
    setSelectedId('');
    setActionError('');
    setActionNotice('');
    await api.logout().catch(() => {});
    setUser(null);
    liveContextRef.current = { user: null };
  }

  async function handleCreateNewBooking(asDraft) {
    if (submitting) return;
    setNewBookingError('');
    setNewBookingNotice('');

    const check = validateBookingSlotInput({
      san: Number(newSan),
      ngay: newNgay,
      gio: newGio
    });
    if (!check.ok) {
      setNewBookingError(check.message);
      return;
    }

    setSubmitting(true);
    try {
      const res = asDraft
        ? await api.createDraftBooking(check.value)
        : await api.createBooking(check.value);

      setScheduleDate(check.value.ngay);
      await refreshAllData(res.booking.id);
      if (asDraft) {
        setNewBookingNotice(
          `Đã lưu đơn nháp ${res.booking.id} cho ${res.booking.ten_san}, ngày ${res.booking.ngay} lúc ${res.booking.gio}. Đơn này chưa giữ chỗ cho đến khi bạn xác nhận.`
        );
      } else {
        setNewBookingNotice(
          `Đặt sân thành công! Mã đơn ${res.booking.id} tại ${res.booking.ten_san}, ngày ${res.booking.ngay} lúc ${res.booking.gio}.`
        );
      }
    } catch (err) {
      setNewBookingError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmNewDraft(draftBooking) {
    if (submitting) return;
    setSubmitting(true);
    setActionError('');
    setActionNotice('');
    try {
      const res = await api.confirmDraftBooking(draftBooking.id, draftBooking.version);
      if (res.confirmed_at) setClock(res.confirmed_at);
      await refreshAllData(res.booking.id);
      setActionNotice(
        `Đơn ${res.booking.id} đã được xác nhận chính thức tại ${res.booking.ten_san}, ngày ${res.booking.ngay} lúc ${res.booking.gio}.`
      );
    } catch (err) {
      if (err.data?.clock) setClock(err.data.clock);
      if (err.code === 'SLOT_UNAVAILABLE') {
        setActionError(
          `Không thể xác nhận vì khung giờ này đã có người khác đặt (HTTP 409 SLOT_UNAVAILABLE). Bạn có thể hủy đơn nháp này và chọn khung giờ khác.`
        );
        await refreshSchedule(scheduleDate).catch(() => {});
      } else {
        setActionError(err.message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteNewDraft(draftBooking) {
    if (submitting) return;
    setSubmitting(true);
    setActionError('');
    setActionNotice('');
    try {
      await api.deleteDraftBooking(draftBooking.id);
      await refreshAllData();
      setActionNotice(`Đã hủy đơn nháp ${draftBooking.id}.`);
    } catch (err) {
      setActionError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  function handleCreateRescheduleDraft(val) {
    if (!booking) return;
    setRescheduleDraft({
      bookingId: booking.id,
      baseVersion: booking.version,
      san: val.san,
      ngay: val.ngay,
      gio: val.gio
    });
    setActionError('');
    setActionNotice('Đã lưu bản nháp đổi lịch. Bạn hãy bấm xác nhận đổi lịch để hoàn tất.');
  }

  async function handleConfirmReschedule() {
    if (!booking || !rescheduleDraft || submitting) return;
    if (rescheduleDraft.bookingId !== booking.id) {
      setActionError('Bản nháp đổi lịch không khớp với đơn đang mở.');
      return;
    }

    setSubmitting(true);
    setActionError('');
    setActionNotice('');
    try {
      const res = await api.updateBooking(booking.id, {
        san: rescheduleDraft.san,
        ngay: rescheduleDraft.ngay,
        gio: rescheduleDraft.gio,
        version: rescheduleDraft.baseVersion
      });
      if (res.saved_at) setClock(res.saved_at);
      setRescheduleDraft(null);
      await refreshAllData(res.booking.id);
      setActionNotice(
        `Đã đổi lịch thành công cho đơn ${res.booking.id} sang ${res.booking.ten_san}, ngày ${res.booking.ngay} lúc ${res.booking.gio} (phiên bản ${res.booking.version}).`
      );
    } catch (err) {
      if (err.data?.clock) setClock(err.data.clock);
      if (err.code === 'SLOT_UNAVAILABLE') {
        setActionError(
          'Không thể đổi lịch vì khung giờ này đã có người đặt (HTTP 409 SLOT_UNAVAILABLE). Bản nháp được giữ lại để bạn chọn khung giờ khác.'
        );
        await refreshSchedule(scheduleDate).catch(() => {});
      } else if (err.code === 'VERSION_CONFLICT') {
        setActionError(
          'Đơn đặt sân đã thay đổi trước đó (HTTP 409 VERSION_CONFLICT). Hệ thống đã tải lại thông tin mới nhất và hủy bản nháp cũ.'
        );
        setRescheduleDraft(null);
        await refreshAllData(booking.id).catch(() => {});
      } else {
        setActionError(err.message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  const freeSlotSet = useMemo(() => {
    const set = new Set();
    if (schedule?.khung_gio_trong) {
      for (const s of schedule.khung_gio_trong) {
        set.add(`${s.san}|${s.gio}`);
      }
    }
    return set;
  }, [schedule]);

  const draftBookings = useMemo(
    () => bookings.filter((b) => b.status === 'draft'),
    [bookings]
  );
  const confirmedBookings = useMemo(
    () => bookings.filter((b) => b.status === 'confirmed'),
    [bookings]
  );

  if (!authChecked) {
    return (
      <div className="app-shell">
        <p className="muted">Đang kiểm tra phiên đăng nhập...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="app-shell">
        <section className="card login-card">
          <h1>Đăng nhập hệ thống đặt sân</h1>
          <p className="muted">
            Tài khoản mẫu để trải nghiệm: <code>minh / minh123</code> hoặc <code>nam / nam123</code>.
          </p>
          <form onSubmit={handleLogin} className="login-form">
            <label>
              Tên đăng nhập
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
              />
            </label>
            <label>
              Mật khẩu
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
            </label>
            {loginError && <div className="alert alert-error">{loginError}</div>}
            <button type="submit" className="btn-primary">
              Đăng nhập
            </button>
          </form>
        </section>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <h1>Hệ thống Đặt Sân</h1>
          <span className="muted">
            Xin chào <strong>{user.name}</strong> • Thời gian hệ thống: <code>{clock}</code>
          </span>
        </div>
        <div className="topbar-meta">
          <span
            className={`badge ${webMcpCaps.hasRegister ? 'badge-ok' : 'badge-muted'}`}
            title="Trạng thái đăng ký công cụ WebMCP (tra_gio_trong, dat_san_nhap)"
          >
            {webMcpCaps.hasRegister
              ? `WebMCP: Đã đăng ký 2 công cụ (${webMcpCaps.surface})`
              : 'WebMCP: Chưa bật trên trình duyệt'}
          </span>
          <button
            type="button"
            onClick={() => refreshAllData().catch(() => {})}
            disabled={submitting}
          >
            Làm mới dữ liệu
          </button>
          <button type="button" onClick={handleLogout} disabled={submitting}>
            Đăng xuất
          </button>
        </div>
      </header>

      <div className="main-grid">
        <div className="stack">
          <section className="card">
            <div className="section-head">
              <h2>Đặt sân mới</h2>
              <span className="muted">Chọn trực tiếp bên dưới hoặc bấm vào ô Trống trong bảng lịch.</span>
            </div>

            <div className="draft-form">
              <label>
                Sân
                <select
                  value={newSan}
                  onChange={(e) => setNewSan(Number(e.target.value))}
                  disabled={submitting}
                >
                  {VALID_COURTS.map((c) => (
                    <option key={c} value={c}>
                      Sân {c}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Ngày
                <input
                  type="date"
                  value={newNgay}
                  onChange={(e) => setNewNgay(e.target.value)}
                  disabled={submitting}
                />
              </label>

              <label>
                Giờ bắt đầu
                <select
                  value={newGio}
                  onChange={(e) => setNewGio(e.target.value)}
                  disabled={submitting}
                >
                  {VALID_SLOTS.map((slot) => (
                    <option key={slot} value={slot}>
                      {slot}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {newBookingError && <div className="alert alert-error">{newBookingError}</div>}
            {newBookingNotice && <div className="alert alert-success">{newBookingNotice}</div>}

            <div className="action-row">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => handleCreateNewBooking(true)}
                disabled={submitting}
              >
                Lưu bản nháp
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => handleCreateNewBooking(false)}
                disabled={submitting}
              >
                {submitting ? 'Đang xử lý...' : 'Đặt sân ngay'}
              </button>
            </div>
          </section>

          <section className="card">
            <div className="section-head">
              <h2>Bảng lịch sân trống</h2>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <input
                  type="date"
                  value={scheduleDate}
                  onChange={async (e) => {
                    const nextDate = e.target.value;
                    setScheduleDate(nextDate);
                    await refreshSchedule(nextDate).catch(() => {});
                  }}
                />
                <button
                  type="button"
                  onClick={() => refreshSchedule(scheduleDate).catch(() => {})}
                >
                  Làm mới
                </button>
              </div>
            </div>
            <p className="muted">
              Bảng này chỉ hiển thị tình trạng trống hoặc đã đặt và không tiết lộ thông tin cá nhân
              của người đặt. Bấm vào một ô còn trống để điền nhanh vào biểu mẫu đặt sân.
            </p>
            <table className="schedule-table">
              <thead>
                <tr>
                  <th>Sân / Khung giờ</th>
                  {VALID_SLOTS.map((slot) => (
                    <th key={slot}>{slot}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {VALID_COURTS.map((courtId) => (
                  <tr key={courtId}>
                    <th>Sân {courtId}</th>
                    {VALID_SLOTS.map((slot) => {
                      const isFree = freeSlotSet.has(`${courtId}|${slot}`);
                      return (
                        <td
                          key={slot}
                          className={isFree ? 'slot-free slot-clickable' : 'slot-busy'}
                          onClick={() => {
                            if (!isFree) return;
                            setNewSan(courtId);
                            setNewNgay(scheduleDate);
                            setNewGio(slot);
                          }}
                          title={isFree ? 'Bấm để chọn khung giờ này' : 'Khung giờ đã có người đặt'}
                        >
                          {isFree ? 'Trống' : 'Đã đặt'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>

        <div className="stack">
          <section className="card">
            <div className="section-head">
              <h2>Đơn đặt sân của {user.name}</h2>
              <span className="muted">
                {confirmedBookings.length} đã xác nhận • {draftBookings.length} bản nháp
              </span>
            </div>

            {draftBookings.length > 0 && (
              <div style={{ marginBottom: '12px' }}>
                <div className="list-subtitle">Đơn nháp chờ xác nhận</div>
                <div className="booking-tabs">
                  {draftBookings.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      className={`tab-btn tab-draft ${b.id === selectedId ? 'active' : ''}`}
                      onClick={() => loadBookingById(b.id).catch(() => {})}
                      disabled={submitting}
                    >
                      <div>
                        <strong>{b.id}</strong>{' '}
                        <span className="badge badge-draft">Bản nháp</span>
                      </div>
                      <div className="muted">
                        {b.ten_san} • {b.ngay} {b.gio}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="list-subtitle">Đơn đã xác nhận</div>
            {confirmedBookings.length === 0 ? (
              <p className="muted">Bạn chưa có đơn đặt sân nào được xác nhận.</p>
            ) : (
              <div className="booking-tabs">
                {confirmedBookings.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className={`tab-btn ${b.id === selectedId ? 'active' : ''}`}
                    onClick={() => loadBookingById(b.id).catch(() => {})}
                    disabled={submitting}
                  >
                    <div>
                      <strong>{b.id}</strong> (v{b.version})
                    </div>
                    <div className="muted">
                      {b.ten_san} • {b.ngay} {b.gio}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          <BookingForm
            booking={booking}
            rescheduleDraft={rescheduleDraft}
            submitting={submitting}
            error={actionError}
            notice={actionNotice}
            onConfirmNewDraft={handleConfirmNewDraft}
            onDeleteNewDraft={handleDeleteNewDraft}
            onCreateRescheduleDraft={handleCreateRescheduleDraft}
            onDiscardRescheduleDraft={() => {
              setRescheduleDraft(null);
              setActionError('');
              setActionNotice('');
            }}
            onConfirmReschedule={handleConfirmReschedule}
          />
        </div>
      </div>
    </div>
  );
}
