'use client';

const EXPORTS = [
  { href: '/api/export/companies.csv', label: 'All companies', description: 'Every discovered company with ICP score and enrichment status.' },
  { href: '/api/export/contacts.csv', label: 'All contacts', description: 'Every contact with email status, phone and qualification.' },
  { href: '/api/export/qualified-contacts.csv', label: 'Qualified contacts only', description: 'Contacts scoring 80 or higher against the ICP.' },
  { href: '/api/export/verified-email-contacts.csv', label: 'Verified email contacts only', description: 'Contacts whose email passed provider or MX verification.' },
];

export default function ExportPage() {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-ink-900">Export</h1>
        <p className="mt-1 text-sm text-ink-500">CSV exports generated directly from the local SQLite database.</p>
      </div>
      <div className="card">
        <div className="card-header"><h2 className="card-title">Available exports</h2></div>
        <ul className="divide-y divide-ink-100">
          {EXPORTS.map((item) => (
            <li key={item.href} className="flex items-center justify-between gap-4 px-5 py-4">
              <div>
                <p className="text-sm font-medium text-ink-900">{item.label}</p>
                <p className="mt-0.5 text-xs text-ink-500">{item.description}</p>
              </div>
              <a href={item.href} className="btn-secondary" download>
                Download CSV
              </a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
