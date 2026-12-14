import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DB_PATH = path.join(__dirname, 'demo.sqlite');
export const DEFAULT_DEMO_CLOCK = '2026-12-03T10:02:00+07:00';

export function createDatabase(dbPath = DEFAULT_DB_PATH) {
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  initSchema(db);
  return db;
}

export function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS courts (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      court_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'confirmed',
      version INTEGER NOT NULL DEFAULT 1,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (court_id) REFERENCES courts(id)
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_active_slot
    ON bookings(court_id, date, start_time)
    WHERE status = 'confirmed';
  `);
}

export function seedDatabase(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('DELETE FROM bookings;');
    db.exec('DELETE FROM courts;');
    db.exec('DELETE FROM users;');

    const insertUser = db.prepare('INSERT INTO users (id, name) VALUES (?, ?)');
    insertUser.run('minh', 'Minh');
    insertUser.run('nam', 'Nam');

    const insertCourt = db.prepare('INSERT INTO courts (id, name) VALUES (?, ?)');
    insertCourt.run(1, 'Sân 1');
    insertCourt.run(2, 'Sân 2');
    insertCourt.run(3, 'Sân 3');

    const insertBooking = db.prepare(
      'INSERT INTO bookings (id, user_id, court_id, date, start_time, status, version) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    insertBooking.run('DS-1042', 'minh', 3, '2026-12-12', '18:00', 'confirmed', 7);
    insertBooking.run('DS-1050', 'minh', 2, '2026-12-12', '19:00', 'confirmed', 1);
    insertBooking.run('DS-2001', 'nam', 2, '2026-12-13', '18:00', 'confirmed', 1);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function ensureSeeded(db) {
  const row = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  if (!row || row.count === 0) {
    seedDatabase(db);
  }
}

export function createDemoClock(initialIso = DEFAULT_DEMO_CLOCK) {
  let currentIso = initialIso;
  return {
    nowIso() {
      return currentIso;
    },
    nowMs() {
      return Date.parse(currentIso);
    },
    set(isoString) {
      const parsed = Date.parse(isoString);
      if (Number.isNaN(parsed)) {
        throw new Error(`Invalid clock ISO string: ${isoString}`);
      }
      currentIso = isoString;
    },
    reset() {
      currentIso = initialIso;
    }
  };
}
