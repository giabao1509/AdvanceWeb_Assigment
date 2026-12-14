import type Database from 'better-sqlite3';
import { now } from './config.js';
import { random } from './crypto.js';

export function migratePricing(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS locations(id TEXT PRIMARY KEY,name TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS routes(id TEXT PRIMARY KEY,origin_id TEXT NOT NULL REFERENCES locations(id),destination_id TEXT NOT NULL REFERENCES locations(id),base_fare INTEGER NOT NULL CHECK(base_fare>0),active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS fare_rules(id TEXT PRIMARY KEY,label TEXT NOT NULL,start_minute INTEGER NOT NULL,end_minute INTEGER NOT NULL,surcharge INTEGER NOT NULL CHECK(surcharge>=0),version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS fare_quotes(id TEXT PRIMARY KEY,route_id TEXT NOT NULL REFERENCES routes(id),pickup_at INTEGER NOT NULL,origin TEXT NOT NULL,destination TEXT NOT NULL,base_fare INTEGER NOT NULL,surcharge INTEGER NOT NULL,total INTEGER NOT NULL,rule_label TEXT NOT NULL,rule_version INTEGER NOT NULL,expires_at INTEGER NOT NULL,intent_id TEXT UNIQUE);`);
  for (const [table, column, type] of [
    ['booking_intents', 'quote_id', 'TEXT'], ['bookings', 'quote_id', 'TEXT'], ['bookings', 'route_id', 'TEXT'],
    ['bookings', 'pickup_at', 'INTEGER'], ['bookings', 'base_fare', 'INTEGER'], ['bookings', 'surcharge', 'INTEGER']
  ]) if (!(db.prepare(`PRAGMA table_info(${table})`).all() as any[]).some(c => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS one_intent_per_quote ON booking_intents(quote_id) WHERE quote_id IS NOT NULL');
  for (const [id, name] of [['ben-thanh', 'Bến Thành'], ['airport', 'Sân bay Tân Sơn Nhất'], ['mien-dong', 'Bến xe Miền Đông'], ['landmark', 'Landmark 81']]) db.prepare('INSERT OR IGNORE INTO locations(id,name) VALUES(?,?)').run(id, name);
  for (const [id, from, to, fare] of [
    ['ben-thanh-airport', 'ben-thanh', 'airport', 45000], ['airport-ben-thanh', 'airport', 'ben-thanh', 50000],
    ['ben-thanh-mien-dong', 'ben-thanh', 'mien-dong', 35000], ['mien-dong-ben-thanh', 'mien-dong', 'ben-thanh', 35000],
    ['ben-thanh-landmark', 'ben-thanh', 'landmark', 40000], ['landmark-airport', 'landmark', 'airport', 60000]
  ]) db.prepare('INSERT OR IGNORE INTO routes(id,origin_id,destination_id,base_fare) VALUES(?,?,?,?)').run(id, from, to, fare);
  for (const row of [['morning', 'Cao điểm sáng', 420, 540, 15000], ['evening', 'Cao điểm chiều', 1020, 1140, 15000], ['night', 'Ban đêm', 1320, 360, 20000]]) db.prepare('INSERT OR IGNORE INTO fare_rules(id,label,start_minute,end_minute,surcharge) VALUES(?,?,?,?,?)').run(...row);
}
export function routeList(db: Database.Database) {
  return db.prepare(`SELECT r.*,o.name origin,d.name destination FROM routes r JOIN locations o ON o.id=r.origin_id JOIN locations d ON d.id=r.destination_id WHERE r.active=1 AND o.active=1 AND d.active=1 ORDER BY r.rowid`).all() as any[];
}
export function validPickup(pickup: number, clock = now()) {
  // Slots are aligned in Vietnam (UTC+7); seconds must be zero as well.
  return Number.isInteger(pickup) && pickup % 1800 === 0 && pickup >= clock + 1800 && pickup <= clock + 7 * 86400;
}
export function fareAt(db: Database.Database, baseFare: number, pickup: number) {
  const date = new Date((pickup + 7 * 3600) * 1000), minute = date.getUTCHours() * 60 + date.getUTCMinutes();
  const rules = db.prepare('SELECT * FROM fare_rules ORDER BY rowid').all() as any[];
  const rule = rules.find(r => r.start_minute < r.end_minute ? minute >= r.start_minute && minute < r.end_minute : minute >= r.start_minute || minute < r.end_minute);
  return { base_fare: baseFare, surcharge: rule?.surcharge || 0, total: baseFare + (rule?.surcharge || 0), rule_label: rule?.label || 'Giờ thường', rule_version: rule?.version || 1 };
}
export function createQuote(db: Database.Database, routeId: string, pickupText: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\+07:00$/.test(pickupText)) throw new Error('invalid_pickup_time');
  const pickup = Date.parse(pickupText) / 1000;
  if (!validPickup(pickup) || new Date((pickup + 7 * 3600) * 1000).toISOString().slice(0, 19) !== pickupText.slice(0, 19)) throw new Error('invalid_pickup_time');
  const route = routeList(db).find(r => r.id === routeId);
  if (!route) throw new Error('route_unavailable');
  const quote = { id: random(), route_id: route.id, pickup_at: pickup, origin: route.origin, destination: route.destination, ...fareAt(db, route.base_fare, pickup), expires_at: now() + 600 };
  db.prepare('INSERT INTO fare_quotes(id,route_id,pickup_at,origin,destination,base_fare,surcharge,total,rule_label,rule_version,expires_at) VALUES(@id,@route_id,@pickup_at,@origin,@destination,@base_fare,@surcharge,@total,@rule_label,@rule_version,@expires_at)').run(quote);
  return quote;
}
export function checkQuote(db: Database.Database, quote: any) {
  if (!quote) return 'quote_not_found';
  if (quote.expires_at <= now()) return 'quote_expired';
  if (!validPickup(quote.pickup_at)) return 'invalid_pickup_time';
  if (!routeList(db).some(r => r.id === quote.route_id)) return 'route_unavailable';
  return null;
}
