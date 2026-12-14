import React, { useEffect, useState } from 'react';
import { VALID_COURTS, VALID_SLOTS, validateBookingSlotInput } from './webmcp.js';

export default function BookingForm({
  booking,
  rescheduleDraft,
  submitting,
  error,
  notice,
  onConfirmNewDraft,
  onDeleteNewDraft,
  onCreateRescheduleDraft,
  onDiscardRescheduleDraft,
  onConfirmReschedule
}) {
  const [san, setSan] = useState(1);
  const [ngay, setNgay] = useState('2026-12-13');
  const [gio, setGio] = useState('18:00');
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (rescheduleDraft) {
      setSan(rescheduleDraft.san);
      setNgay(rescheduleDraft.ngay);
      setGio(rescheduleDraft.gio);
      setFormError('');
    } else if (booking) {
      setSan(booking.san);
      setNgay(booking.ngay);
      setGio(booking.gio);
      setFormError('');
    }
  }, [booking, rescheduleDraft]);

  if (!booking) {
    return (
      <section className="card">
        <h2>Chi tiết đơn đặt sân</h2>
        <p className="muted">
          Bạn hãy chọn một đơn trong danh sách ở trên để xem thông tin, xác nhận đơn nháp hoặc đổi
          lịch.
        </p>
      </section>
    );
  }

  // Case 1: Draft booking (created by MCP Agent, WebMCP Extension, or user "Lưu bản nháp")
  if (booking.status === 'draft') {
    return (
      <section className="card">
        <div className="section-head">
          <h2>Đơn nháp {booking.id}</h2>
          <span className="badge badge-draft">Bản nháp • Chưa xác nhận</span>
        </div>

        <div className="draft-box draft-active">
          <p className="draft-summary">
            Đơn này đang ở trạng thái bản nháp cho <strong>{booking.ten_san}</strong>, ngày{' '}
            <strong>{booking.ngay}</strong>, khung giờ{' '}
            <strong>
              {booking.gio} – {booking.gio_ket_thuc}
            </strong>
            . Hệ thống chưa giữ khung giờ này cho đến khi bạn bấm nút xác nhận đặt sân.
          </p>

          {error && <div className="alert alert-error">{error}</div>}
          {notice && <div className="alert alert-success">{notice}</div>}

          <div className="action-row">
            <button
              type="button"
              className="btn-danger"
              onClick={() => onDeleteNewDraft(booking)}
              disabled={submitting}
            >
              Hủy đơn nháp
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => onConfirmNewDraft(booking)}
              disabled={submitting}
            >
              {submitting ? 'Đang xác nhận...' : 'Xác nhận đặt sân'}
            </button>
          </div>
        </div>
      </section>
    );
  }

  // Case 2: Confirmed booking (allows rescheduling via draft -> confirm)
  const isRescheduleDraftValid =
    rescheduleDraft &&
    rescheduleDraft.bookingId === booking.id &&
    rescheduleDraft.baseVersion === booking.version;

  function handleRescheduleDraftSubmit(e) {
    e.preventDefault();
    const check = validateBookingSlotInput({ san: Number(san), ngay, gio });
    if (!check.ok) {
      setFormError(check.message);
      return;
    }
    setFormError('');
    onCreateRescheduleDraft(check.value);
  }

  return (
    <section className="card">
      <div className="section-head">
        <h2>Chi tiết đơn {booking.id}</h2>
        <span className="badge badge-official">Đã xác nhận • Phiên bản {booking.version}</span>
      </div>

      <div className="official-box">
        <h3>Thông tin lịch đã lưu</h3>
        <div className="kv-grid">
          <div>
            <span className="label">Mã đơn:</span> <strong>{booking.id}</strong>
          </div>
          <div>
            <span className="label">Phiên bản:</span> <strong>{booking.version}</strong>
          </div>
          <div>
            <span className="label">Sân:</span> <strong>{booking.ten_san}</strong>
          </div>
          <div>
            <span className="label">Ngày:</span> <strong>{booking.ngay}</strong>
          </div>
          <div>
            <span className="label">Khung giờ:</span>{' '}
            <strong>
              {booking.gio} – {booking.gio_ket_thuc}
            </strong>
          </div>
          <div>
            <span className="label">Trạng thái:</span> <strong>Đã xác nhận</strong>
          </div>
        </div>
      </div>

      <div className={`draft-box ${rescheduleDraft ? 'draft-active' : ''}`}>
        <div className="section-head">
          <h3>Đổi lịch cho đơn này</h3>
          {rescheduleDraft ? (
            <span className="badge badge-draft">Bản nháp đổi lịch • Chưa lưu</span>
          ) : (
            <span className="badge badge-muted">Chưa có thay đổi</span>
          )}
        </div>

        {rescheduleDraft ? (
          <p className="draft-summary">
            Bạn đang soạn đổi lịch sang <strong>Sân {rescheduleDraft.san}</strong>, ngày{' '}
            <strong>{rescheduleDraft.ngay}</strong>, lúc <strong>{rescheduleDraft.gio}</strong>. Hãy
            bấm xác nhận đổi lịch để lưu thay đổi.
          </p>
        ) : (
          <p className="muted">
            Chọn sân, ngày và giờ mới bên dưới để tạo bản nháp đổi lịch trước khi xác nhận.
          </p>
        )}

        <form onSubmit={handleRescheduleDraftSubmit} className="draft-form">
          <label>
            Sân
            <select
              value={san}
              onChange={(e) => setSan(Number(e.target.value))}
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
              value={ngay}
              onChange={(e) => setNgay(e.target.value)}
              disabled={submitting}
            />
          </label>

          <label>
            Giờ bắt đầu
            <select
              value={gio}
              onChange={(e) => setGio(e.target.value)}
              disabled={submitting}
            >
              {VALID_SLOTS.map((slot) => (
                <option key={slot} value={slot}>
                  {slot}
                </option>
              ))}
            </select>
          </label>

          <button type="submit" className="btn-secondary" disabled={submitting}>
            Lưu bản nháp đổi lịch
          </button>
        </form>

        {formError && <div className="alert alert-error">{formError}</div>}
        {error && <div className="alert alert-error">{error}</div>}
        {notice && <div className="alert alert-success">{notice}</div>}

        <div className="action-row">
          <button
            type="button"
            className="btn-ghost"
            onClick={onDiscardRescheduleDraft}
            disabled={!rescheduleDraft || submitting}
          >
            Hủy bản nháp
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={onConfirmReschedule}
            disabled={!isRescheduleDraftValid || submitting}
          >
            {submitting ? 'Đang lưu...' : 'Xác nhận đổi lịch'}
          </button>
        </div>
      </div>
    </section>
  );
}
