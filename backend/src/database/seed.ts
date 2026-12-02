import { listIcps, createIcp } from '../modules/icp/icp.service.js';

const existing = listIcps();
if (existing.length > 0) {
  process.stdout.write('Seed skipped: ' + existing.length + ' ICP profile(s) already exist.\n');
  process.exit(0);
}

const icp = createIcp({
  name: 'B2B SaaS - United States (20-200 employees)',
  description: 'Default example ICP from the OpenGTM project brief.',
  industry: 'B2B SaaS',
  subIndustry: 'Software as a service',
  country: 'United States',
  employeeMin: 20,
  employeeMax: 200,
  technologies: ['HubSpot', 'Salesforce', 'React', 'Google Analytics', 'Segment'],
  keywords: ['saas', 'b2b software', 'subscription software'],
  excludedIndustries: ['marketing agency', 'consulting'],
  excludedCompanyTypes: ['consulting company', 'marketing agency'],
  targetJobTitles: ['Founder', 'Co-Founder', 'CEO', 'VP of Sales', 'Head of Growth', 'Head of Revenue Operations', 'CRO'],
  seniorityLevels: ['c_suite', 'founder', 'vp', 'director'],
  departments: ['sales', 'revenue', 'growth', 'operations'],
  decisionMakerTypes: ['economic_buyer', 'champion'],
  excludedJobTitles: ['intern', 'student'],
  buyingSignals: ['recently_raised_funding', 'hiring_sales_team', 'hiring_revops', 'new_executive'],
});

process.stdout.write('Seeded ICP profile: ' + icp.id + '\n');
process.exit(0);
