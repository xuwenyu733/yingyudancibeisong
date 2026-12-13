import { pepWords } from '../data/pep-catalog';
import { toPublicWord } from './word';

describe('locally edited school material', () => {
  it('selects the indexed sense and tense without changing teacher corrections', () => {
    const read = pepWords.filter(item => item.spelling === 'read');
    const current = toPublicWord(read.find(item => item.phonetic === '/riːd/')!);
    const past = toPublicWord(read.find(item => item.phonetic === '/red/')!);
    expect(current.audioUrl).not.toBe(past.audioUrl);
    expect(current.exampleAudioUrl).toMatch(/^pronunciation\/[0-9a-f]{24}\.mp3$/);
    expect(past.exampleAudioUrl).toMatch(/^pronunciation\/[0-9a-f]{24}\.mp3$/);
    expect(current.exampleAudioUrl).not.toBe(past.exampleAudioUrl);
    expect(past.exampleZh).toContain('昨天');
    const source = pepWords.find(item => item.spelling === 'windy')!;
    expect(toPublicWord({ ...source, phonetic: '/ˈwaɪndi/' }).phonetic).toBe('/ˈwɪndi/');
    const edited = toPublicWord({ ...source, phonetic: '自定义读法', example: 'It is windy outside today.' });
    expect(edited.phonetic).toBe('自定义读法');
    expect(edited.exampleZh).toBeUndefined();
    expect(edited.exampleAudioUrl).toBeUndefined();
    const custom = toPublicWord({ ...source, id: 'my-word', example: '', phonetic: '自定义' });
    expect(custom.phonetic).toBe('自定义');
    expect(custom.example).toBe('');
    expect(toPublicWord({ ...source, meaning: '别的词义', example: '' }).exampleZh).toBeUndefined();
  });

  it('explains the difference between two school targets without changing the original definition', () => {
    const flag = pepWords.find(word => word.spelling === 'raise' && word.meaning === '升起')!;
    const sun = pepWords.find(word => word.spelling === 'rise' && word.meaning === '升起')!;
    expect(toPublicWord(flag)).toMatchObject({ meaning: '升起', usageCue: expect.stringContaining('旗子'),
      usageContrasts: [{ spelling: 'rise', cue: expect.stringContaining('太阳') }] });
    expect(toPublicWord(sun).usageCue).toContain('太阳');
    expect(toPublicWord({ ...flag, example: 'An edited sentence.' }).usageCue).toBeUndefined();
    expect(toPublicWord({ ...sun, id: 'teacher' }).usageContrasts).toBeUndefined();
  });

  it('keeps the original unit order while adding context to all published senses', () => {
    const ids = pepWords.map(word => word.id);
    const visible = pepWords.map(toPublicWord);
    expect(visible.map(word => word.id)).toEqual(ids);
    expect(visible.filter(word => !word.example || !word.exampleZh || !word.audioUrl)).toEqual([]);
    const oranges = visible.filter(word => word.spelling === 'orange');
    expect(new Set(oranges.map(word => word.exampleZh)).size).toBeGreaterThan(1);
  });
});
