'use client';

import { splitCsv } from '../lib/api';
import type { IcpProfile } from '../lib/types';

export const BUYING_SIGNALS = [
  'recently_raised_funding', 'hiring_sales_team', 'hiring_marketing_team', 'hiring_revops',
  'entering_new_markets', 'launching_products', 'expanding_teams', 'implementing_crm',
  'recently_appointed_executive',
];

export interface IcpFormState {
  name: string;
  description: string;
  industry: string;
  subIndustry: string;
  country: string;
  state: string;
  city: string;
  employeeMin: string;
  employeeMax: string;
  revenueMin: string;
  revenueMax: string;
  companyStage: string;
  fundingStage: string;
  matchMode: string;
  matchThreshold: string;
  fundingStageMode: string;
  businessModel: string;
  technologies: string;
  keywords: string;
  excludedIndustries: string;
  excludedCompanyTypes: string;
  targetJobTitles: string;
  seniorityLevels: string;
  departments: string;
  decisionMakerTypes: string;
  contactLocation: string;
  excludedJobTitles: string;
  buyingSignals: string[];
}

export const EMPTY_FORM: IcpFormState = {
  name: '',
  description: '',
  industry: '',
  subIndustry: '',
  country: '',
  state: '',
  city: '',
  employeeMin: '',
  employeeMax: '',
  revenueMin: '',
  revenueMax: '',
  companyStage: '',
  fundingStage: '',
  matchMode: 'scored',
  matchThreshold: '70',
  fundingStageMode: 'or_later',
  businessModel: '',
  technologies: '',
  keywords: '',
  excludedIndustries: '',
  excludedCompanyTypes: '',
  targetJobTitles: '',
  seniorityLevels: '',
  departments: '',
  decisionMakerTypes: '',
  contactLocation: '',
  excludedJobTitles: '',
  buyingSignals: [],
};

/** The list fields are one text field in the form, and arrays everywhere else. */
function toText(value: string[] | null | undefined): string {
  return (value ?? []).join(', ');
}

function toNumberText(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : String(value);
}

/** A stored profile as the form shows it. */
export function formFromIcp(icp: IcpProfile): IcpFormState {
  return {
    name: icp.name ?? '',
    description: icp.description ?? '',
    industry: icp.industry ?? '',
    subIndustry: icp.subIndustry ?? '',
    country: icp.country ?? '',
    state: icp.state ?? '',
    city: icp.city ?? '',
    employeeMin: toNumberText(icp.employeeMin),
    employeeMax: toNumberText(icp.employeeMax),
    revenueMin: toNumberText(icp.revenueMin),
    revenueMax: toNumberText(icp.revenueMax),
    companyStage: icp.companyStage ?? '',
    fundingStage: icp.fundingStage ?? '',
    matchMode: icp.matchMode ?? 'scored',
    matchThreshold: String(icp.matchThreshold ?? 70),
    fundingStageMode: icp.fundingStageMode ?? 'or_later',
    businessModel: icp.businessModel ?? '',
    technologies: toText(icp.technologies),
    keywords: toText(icp.keywords),
    excludedIndustries: toText(icp.excludedIndustries),
    excludedCompanyTypes: toText(icp.excludedCompanyTypes),
    targetJobTitles: toText(icp.targetJobTitles),
    seniorityLevels: toText(icp.seniorityLevels),
    departments: toText(icp.departments),
    decisionMakerTypes: toText(icp.decisionMakerTypes),
    contactLocation: icp.contactLocation ?? '',
    excludedJobTitles: toText(icp.excludedJobTitles),
    buyingSignals: icp.buyingSignals ?? [],
  };
}

/** The body the API expects, for a create and for an update. */
export function payloadFromForm(form: IcpFormState): Record<string, unknown> {
  const numeric = (value: string): number | null => (value.trim() === '' ? null : Number(value));
  const text = (value: string): string | null => (value.trim() === '' ? null : value.trim());
  return {
    name: form.name.trim(),
    description: text(form.description),
    industry: text(form.industry),
    subIndustry: text(form.subIndustry),
    country: text(form.country),
    state: text(form.state),
    city: text(form.city),
    employeeMin: numeric(form.employeeMin),
    employeeMax: numeric(form.employeeMax),
    revenueMin: numeric(form.revenueMin),
    revenueMax: numeric(form.revenueMax),
    companyStage: text(form.companyStage),
    fundingStage: text(form.fundingStage),
    matchMode: form.matchMode === 'strict' ? 'strict' : 'scored',
    matchThreshold: numeric(form.matchThreshold) ?? 70,
    fundingStageMode: form.fundingStageMode === 'exact' ? 'exact' : 'or_later',
    businessModel: text(form.businessModel),
    technologies: splitCsv(form.technologies),
    keywords: splitCsv(form.keywords),
    excludedIndustries: splitCsv(form.excludedIndustries),
    excludedCompanyTypes: splitCsv(form.excludedCompanyTypes),
    targetJobTitles: splitCsv(form.targetJobTitles),
    seniorityLevels: splitCsv(form.seniorityLevels),
    departments: splitCsv(form.departments),
    decisionMakerTypes: splitCsv(form.decisionMakerTypes),
    contactLocation: text(form.contactLocation),
    excludedJobTitles: splitCsv(form.excludedJobTitles),
    buyingSignals: form.buyingSignals,
  };
}

