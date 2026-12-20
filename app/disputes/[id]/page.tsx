import DisputeCenter from '../dispute-center';

export default async function DisputeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <DisputeCenter disputeId={id} />;
}
