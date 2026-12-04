import { describe, expect, it } from 'vitest';
import { extractPeopleFromHtml } from '../src/integrations/website/team.js';

const TABLE_HTML = [
  '<html><body>',
  '  <table class="team">',
  '    <thead><tr><th>Name</th><th>Role</th><th>Location</th></tr></thead>',
  '    <tbody>',
  '      <tr>',
  '        <td>Jane Doe</td>',
  '        <td>VP of Sales</td>',
  '        <td>New York</td>',
  '        <td><a href="mailto:jane@acme.com">jane@acme.com</a></td>',
  '      </tr>',
  '      <tr>',
  '        <td>John Roe</td>',
  '        <td>Head of Growth</td>',
  '        <td>Austin</td>',
  '      </tr>',
  '    </tbody>',
  '  </table>',
  '</body></html>',
].join('\n');

describe('team table extraction', () => {
  it('reads a table row cell by cell instead of merging the whole row', () => {
    const people = extractPeopleFromHtml(TABLE_HTML, 'https://acme.com/team');
    const names = people.map((p) => p.fullName);
    expect(names).toContain('Jane Doe');
    expect(names).toContain('John Roe');
    // The title is the role cell, not "VP of Sales New York jane@acme.com".
    const jane = people.find((p) => p.fullName === 'Jane Doe');
    expect(jane?.jobTitle).toBe('VP of Sales');
    expect(jane?.email).toBe('jane@acme.com');
    const john = people.find((p) => p.fullName === 'John Roe');
    expect(john?.jobTitle).toBe('Head of Growth');
    expect(john?.email).toBeNull();
  });

  it('does not treat a prose cell as a job title', () => {
    const html = [
      '<html><body><table><tbody>',
      '<tr><td>Jane Doe</td><td>Leading the worldwide revenue organisation across every region and team</td></tr>',
      '</tbody></table></body></html>',
    ].join('\n');
    const people = extractPeopleFromHtml(html, 'https://acme.com/team');
    expect(people.length).toBe(0);
  });

  it('keeps a title cell that is short enough to be a role', () => {
    const html = [
      '<html><body><table><tbody>',
      '<tr><td>Jane Doe</td><td>Director of Demand Generation</td></tr>',
      '</tbody></table></body></html>',
    ].join('\n');
    const people = extractPeopleFromHtml(html, 'https://acme.com/team');
    expect(people.length).toBe(1);
    expect(people[0]?.jobTitle).toBe('Director of Demand Generation');
  });
});
