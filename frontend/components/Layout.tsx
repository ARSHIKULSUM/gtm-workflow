'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const NAV = [
  { href: '/', label: 'Overview' },
  { href: '/icps', label: 'ICP profiles' },
  { href: '/companies', label: 'Companies' },
  { href: '/contacts', label: 'Contacts' },
  { href: '/qualification', label: 'Qualification' },
  { href: '/research', label: 'Research' },
  { href: '/outreach', label: 'Outreach' },
  { href: '/products', label: 'Product' },
  { href: '/jobs', label: 'Jobs' },
  { href: '/export', label: 'Export' },
  { href: '/settings', label: 'Settings' },
];

export default function Layout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="min-h-screen">
      <header className="border-b border-ink-200 bg-white">
        <div className="mx-auto flex max-w-[1400px] items-center justify-between px-6 py-3">
          <Link href="/" className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-ink-900 text-xs font-bold text-white">O</span>
            <span className="text-sm font-semibold tracking-tight text-ink-900">OpenGTM</span>
            <span className="text-xs text-ink-400">Part 1 + Part 2 - GTM intelligence</span>
          </Link>
          <span className="text-xs text-ink-400">GTM engineering workbench</span>
        </div>
      </header>
      <div className="mx-auto flex max-w-[1400px] gap-6 px-6 py-6">
        <nav className="hidden w-52 shrink-0 md:block">
          <ul className="sticky top-6 space-y-1">
            {NAV.map((item) => {
              const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className={
                      'block rounded-md px-3 py-1.5 text-sm ' +
                      (active ? 'bg-ink-900 font-medium text-white' : 'text-ink-600 hover:bg-ink-100')
                    }
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
