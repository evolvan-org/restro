/**
 * Link to a table's order screen. `start` asks the screen to open the order for the booking at
 * once (REST-160); links that only view the order (notifications, Back, billing) leave it out.
 */
export function tableOrderHref(
  tableId: string,
  options: { reservationId?: string | null; start?: boolean } = {},
): string {
  const params = new URLSearchParams();
  if (options.reservationId) params.set('reservationId', options.reservationId);
  if (options.start) params.set('start', '1');
  const query = params.toString();
  return `/orders/tables/${tableId}${query ? `?${query}` : ''}`;
}
