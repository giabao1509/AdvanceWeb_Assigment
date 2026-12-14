import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../backend/server.js';

function startTestServer(options = {}) {
  const { app, db, clock, bookingService } = createApp({
    dbPath: ':memory:',
    demoMode: true,
    ...options
  });
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const baseUrl = `http://127.0.0.1:${port}`;
      resolve({
        baseUrl,
        db,
        clock,
        bookingService,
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

async function loginAs(baseUrl, username, password) {
  const res = await fetch(`${baseUrl}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  assert.equal(res.status, 200);
  const setCookie = res.headers.get('set-cookie');
  assert.ok(setCookie, 'Expected session cookie');
  const cookie = setCookie.split(';')[0];
  return cookie;
}

test('Phase 1 Backend: public schedule has no personal data and protected routes require auth', async () => {
  const srv = await startTestServer();
  try {
    const lichRes = await fetch(`${srv.baseUrl}/api/lich?ngay=2026-12-13&tu_gio=18:00`);
    assert.equal(lichRes.status, 200);
    const lich = await lichRes.json();
    assert.equal(lich.checked_at, '2026-12-03T10:02:00+07:00');
    assert.equal(lich.ghi_chu, 'Không giữ chỗ');
    // Sân 2 18:00 is booked by DS-2001 (Nam), so 9 - 1 = 8 slots available
    assert.equal(lich.khung_gio_trong.length, 8);
    assert.ok(
      !lich.khung_gio_trong.some((s) => s.san === 2 && s.gio === '18:00'),
      'Sân 2 18:00 should be occupied'
    );
    const serialized = JSON.stringify(lich);
    assert.ok(!serialized.includes('DS-2001'));
    assert.ok(!serialized.includes('nam'));
    assert.ok(!serialized.includes('user_id'));

    const unauthDon = await fetch(`${srv.baseUrl}/api/don`);
    assert.equal(unauthDon.status, 401);

    const unauthPut = await fetch(`${srv.baseUrl}/api/don/DS-1042`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ san: 1, ngay: '2026-12-13', gio: '18:00', version: 7 })
    });
    assert.equal(unauthPut.status, 401);
  } finally {
    await srv.close();
  }
});

test('Phase 1 Backend: ownership check, not found, and input validation', async () => {
  const srv = await startTestServer();
  try {
    const cookie = await loginAs(srv.baseUrl, 'minh', 'minh123');

    // Minh can list only own bookings
    const donRes = await fetch(`${srv.baseUrl}/api/don`, { headers: { Cookie: cookie } });
    assert.equal(donRes.status, 200);
    const { bookings } = await donRes.json();
    assert.deepEqual(
      bookings.map((b) => b.id),
      ['DS-1042', 'DS-1050']
    );

    // Minh cannot read Nam's booking DS-2001
    const getNam = await fetch(`${srv.baseUrl}/api/don/DS-2001`, {
      headers: { Cookie: cookie }
    });
    assert.equal(getNam.status, 403);

    // Minh cannot edit DS-2001 even if spoofing userId in body
    const putNam = await fetch(`${srv.baseUrl}/api/don/DS-2001`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        userId: 'nam',
        san: 1,
        ngay: '2026-12-13',
        gio: '18:00',
        version: 1
      })
    });
    assert.equal(putNam.status, 403);

    // Non-existent booking
    const getMissing = await fetch(`${srv.baseUrl}/api/don/DS-9999`, {
      headers: { Cookie: cookie }
    });
    assert.equal(getMissing.status, 404);

    // Invalid calendar date
    const badDate = await fetch(`${srv.baseUrl}/api/don/DS-1042`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ san: 1, ngay: '2026-02-30', gio: '18:00', version: 7 })
    });
    assert.equal(badDate.status, 400);

    // Invalid slot
    const badSlot = await fetch(`${srv.baseUrl}/api/don/DS-1042`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ san: 1, ngay: '2026-12-13', gio: '17:00', version: 7 })
    });
    assert.equal(badSlot.status, 400);

    // Past date relative to demo clock (2026-12-03 10:02)
    const pastDate = await fetch(`${srv.baseUrl}/api/don/DS-1042`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ san: 1, ngay: '2026-12-02', gio: '18:00', version: 7 })
    });
    assert.equal(pastDate.status, 400);
  } finally {
    await srv.close();
  }
});

test('Phase 1 Backend: reschedule success, version conflict, 3-hour rule, and slot unavailable', async () => {
  const srv = await startTestServer();
  try {
    const cookie = await loginAs(srv.baseUrl, 'minh', 'minh123');

    // Happy path
    const okRes = await fetch(`${srv.baseUrl}/api/don/DS-1042`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ san: 1, ngay: '2026-12-13', gio: '18:00', version: 7 })
    });
    assert.equal(okRes.status, 200);
    const okData = await okRes.json();
    assert.equal(okData.booking.san, 1);
    assert.equal(okData.booking.ngay, '2026-12-13');
    assert.equal(okData.booking.gio, '18:00');
    assert.equal(okData.booking.gio_ket_thuc, '19:00');
    assert.equal(okData.booking.version, 8);

    // Stale version conflict
    const staleRes = await fetch(`${srv.baseUrl}/api/don/DS-1042`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ san: 1, ngay: '2026-12-13', gio: '19:00', version: 7 })
    });
    assert.equal(staleRes.status, 409);
    const staleData = await staleRes.json();
    assert.equal(staleData.error, 'VERSION_CONFLICT');

    // Reset and test slot occupied by Nam
    const resetRes = await fetch(`${srv.baseUrl}/api/demo/reset`, {
      method: 'POST',
      headers: { Cookie: cookie }
    });
    assert.equal(resetRes.status, 200);

    const occRes = await fetch(`${srv.baseUrl}/api/demo/occupy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ san: 1, ngay: '2026-12-13', gio: '18:00' })
    });
    assert.equal(occRes.status, 201);

    const conflictRes = await fetch(`${srv.baseUrl}/api/don/DS-1042`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ san: 1, ngay: '2026-12-13', gio: '18:00', version: 7 })
    });
    assert.equal(conflictRes.status, 409);
    const conflictData = await conflictRes.json();
    assert.equal(conflictData.error, 'SLOT_UNAVAILABLE');

    // Verify DS-1042 is untouched (Sân 3, 2026-12-12, 18:00, version 7)
    const checkRes = await fetch(`${srv.baseUrl}/api/don/DS-1042`, {
      headers: { Cookie: cookie }
    });
    const { booking } = await checkRes.json();
    assert.equal(booking.san, 3);
    assert.equal(booking.ngay, '2026-12-12');
    assert.equal(booking.gio, '18:00');
    assert.equal(booking.version, 7);

    // 3-hour rule: set clock to 2026-12-12 16:01 (< 3 hours before DS-1050 at 19:00)
    srv.clock.set('2026-12-12T16:01:00+07:00');
    const lateRes = await fetch(`${srv.baseUrl}/api/don/DS-1050`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ san: 1, ngay: '2026-12-13', gio: '20:00', version: 1 })
    });
    assert.equal(lateRes.status, 422);
    const lateData = await lateRes.json();
    assert.equal(lateData.error, 'RESCHEDULE_TOO_LATE');
  } finally {
    await srv.close();
  }
});

