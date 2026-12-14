import type Database from 'better-sqlite3';

export function migrateBookingIdentity(db:Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS booking_slots(
    user_id TEXT NOT NULL,origin_id TEXT NOT NULL,destination_id TEXT NOT NULL,pickup_at INTEGER NOT NULL,
    booking_id TEXT NOT NULL UNIQUE REFERENCES bookings(id),PRIMARY KEY(user_id,origin_id,destination_id,pickup_at));
    INSERT OR IGNORE INTO booking_slots(user_id,origin_id,destination_id,pickup_at,booking_id)
      SELECT b.user_id,r.origin_id,r.destination_id,b.pickup_at,b.id FROM bookings b JOIN routes r ON r.id=b.route_id
      WHERE b.pickup_at IS NOT NULL
      ORDER BY CASE b.status WHEN 'confirmed' THEN 0 WHEN 'pending_payment' THEN 1 ELSE 2 END,b.rowid;`);
  // Historical duplicates remain intact. The confirmed/earliest record owns the slot.
}
export function existingBooking(db:Database.Database,user:string,quote:any) {
  return db.prepare(`SELECT b.*,j.status job_status,j.detail FROM booking_slots s
    JOIN routes r ON r.id=? AND r.origin_id=s.origin_id AND r.destination_id=s.destination_id
    JOIN bookings b ON b.id=s.booking_id JOIN jobs j ON j.id=b.job_id
    WHERE s.user_id=? AND s.pickup_at=?`).get(quote.route_id,user,quote.pickup_at) as any;
}
export function bookingResult(row:any) {
  const detail=JSON.parse(row.detail);
  return {job:row.job_id,booking:detail.booking,booking_status:row.status,
    status:row.status==='confirmed'?'completed':row.job_status,existing_booking:true,duplicate_reason:'same_account_route_time',steps:[]};
}
export function existingJob(db:Database.Database,user:string,id:string) {
  return db.prepare('SELECT b.*,j.status job_status,j.detail FROM bookings b JOIN jobs j ON j.id=b.job_id WHERE b.user_id=? AND b.job_id=?').get(user,id) as any;
}
export function reserveBooking(db:Database.Database,user:string,quote:any,id:string) {
  const route=db.prepare('SELECT origin_id,destination_id FROM routes WHERE id=?').get(quote.route_id) as any;
  db.prepare('INSERT INTO booking_slots VALUES(?,?,?,?,?)').run(user,route.origin_id,route.destination_id,quote.pickup_at,id);
}
