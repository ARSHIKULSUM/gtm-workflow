import { readFileSync } from 'node:fs';
import { classifySaaS } from '../src/modules/classification/saas.js';

const raw = JSON.parse(readFileSync('/workspace/output/hiring/companies-now.json', 'utf8'));
const companies = (raw.companies ?? raw) as Record<string, unknown>[];

const counts: Record<string, number> = { confirmed: 0, likely: 0, needs_review: 0, not_saas: 0 };
let software = 0;
let saas = 0;
const samples: Record<string, unknown[]> = { confirmed: [], likely: [], needs_review: [], not_saas: [] };
for (const company of companies) {
  const verdict = classifySaaS(company as never);
  counts[verdict.confidence] += 1;
  if (verdict.sellsSoftware) software += 1;
  if (verdict.isSaas) saas += 1;
  if (samples[verdict.confidence].length < 4) {
    samples[verdict.confidence].push({
      name: company.name,
      reason: verdict.reason,
      industry: company.industry,
      subIndustry: company.subIndustry,
    });
  }
}
console.log('companies', companies.length);
console.log('counts', counts);
console.log('sells software', software);
console.log('saas (confirmed + likely)', saas);
for (const key of Object.keys(samples)) {
  console.log('--- ' + key);
  for (const row of samples[key]) console.log('   ', JSON.stringify(row));
}