/** The fields of the ICP form, shared by the create form and the edit page. */
export function IcpFormFields({
  form,
  onChange,
}: {
  form: IcpFormState;
  onChange: (key: keyof IcpFormState, value: string | string[]) => void;
}) {
  const field = (
    key: keyof IcpFormState,
    label: string,
    placeholder: string,
    type: string = 'text',
  ): React.ReactNode => (
    <div>
      <label className="label">{label}</label>
      <input
        className="input"
        type={type}
        placeholder={placeholder}
        value={String(form[key])}
        onChange={(event) => onChange(key, event.target.value)}
      />
    </div>
  );

  return (
    <>
      <div className="grid gap-4 md:grid-cols-3">
        {field('name', 'Profile name', 'B2B SaaS - United States')}
        {field('industry', 'Industry', 'B2B SaaS')}
        {field('subIndustry', 'Sub-industry', 'Software as a service')}
        {field('country', 'Country', 'United States')}
        {field('state', 'State or region', 'California')}
        {field('city', 'City', 'San Francisco')}
        {field('employeeMin', 'Employees (min)', '20', 'number')}
        {field('employeeMax', 'Employees (max)', '200', 'number')}
        {field('revenueMin', 'Revenue (min, USD)', '1000000', 'number')}
        {field('revenueMax', 'Revenue (max, USD)', '50000000', 'number')}
        {field('companyStage', 'Company stage', 'growth')}
        {field('fundingStage', 'Funding stage', 'Series A')}
        {field('businessModel', 'Business model', 'B2B subscription')}
        {field('contactLocation', 'Contact location', 'United States')}
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div>
          <label className="label">How a company is matched</label>
          <select
            className="input"
            value={form.matchMode}
            onChange={(event) => onChange('matchMode', event.target.value)}
          >
            <option value="scored">No criterion failed, score reaches the line</option>
            <option value="strict">Every criterion has to pass</option>
          </select>
        </div>
        {field('matchThreshold', 'Match score (min)', '70', 'number')}
        <div>
          <label className="label">Funding stage</label>
          <select
            className="input"
            value={form.fundingStageMode}
            onChange={(event) => onChange('fundingStageMode', event.target.value)}
          >
            <option value="or_later">That stage or a later one</option>
            <option value="exact">Exactly that stage</option>
          </select>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {field('technologies', 'Technologies (comma separated)', 'HubSpot, Salesforce, React')}
        {field('keywords', 'Keywords (comma separated)', 'saas, b2b software')}
        {field('excludedIndustries', 'Excluded industries', 'marketing agency, consulting')}
        {field('excludedCompanyTypes', 'Excluded company types', 'consulting company')}
        {field('targetJobTitles', 'Target job titles', 'Founder, CEO, VP of Sales')}
        {field('seniorityLevels', 'Seniority levels', 'c_suite, founder, vp')}
        {field('departments', 'Departments', 'sales, revenue, growth')}
        {field('decisionMakerTypes', 'Decision-maker types', 'economic_buyer')}
        {field('excludedJobTitles', 'Excluded job titles', 'intern')}
      </div>

      <div>
        <label className="label">Buying signal preferences</label>
        <div className="flex flex-wrap gap-2">
          {BUYING_SIGNALS.map((signal) => {
            const active = form.buyingSignals.includes(signal);
            return (
              <button
                key={signal}
                type="button"
                onClick={() =>
                  onChange('buyingSignals', active
                    ? form.buyingSignals.filter((item) => item !== signal)
                    : [...form.buyingSignals, signal])
                }
                className={'rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset ' +
                  (active ? 'bg-ink-900 text-white ring-ink-900' : 'bg-white text-ink-600 ring-ink-300 hover:bg-ink-50')}
              >
                {signal.replace(/_/g, ' ')}
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
