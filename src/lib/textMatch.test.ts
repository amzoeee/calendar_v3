import { describe, expect, it } from 'vitest';
import { findMatch, findSnippet } from './textMatch';

describe('findMatch', () => {
  it('splits around the first match, keeping the original case', () => {
    expect(findMatch('Robotics build', 'BUILD')).toEqual({ before: 'Robotics ', match: 'build', after: '' });
  });

  it('is null without a match or a query', () => {
    expect(findMatch('Gym', 'robotics')).toBeNull();
    expect(findMatch('Gym', '')).toBeNull();
  });
});

describe('findSnippet', () => {
  it('leaves a match near the start alone', () => {
    expect(findSnippet('Used the\nrobotics essay', 'robotics')?.before).toBe('Used the ');
  });

  it('cuts long lead-ins at a word', () => {
    const snippet = findSnippet('Finished two drafts and then went back to the robotics essay', 'robotics');
    expect(snippet).toEqual({ before: '…then went back to the ', match: 'robotics', after: ' essay' });
  });
});
