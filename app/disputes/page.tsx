import { Suspense } from "react";
import DisputeCenter from "./dispute-center";

async function DisputeCenterSlot({
  searchParams,
}: {
  searchParams: Promise<{ bookingId?: string | string[] }>;
}) {
  const query = await searchParams;
  const bookingId = Array.isArray(query.bookingId)
    ? query.bookingId[0]
    : query.bookingId;
  return <DisputeCenter initialBookingId={bookingId ?? ""} />;
}

export default function DisputesPage({
  searchParams,
}: {
  searchParams: Promise<{ bookingId?: string | string[] }>;
}) {
  return (
    <Suspense fallback={null}>
      <DisputeCenterSlot searchParams={searchParams} />
    </Suspense>
  );
}
