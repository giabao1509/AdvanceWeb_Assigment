import express from 'express';
import session from 'express-session';
import { fileURLToPath } from 'node:url';
import {
  createDatabase,
  ensureSeeded,
  seedDatabase,
  createDemoClock,
  DEFAULT_DB_PATH,
  DEFAULT_DEMO_CLOCK
} from './db.js';
import { createBookingService, ServiceError } from './booking.service.js';

// Local demo credentials only — never deploy to production.
const DEMO_CREDENTIALS = {
  minh: 'minh123',
  nam: 'nam123'
};

export function createApp(options = {}) {
  const {
    dbPath = process.env.DB_PATH || DEFAULT_DB_PATH,
    demoMode = process.env.DEMO_MODE !== 'false',
    initialClock = DEFAULT_DEMO_CLOCK,
    mcpRunner = null
  } = options;

  const db = createDatabase(dbPath);
  ensureSeeded(db);
  const clock = createDemoClock(initialClock);
  const bookingService = createBookingService(db, clock);

  const app = express();
  app.use(express.json());

  app.use(
    session({
      name: 'booking.sid',
      secret: process.env.SESSION_SECRET || 'booking-lab-local-demo-secret',
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production' && process.env.USE_HTTPS === 'true'
      }
    })
  );

  // Origin check for state-changing requests
  function checkOrigin(req, res, next) {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      return next();
    }
    const origin = req.headers.origin;
    if (!origin) return next();
    const host = req.headers.host;
    const allowed = new Set([
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'http://localhost:3001',
      'http://127.0.0.1:3001',
      ...(host ? [`http://${host}`, `https://${host}`] : [])
    ]);
    if (!allowed.has(origin)) {
      return res.status(403).json({
        error: 'INVALID_ORIGIN',
        message: 'Origin không được phép'
      });
    }
    return next();
  }

  app.use(checkOrigin);

  function requireAuth(req, res, next) {
    if (!req.session || !req.session.userId) {
      return res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Vui lòng đăng nhập trước khi thực hiện thao tác này'
      });
    }
    return next();
  }

  // Auth routes
  app.post('/api/login', (req, res) => {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!username || DEMO_CREDENTIALS[username] !== password) {
      return res.status(401).json({
        error: 'INVALID_CREDENTIALS',
        message: 'Tài khoản hoặc mật khẩu demo không đúng'
      });
    }

    const user = bookingService.getUserById(username);
    if (!user) {
      return res.status(401).json({
        error: 'INVALID_CREDENTIALS',
        message: 'Không tìm thấy người dùng trong dữ liệu demo'
      });
    }

    req.session.userId = user.id;
    return res.json({
      user,
      clock: clock.nowIso(),
      demoMode
    });
  });

  app.post('/api/logout', (req, res) => {
    req.session.destroy(() => {
      res.clearCookie('booking.sid');
      res.json({ ok: true });
    });
  });

  app.get('/api/me', (req, res) => {
    const userId = req.session?.userId;
    const user = userId ? bookingService.getUserById(userId) : null;
    res.json({
      user,
      clock: clock.nowIso(),
      demoMode
    });
  });

  // Public schedule route — no personal data
  app.get('/api/lich', (req, res, next) => {
    try {
      const ngay = String(req.query.ngay || '2026-12-13');
      const tu_gio = req.query.tu_gio !== undefined ? String(req.query.tu_gio) : '18:00';
      const result = bookingService.getAvailableSlots({ ngay, tu_gio });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Protected booking routes
  app.get('/api/don', requireAuth, (req, res, next) => {
    try {
      const bookings = bookingService.getUserBookings(req.session.userId);
      res.json({
        bookings,
        clock: clock.nowIso()
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/don/:id', requireAuth, (req, res, next) => {
    try {
      const booking = bookingService.getUserBookingById(req.session.userId, req.params.id);
      res.json({
        booking,
        clock: clock.nowIso()
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/don', requireAuth, (req, res, next) => {
    try {
      const { san, ngay, gio } = req.body || {};
      const result = bookingService.createBooking({
        userId: req.session.userId,
        san,
        ngay,
        gio
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/don/nhap', requireAuth, (req, res, next) => {
    try {
      const { san, ngay, gio } = req.body || {};
      const result = bookingService.createDraftBooking({
        userId: req.session.userId,
        san,
        ngay,
        gio
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/don/:id/confirm', requireAuth, (req, res, next) => {
    try {
      const result = bookingService.confirmDraftBooking({
        userId: req.session.userId,
        bookingId: req.params.id,
        version: req.body?.version
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/don/:id', requireAuth, (req, res, next) => {
    try {
      const result = bookingService.deleteDraftBooking({
        userId: req.session.userId,
        bookingId: req.params.id
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/don/:id', requireAuth, (req, res, next) => {
    try {
      const { san, ngay, gio, version } = req.body || {};
      const result = bookingService.rescheduleBooking({
        userId: req.session.userId, // Always from server session, never from req.body
        bookingId: req.params.id,
        san,
        ngay,
        gio,
        version
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Demo-only routes (local development/demo only)
  if (demoMode) {
    app.post('/api/demo/reset', requireAuth, (req, res, next) => {
      try {
        seedDatabase(db);
        clock.reset();
        res.json({
          ok: true,
          clock: clock.nowIso(),
          message: 'Đã reset dữ liệu demo và đồng hồ về 2026-12-03 10:02'
        });
      } catch (err) {
        next(err);
      }
    });

    app.post('/api/demo/occupy', requireAuth, (req, res, next) => {
      try {
        const san = req.body?.san ?? 1;
        const ngay = req.body?.ngay ?? '2026-12-13';
        const gio = req.body?.gio ?? '18:00';
        const advanceClock = req.body?.advanceClock !== false;

        if (advanceClock && clock.nowIso() === DEFAULT_DEMO_CLOCK) {
          clock.set('2026-12-03T10:05:00+07:00');
        }

        const result = bookingService.createBooking({
          userId: 'nam',
          san,
          ngay,
          gio,
          bookingId: req.body?.bookingId
        });

        res.status(201).json({
          ok: true,
          ...result,
          clock: clock.nowIso()
        });
      } catch (err) {
        next(err);
      }
    });

    app.post('/api/demo/mcp', requireAuth, async (req, res, next) => {
      try {
        if (!mcpRunner) {
          return res.status(501).json({
            error: 'MCP_NOT_CONFIGURED',
            message: 'MCP runner chưa được cấu hình'
          });
        }
        const ngay = String(req.body?.ngay || '2026-12-13');
        const tu_gio = String(req.body?.tu_gio || '18:00');
        const apiBaseUrl = `http://127.0.0.1:${req.socket.localPort}`;
        const data = await mcpRunner({ ngay, tu_gio, apiBaseUrl });
        res.json({
          ok: true,
          ...data,
          clock: clock.nowIso()
        });
      } catch (err) {
        next(err);
      }
    });
  }

  // Error handler
  app.use((err, _req, res, _next) => {
    if (err instanceof ServiceError) {
      return res.status(err.status).json({
        error: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
        clock: clock.nowIso()
      });
    }
    console.error('[backend error]', err);
    return res.status(500).json({
      error: 'INTERNAL_ERROR',
      message: err?.message || 'Lỗi hệ thống nội bộ'
    });
  });

  return { app, db, clock, bookingService };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const port = Number(process.env.PORT || 3001);
  const { app } = createApp();
  app.listen(port, '127.0.0.1', () => {
    console.log(`[backend] listening on http://127.0.0.1:${port}`);
  });
}
