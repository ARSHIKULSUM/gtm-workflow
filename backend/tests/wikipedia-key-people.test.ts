import { describe, expect, it } from 'vitest';
import { parseKeyPeople } from '../src/integrations/wikipedia/wikipedia.js';

describe('key people in an encyclopedia infobox', () => {
  it('reads a plain list of names and roles', () => {
    const people = parseKeyPeople(
      'Jeff Gallino, Founder and CEO, Jonathan Ranger, Chief Customer Officer, Robert Lane, CFO, Ben Miele, Chief Revenue Officer',
    );
    expect(people.map((person) => person.fullName + ' / ' + person.jobTitle)).toEqual([
      'Jeff Gallino / Founder and CEO',
      'Jonathan Ranger / Chief Customer Officer',
      'Robert Lane / CFO',
      'Ben Miele / Chief Revenue Officer',
    ]);
  });

  it('reads a name with the role in brackets', () => {
    const people = parseKeyPeople('Lior Pozin (CEO)');
    expect(people.map((person) => person.fullName + ' / ' + person.jobTitle)).toEqual(['Lior Pozin / CEO']);
  });

  it('reads a list inside a template', () => {
    const people = parseKeyPeople('{{ubl|class=nowrap|Joe Payne (president & CEO)}}');
    expect(people.map((person) => person.fullName + ' / ' + person.jobTitle)).toEqual(['Joe Payne / president & CEO']);
  });

  it('keeps the linked form working', () => {
    const people = parseKeyPeople('[[Ben Miele]] (Chief Revenue Officer)');
    expect(people.map((person) => person.fullName + ' / ' + person.jobTitle)).toEqual(['Ben Miele / Chief Revenue Officer']);
  });

  it('ignores text that is not a person', () => {
    expect(parseKeyPeople('{{plainlist|Software as a service companies}}')).toEqual([]);
    expect(parseKeyPeople(undefined)).toEqual([]);
  });
});
