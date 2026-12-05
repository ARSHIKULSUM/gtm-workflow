import { searchYcCompanies } from '../src/integrations/ycombinator/ycombinator.js';

const criteria = {
  industry: 'Software',
  subIndustry: 'SaaS',
  country: 'United States',
  employeeMin: 5,
  employeeMax: 200,
  keywords: ['saas', 'b2b software', 'go-to-market', 'revenue operations', 'sales team'],
};

const started = Date.now();
const results = await searchYcCompanies(criteria, 1000);
console.log('matched', results.length, 'in', Date.now() - started, 'ms');
const hiring = results.filter((company) => (company.raw as { isHiring?: boolean }).isHiring);
console.log('of which hiring:', hiring.length);
const withCity = results.filter((company) => company.city);
console.log('with a city:', withCity.length, '| with a state:', results.filter((company) => company.state).length);
const saas = results.filter((company) => company.subIndustry === 'SaaS');
console.log('named SaaS by the source:', saas.length);
console.log(JSON.stringify(results.slice(0, 12).map((company) => ({
  name: company.name,
  domain: company.domain,
  employees: company.employeeCount,
  industry: company.industry,
  subIndustry: company.subIndustry,
  city: company.city,
  state: company.state,
  status: company.companyStatus,
  notes: company.notes,
  hiring: (company.raw as { isHiring?: boolean }).isHiring,
})), null, 1));
