import { describe, expect, it } from 'vitest';
import { APP_VERSION } from '../../version';
import { firstWindow, RELEASE_NOTES } from '../releaseNotes';

describe('what opens by itself', () => {
  const id = RELEASE_NOTES[0].id;
  it('greets a new user, tells a returning one the news once, then stays quiet', () => {
    expect(firstWindow({ hasWork: false, seenStart: null, seenRelease: null })).toBe('start');
    expect(firstWindow({ hasWork: false, seenStart: '1', seenRelease: id })).toBeNull();
    expect(firstWindow({ hasWork: true, seenStart: null, seenRelease: null })).toBe('news');
    expect(firstWindow({ hasWork: true, seenStart: null, seenRelease: 'older' })).toBe('news');
    expect(firstWindow({ hasWork: true, seenStart: null, seenRelease: id })).toBeNull();
  });
  it('has notes for the running version, newest first, in three languages', () => {
    expect(RELEASE_NOTES[0].version).toBe(APP_VERSION);
    expect(new Set(RELEASE_NOTES.map((r) => r.id)).size).toBe(RELEASE_NOTES.length);
    expect(RELEASE_NOTES.map((r) => r.date)).toEqual(RELEASE_NOTES.map((r) => r.date).sort().reverse());
    for (const c of RELEASE_NOTES.flatMap((r) => r.changes)) {
      expect([...c.title, ...c.detail].every((t) => t.trim())).toBe(true);
      expect(c.title[2] + c.detail[2]).not.toMatch(/[\u0E00-\u0E7F]/);
    }
  });
});