test('Phase 1 Backend: concurrent requests for the same slot allow at most one winner and preserve loser', async () => {
  const srv = await startTestServer();
  try {
    const cookie = await loginAs(srv.baseUrl, 'minh', 'minh123');

    const [res1, res2] = await Promise.all([
      fetch(`${srv.baseUrl}/api/don/DS-1042`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ san: 1, ngay: '2026-12-13', gio: '18:00', version: 7 })
      }),
      fetch(`${srv.baseUrl}/api/don/DS-1050`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ san: 1, ngay: '2026-12-13', gio: '18:00', version: 1 })
      })
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);

    const donRes = await fetch(`${srv.baseUrl}/api/don`, { headers: { Cookie: cookie } });
    const { bookings } = await donRes.json();
    const b1042 = bookings.find((b) => b.id === 'DS-1042');
    const b1050 = bookings.find((b) => b.id === 'DS-1050');

    if (res1.status === 200) {
      assert.equal(b1042.san, 1);
      assert.equal(b1042.version, 8);
      // Loser DS-1050 kept its original slot and version
      assert.equal(b1050.san, 2);
      assert.equal(b1050.ngay, '2026-12-12');
      assert.equal(b1050.gio, '19:00');
      assert.equal(b1050.version, 1);
    } else {
      assert.equal(b1050.san, 1);
      assert.equal(b1050.version, 2);
      // Loser DS-1042 kept its original slot and version
      assert.equal(b1042.san, 3);
      assert.equal(b1042.ngay, '2026-12-12');
      assert.equal(b1042.gio, '18:00');
      assert.equal(b1042.version, 7);
    }
  } finally {
    await srv.close();
  }
});

test('Phase 1 Backend: draft booking does not reserve slot until confirmed, and fails 409 if occupied first', async () => {
  const srv = await startTestServer();
  try {
    const cookie = await loginAs(srv.baseUrl, 'minh', 'minh123');

    // Create draft for Sân 1, 2026-12-13, 18:00
    const draftRes = await fetch(`${srv.baseUrl}/api/don/nhap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ san: 1, ngay: '2026-12-13', gio: '18:00' })
    });
    assert.equal(draftRes.status, 201);
    const { booking: draftBooking } = await draftRes.json();
    assert.equal(draftBooking.status, 'draft');

    // Slot must STILL appear as free in public schedule
    const lichBefore = await (
      await fetch(`${srv.baseUrl}/api/lich?ngay=2026-12-13&tu_gio=18:00`)
    ).json();
    assert.ok(
      lichBefore.khung_gio_trong.some((s) => s.san === 1 && s.gio === '18:00'),
      'Draft booking must not reserve the slot'
    );

    // Nam occupies Sân 1, 2026-12-13, 18:00 before Minh confirms
    const occRes = await fetch(`${srv.baseUrl}/api/demo/occupy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ san: 1, ngay: '2026-12-13', gio: '18:00' })
    });
    assert.equal(occRes.status, 201);

    // Confirming Minh's draft must fail with 409 SLOT_UNAVAILABLE
    const confirmFail = await fetch(`${srv.baseUrl}/api/don/${draftBooking.id}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ version: draftBooking.version })
    });
    assert.equal(confirmFail.status, 409);
    const failBody = await confirmFail.json();
    assert.equal(failBody.error, 'SLOT_UNAVAILABLE');

    // Delete draft succeeds
    const delRes = await fetch(`${srv.baseUrl}/api/don/${draftBooking.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie }
    });
    assert.equal(delRes.status, 200);

    // Create another draft for free slot Sân 1, 2026-12-13, 19:00 and confirm it
    const draft2 = await (
      await fetch(`${srv.baseUrl}/api/don/nhap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ san: 1, ngay: '2026-12-13', gio: '19:00' })
      })
    ).json();

    const confirmOk = await fetch(`${srv.baseUrl}/api/don/${draft2.booking.id}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ version: draft2.booking.version })
    });
    assert.equal(confirmOk.status, 200);
    const okBody = await confirmOk.json();
    assert.equal(okBody.booking.status, 'confirmed');
    assert.equal(okBody.booking.version, 2);
  } finally {
    await srv.close();
  }
});
