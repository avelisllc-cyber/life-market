import DisputeCenter from './dispute-center';

export default async function DisputesPage({
  searchParams,
}: {
  searchParams: Promise<{ bookingId?: string | string[] }>;
}) {
  const query = await searchParams;
  const bookingId = Array.isArray(query.bookingId) ? query.bookingId[0] : query.bookingId;
  return <DisputeCenter initialBookingId={bookingId ?? ''} />;
}
