import { describe, expect, it } from 'vitest';
import { extractPeopleFromHtml, seniorityFromTitle, departmentFromTitle } from '../src/integrations/website/team.js';

const TEAM_HTML = [
  '<html><body>',
  '  <section class="team">',
  '    <div class="team-member">',
  '      <h3 class="name">Jane Doe</h3>',
  '      <p class="title">Co-Founder &amp; CEO</p>',
  '      <a href="mailto:jane@acme.com">email</a>',
  '    </div>',
  '    <div class="team-member">',
  '      <h3 class="name">John Roe</h3>',
  '      <p class="title">VP of Sales</p>',
  '    </div>',
  '  </section>',
'</body></html>',
].join('\n');

const NOISY_HTML = [
  '<html><body>',
  '  <div class="milestone">',
  '    <h3>2021: Breakthrough Year</h3>',
  '    <p class="title">Series C: $140M funding at $1.2B valuation Acquisition of Qentinel for Robotic Testing</p>',
  '  </div>',
  '  <div class="person">',
  '    <h3 class="name">Nathan Woo</h3>',
  '    <p class="title">Founder &middot; Los Angeles</p>',
  '  </div>',
'</body></html>',
].join('\n');

describe('team page extraction', () => {
  it('extracts people with their titles', () => {
    const people = extractPeopleFromHtml(TEAM_HTML, 'https://acme.com/team');
    const names = people.map((p) => p.fullName);
    expect(names).toContain('Jane Doe');
    expect(names).toContain('John Roe');
    const jane = people.find((p) => p.fullName === 'Jane Doe');
    expect(jane?.jobTitle).toContain('Co-Founder');
    expect(jane?.email).toBe('jane@acme.com');
  });

  it('maps titles to seniority and department', () => {
    expect(seniorityFromTitle('Co-Founder & CEO')).toBe('founder');
    expect(seniorityFromTitle('VP of Sales')).toBe('vp');
    expect(seniorityFromTitle('Head of Growth')).toBe('director');
    expect(departmentFromTitle('VP of Sales')).toBe('sales');
  });

  it('knows an abbreviated chief role', () => {
    // "CEO of ABBYY Group" carries no "chief", so it would have no level.
    expect(seniorityFromTitle('CEO of ABBYY Group')).toBe('c_suite');
    expect(seniorityFromTitle('CTO')).toBe('c_suite');
    expect(seniorityFromTitle('Chief Technology Officer')).toBe('c_suite');
    expect(seniorityFromTitle('Sales Manager')).toBe('manager');
  });

  it('returns nothing for a page without people', () => {
    const people = extractPeopleFromHtml('<html><body><p>We sell software.</p></body></html>', 'https://acme.com/about');
    expect(people.length).toBe(0);
  });

  it('rejects timeline entries and cleans trailing prose from titles', () => {
    const people = extractPeopleFromHtml(NOISY_HTML, 'https://acme.com/about');
    const names = people.map((p) => p.fullName);
    expect(names).not.toContain('2021: Breakthrough Year');
    const nathan = people.find((p) => p.fullName === 'Nathan Woo');
    expect(nathan?.jobTitle).toBe('Founder');
  });
});
