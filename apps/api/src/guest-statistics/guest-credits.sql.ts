import { Prisma } from '@rms/db';

/**
 * The two CTEs every guest figure is built from, so the spend and visit rules live in one place.
 *
 * - `paid`: every PAID bill with its visit and its main guest. The main guest is the reservation
 *   (or walk-in) guest, else the first QR guest to join the table's session.
 * - `credits`: one row per guest per paid bill. The main guest carries the whole bill; other QR
 *   guests at the table get the visit with no spend. Split bills share one `visit_id`.
 */
export function guestCreditsCtes(restaurantId: string): Prisma.Sql {
  return Prisma.sql`
    paid AS (
      SELECT bill.id, bill.order_id, bill.total_amount, bill.paid_at,
        COALESCE(o.reservation_id, o.id) AS visit_id,
        COALESCE(res.guest_id, first_qr.guest_id) AS main_guest_id
      FROM bills bill
      JOIN orders o ON o.id = bill.order_id
      LEFT JOIN reservations res ON res.id = o.reservation_id
      LEFT JOIN LATERAL (
        SELECT qg.guest_id FROM qr_sessions qs
        JOIN qr_guests qg ON qg.session_id = qs.id
        WHERE qs.order_id = o.id
        ORDER BY qg.created_at, qg.id LIMIT 1
      ) first_qr ON res.guest_id IS NULL
      WHERE bill.restaurant_id = ${restaurantId}::uuid AND bill.status = 'PAID'
    ),
    credits AS (
      SELECT main_guest_id AS guest_id, visit_id, total_amount AS amount, paid_at, true AS is_main
      FROM paid WHERE main_guest_id IS NOT NULL
      UNION ALL
      SELECT companion.guest_id, paid.visit_id, 0, paid.paid_at, false
      FROM paid JOIN LATERAL (
        SELECT DISTINCT qg.guest_id FROM qr_sessions qs
        JOIN qr_guests qg ON qg.session_id = qs.id
        WHERE qs.order_id = paid.order_id
      ) companion ON companion.guest_id <> paid.main_guest_id
    )`;
}
