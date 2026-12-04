import type { Metadata } from 'next';
import './globals.css';
import Layout from '../components/Layout';

export const metadata: Metadata = {
  title: 'OpenGTM - Lead Intelligence',
  description: 'AI-powered GTM intelligence: discovery, enrichment, verification and ICP qualification.',
};

/**
 * The pages are rendered per request, never served from a prerendered copy.
 *
 * A prerendered page is cached with a stale window, and after a deployment
 * the cached copy still points at the chunk files of the build it was made
 * from. Those files are gone in the new deployment, so the browser gets a
 * 404 for a chunk, the import fails, and the whole page dies with
 * "Application error: a client-side exception has occurred" - for a reason
 * that has nothing to do with the code the user is looking at.
 *
 * Every page of this dashboard loads its data from the API in the browser
 * anyway, so a prerendered copy of the shell buys nothing.
 */
export const dynamic = 'force-dynamic';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Layout>{children}</Layout>
      </body>
    </html>
  );
}
