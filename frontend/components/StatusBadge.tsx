const TONES: Record<string, string> = {
  qualified: 'bg-green-50 text-green-700 ring-green-200',
  verified: 'bg-green-50 text-green-700 ring-green-200',
  provider_verified: 'bg-green-50 text-green-700 ring-green-200',
  found_publicly: 'bg-green-50 text-green-700 ring-green-200',
  mx_valid: 'bg-green-50 text-green-700 ring-green-200',
  enriched: 'bg-green-50 text-green-700 ring-green-200',
  completed: 'bg-green-50 text-green-700 ring-green-200',
  valid: 'bg-green-50 text-green-700 ring-green-200',

  needs_review: 'bg-amber-50 text-amber-800 ring-amber-200',
  partially_verified: 'bg-amber-50 text-amber-800 ring-amber-200',
  partially_enriched: 'bg-amber-50 text-amber-800 ring-amber-200',
  requires_review: 'bg-amber-50 text-amber-800 ring-amber-200',
  predicted: 'bg-amber-50 text-amber-800 ring-amber-200',
  pending: 'bg-ink-100 text-ink-600 ring-ink-200',
  processing: 'bg-ink-100 text-ink-600 ring-ink-200',

  not_qualified: 'bg-red-50 text-red-700 ring-red-200',
  invalid: 'bg-red-50 text-red-700 ring-red-200',
  failed: 'bg-red-50 text-red-700 ring-red-200',
  conflicting: 'bg-red-50 text-red-700 ring-red-200',
  merged: 'bg-red-50 text-red-700 ring-red-200',

  unverified: 'bg-ink-100 text-ink-600 ring-ink-200',
  unknown: 'bg-ink-100 text-ink-600 ring-ink-200',
  discovered: 'bg-ink-100 text-ink-600 ring-ink-200',
  needs_enrichment: 'bg-ink-100 text-ink-600 ring-ink-200',
  missing: 'bg-ink-100 text-ink-600 ring-ink-200',
  stale: 'bg-ink-100 text-ink-600 ring-ink-200',
};

export default function StatusBadge({ status, label }: { status: string | null | undefined; label?: string }) {
  if (!status) return <span className="text-ink-400">-</span>;
  const tone = TONES[status] ?? 'bg-ink-100 text-ink-600 ring-ink-200';
  return (
    <span className={'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ' + tone}>
      {label ?? status.replace(/_/g, ' ')}
    </span>
  );
}
