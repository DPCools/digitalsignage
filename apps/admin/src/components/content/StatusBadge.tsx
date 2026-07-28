export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    APPROVED: 'bg-green-500/15 text-green-400',
    PENDING:  'bg-yellow-500/15 text-yellow-400',
    REJECTED: 'bg-red-500/15 text-red-400',
  };
  return (
    <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${map[status] ?? 'bg-gray-700 text-gray-400'}`}>
      {status.charAt(0) + status.slice(1).toLowerCase()}
    </span>
  );
}
