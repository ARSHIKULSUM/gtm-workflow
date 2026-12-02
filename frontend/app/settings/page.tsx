'use client';

import { useEffect, useState } from 'react';
import { apiGet } from '../../lib/api';
import type { ApifyRun, ApifyStatus } from '../../lib/types';

interface Settings {
  qualificationWeights: Record<string, number>;
  thresholds: { qualified: number; review: number };
  crawl: { maxPages: number; delayMs: number; respectRobotsTxt: boolean };
  providers: Record<string, boolean>;
}

const KEY_FOR: Record<string, string> = {
  minimax: 'MINIMAX_API_KEY',
  apollo: 'APOLLO_API_KEY',
  hunter: 'HUNTER_API_KEY',
  tavily: 'TAVILY_API_KEY',
  exa: 'EXA_API_KEY',
  firecrawl: 'FIRECRAWL_API_KEY',
  opencorporates: 'OPENCORPORATES_API_KEY',
  apify: 'APIFY_TOKEN',
  google_maps_apify: 'APIFY_TOKEN',
  linkedin_apify: 'APIFY_TOKEN + APIFY_LINKEDIN_ENABLED',
};

function usd(value: number | null | undefined): string {
  if (value === null || value === undefined) return '-';
  return '$' + value.toFixed(4);
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [apify, setApify] = useState<ApifyStatus | null>(null);
  const [apifyRuns, setApifyRuns] = useState<ApifyRun[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<Settings>('/api/settings')
      .then(setSettings)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
    apiGet<ApifyStatus>('/api/apify/status')
      .then(setApify)
      .catch(() => setApify(null));
    apiGet<{ runs: ApifyRun[] }>('/api/apify/runs?limit=10')
      .then((data) => setApifyRuns(data.runs))
      .catch(() => setApifyRuns([]));
  }, []);

  if (error) {
    return <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>;
  }
  if (!settings) {
    return <div className="card p-8 text-center text-sm text-ink-400">Loading settings...</div>;
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-ink-900">Settings</h1>
        <p className="mt-1 text-sm text-ink-500">Provider availability, qualification weights and crawl policy. Values come from backend/.env.</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <div className="card-header"><h2 className="card-title">Integrations</h2></div>
          <table className="table">
            <thead><tr><th>Provider</th><th>Status</th><th>Needs</th></tr></thead>
            <tbody>
              {Object.entries(settings.providers).map(([name, active]) => (
                <tr key={name}>
                  <td className="text-xs font-medium text-ink-800">{name}</td>
                  <td>
                    <span className={'inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ' +
                      (active ? 'bg-green-50 text-green-700 ring-green-200' : 'bg-ink-100 text-ink-600 ring-ink-200')}>
                      {active ? 'active' : 'not configured'}
                    </span>
                  </td>
                  <td className="text-xs text-ink-500">
                    {KEY_FOR[name] ?? 'no credentials required'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-5 py-4 text-xs text-ink-400">
            Providers without credentials are skipped automatically. The pipeline continues with the remaining sources.
          </p>
        </div>

        <div className="card">
          <div className="card-header"><h2 className="card-title">Qualification weights</h2></div>
          <table className="table">
            <thead><tr><th>Criterion</th><th>Weight</th></tr></thead>
            <tbody>
              {Object.entries(settings.qualificationWeights).map(([key, value]) => (
                <tr key={key}>
                  <td className="text-xs text-ink-700">{key}</td>
                  <td className="text-xs tabular-nums text-ink-900">{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="border-t border-ink-100 px-5 py-4 text-xs text-ink-500">
            <p>Qualified at {settings.thresholds.qualified}+, needs review at {settings.thresholds.review}+, below that not qualified.</p>
            <p className="mt-1">Per-ICP overrides are edited on the ICP profile itself.</p>
          </div>
        </div>

        <div className="card">
          <div className="card-header"><h2 className="card-title">Crawl policy</h2></div>
          <dl className="space-y-2 px-5 py-4 text-sm">
            {[['Max pages per company', settings.crawl.maxPages], ['Delay between requests (ms)', settings.crawl.delayMs], ['Respect robots.txt', settings.crawl.respectRobotsTxt ? 'enabled' : 'disabled']].map(([label, value]) => (
              <div key={String(label)} className="flex justify-between gap-4">
                <dt className="text-ink-500">{label}</dt>
                <dd className="text-ink-800">{String(value)}</dd>
              </div>
            ))}
          </dl>
          <p className="px-5 pb-4 text-xs text-ink-400">
            Only public pages are fetched, with a page limit, request timeout, rate limiting and caching.
          </p>
        </div>

        <div className="card">
          <div className="card-header"><h2 className="card-title">Configuration file</h2></div>
          <div className="px-5 py-4 text-sm text-ink-600">
            <p>Environment variables live in <code className="rounded bg-ink-100 px-1 py-0.5 text-xs">backend/.env</code>.</p>
            <p className="mt-1 text-xs text-ink-400">
              Copy backend/.env.example, add only the keys you have, and restart the API. Secrets are never sent to the browser.
            </p>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Apify (optional, paid per event)</h2>
        </div>
        {!apify || !apify.configured ? (
          <div className="px-5 py-4 text-sm text-ink-500">
            <p>
              The two Apify Actors are disabled. Add <code className="rounded bg-ink-100 px-1 py-0.5 text-xs">APIFY_TOKEN</code> to
              <code className="rounded bg-ink-100 px-1 py-0.5 text-xs"> backend/.env</code> and restart the API to enable them.
            </p>
            <p className="mt-2 text-xs text-ink-400">
              The Actors are never used automatically. Every run has to be requested explicitly and is paid from the free credit only.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 px-5 py-4 lg:grid-cols-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-500">Budget</h3>
              <dl className="mt-2 space-y-1.5 text-sm">
                {[
                  ['Hard ceiling', usd(apify.budget.limitUsd)],
                  ['Spent', usd(apify.budget.spentUsd)],
                  ['Reserved for running jobs', usd(apify.budget.reservedUsd)],
                  ['Remaining', usd(apify.budget.remainingUsd)],
                  ['Platform credit reported by Apify', apify.platformCredit ? usd(apify.platformCredit.remainingUsd) + ' left' : 'not reported'],
                ].map(([label, value]) => (
                  <div key={String(label)} className="flex justify-between gap-4">
                    <dt className="text-ink-500">{label}</dt>
                    <dd className="tabular-nums text-ink-900">{value}</dd>
                  </div>
                ))}
              </dl>
              <dl className="mt-3 space-y-1.5 text-sm">
                {[
                  ['Max places per run', apify.limits.maxPlacesPerRun],
                  ['Max profiles per run', apify.limits.maxProfilesPerRun],
                  ['Max charge per run', usd(apify.limits.maxRunChargeUsd)],
                ].map(([label, value]) => (
                  <div key={String(label)} className="flex justify-between gap-4">
                    <dt className="text-ink-500">{label}</dt>
                    <dd className="tabular-nums text-ink-900">{value}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3 text-xs text-ink-400">{apify.note}</p>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-500">Actors</h3>
              <table className="table mt-2">
                <thead><tr><th>Source</th><th>Actor</th><th>Price</th><th>Status</th></tr></thead>
                <tbody>
                  {apify.actors.map((actor) => (
                    <tr key={actor.id}>
                      <td className="text-xs font-medium text-ink-800">{actor.id}</td>
                      <td className="text-xs text-ink-600">{actor.actor}</td>
                      <td className="text-xs text-ink-600">{actor.priceNote}</td>
                      <td>
                        <span className={'inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ' +
                          (actor.enabled ? 'bg-green-50 text-green-700 ring-green-200' : 'bg-ink-100 text-ink-600 ring-ink-200')}>
                          {actor.enabled ? 'enabled' : 'opt-in required'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-xs text-ink-400">
                LinkedIn data is personal data. It is only used when an operator enables it, it is requested explicitly per run and
                every value keeps the <code className="rounded bg-ink-100 px-1 py-0.5">linkedin_apify</code> source id.
              </p>
            </div>
          </div>
        )}

        {apifyRuns.length ? (
          <div className="border-t border-ink-100">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Started</th><th>Provider</th><th>Purpose</th><th>Status</th><th>Units</th><th>Estimated</th><th>Charged</th></tr>
                </thead>
                <tbody>
                  {apifyRuns.map((run) => (
                    <tr key={run.id}>
                      <td className="text-xs text-ink-600">{new Date(run.createdAt).toLocaleString()}</td>
                      <td className="text-xs font-medium text-ink-800">{run.provider}</td>
                      <td className="text-xs text-ink-600">{run.purpose}</td>
                      <td className="text-xs text-ink-600">{run.status}</td>
                      <td className="text-xs tabular-nums text-ink-700">{run.actualUnits ?? run.estimatedUnits} {run.unit}</td>
                      <td className="text-xs tabular-nums text-ink-700">{usd(run.estimatedCostUsd)}</td>
                      <td className="text-xs tabular-nums text-ink-700">{usd(run.actualCostUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
