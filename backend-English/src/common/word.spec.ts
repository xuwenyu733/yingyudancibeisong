import { pepWords } from '../data/pep-catalog';
import { WORDS } from '../data/seed';
import { gradedUsage, publishedPronunciation, toPublicWord } from './word';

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

  it('serves the built-in practice words and examples as complete offline recordings', () => {
    expect(WORDS).toHaveLength(254);
    for (const word of WORDS) {
      const item = toPublicWord(word);
      for (const clip of [item.audioUrl, item.exampleAudioUrl]) {
        expect(clip).toMatch(/^pronunciation\/[a-f0-9]{24}\.mp3$/);
        expect(publishedPronunciation(clip!.slice('pronunciation/'.length, -4))).toBe(true);
      }
    }
    const read = WORDS.find(item => item.spelling === 'read')!;
    const original = toPublicWord(read);
    const present = pepWords.find(item => item.spelling === 'read' && item.phonetic === '/riːd/')!;
    expect(original.audioUrl).toEqual(toPublicWord(present).audioUrl);
    expect(toPublicWord({ ...read, example:'My own example.' }).exampleAudioUrl).toBeUndefined();
    expect(toPublicWord({ ...read, meaning:'读了' }).audioUrl).not.toBe(original.audioUrl);
    expect(toPublicWord({ ...read, spelling:'red' }).exampleAudioUrl).toBeUndefined();
    expect(toPublicWord({ ...read, id:'class-only' }).exampleAudioUrl).toBeUndefined();
  });

  it('explains the difference between two school targets without changing the original definition', () => {
    const flag = pepWords.find(word => word.spelling === 'raise' && word.meaning === '升起')!;
    const sun = pepWords.find(word => word.spelling === 'rise' && word.meaning === '升起')!;
    const flagWord = toPublicWord(flag);
    expect(flagWord.meaning).toEqual('升起');
    expect(flagWord.usageCue).toContain('旗子');
    expect(flagWord.usageContrasts).toHaveLength(1);
    expect(flagWord.usageContrasts?.[0]?.spelling).toEqual('rise');
    expect(flagWord.usageContrasts?.[0]?.cue).toContain('太阳');
    expect(toPublicWord(sun).usageCue).toContain('太阳');
    expect(toPublicWord({ ...flag, example: 'An edited sentence.' }).usageCue).toBeUndefined();
    expect(toPublicWord({ ...sun, id: 'teacher' }).usageContrasts).toBeUndefined();
  });

  it('keeps closely overlapping classroom glosses separate before and after a written answer',()=>{
    for(const [s,m,rival] of [
      ['look after','照看','take care of'], ['depend on','依靠……','depend'],
      ['disappoint','使……失望（动词）','let down'], ['factory','工厂','plant'],
      ['say','说','speak'],['measure','测量','measurement'],
    ]){
      const match=pepWords.find(w=>w.spelling===s&&w.meaning===m)!;
      const target=toPublicWord(match);
      expect(target.usageCue).toMatch(/\p{Script=Han}/u);
      expect(target.usageContrasts?.some(row=>row.spelling===rival)).toBe(true);
      const graded=gradedUsage(target,rival);
      expect(graded).toHaveProperty('answerCue',expect.stringMatching(/\p{Script=Han}/u));
      expect(graded).not.toHaveProperty('answerCue',target.usageCue);
      expect(gradedUsage({...target,usageCue:'老师调整过的线索'},rival)).not.toHaveProperty('answerCue');
      expect(toPublicWord({...match,example:'My own classroom sentence.'}).usageCue).toBeUndefined();
      expect(toPublicWord({...match,id:'independent-word'}).usageContrasts).toBeUndefined();
    }
  });
  it('links the actual words in the example to the exact lesson and excludes other edits', () => {
    const words = pepWords.map(toPublicWord);
    const changed = words.filter(word => !word.example.toLowerCase().includes(word.spelling.toLowerCase()));
    expect(changed).toHaveLength(61);
    expect(changed.filter(w => !w.exampleForm?.note || !w.example.includes(w.exampleForm.phrase))).toEqual([]);
    const source = pepWords.find(w => w.spelling === "try one's best")!;
    const card = toPublicWord(source);
    expect(card.exampleForm?.phrase).toBe('try my best');
    expect(card.exampleForm?.note).toContain('my');
    expect(toPublicWord({ ...source, example: 'Always try your best.' }).exampleForm).toBeUndefined();
    expect(toPublicWord({ ...source, id: 'mine', example: card.example }).exampleForm).toBeUndefined();
    expect(toPublicWord({ ...source, meaning: '另一个意思' }).exampleForm).toBeUndefined();
  });

  it('shows clip-specific readings for eight names without overwriting the teacher or database', () => {
    const words = pepWords.map(toPublicWord);
    expect(words.filter(w => !w.phonetic && /^[a-z]+$/i.test(w.spelling))).toEqual([]);
    expect(words.filter(w => w.recordingPhonetic).map(w => w.spelling).sort()).toEqual(
      ['Dickon','Holi','Kaito','Kukulkan','Malee','Phuket','Turpan','WildAid']);
    const source = pepWords.find(w => w.spelling === 'Holi')!;
    expect(source.phonetic).toBe('');
    expect(toPublicWord(source).phonetic).toBe('/ˈhoʊli/');
    const teacher = toPublicWord({ ...source, phonetic: '保留老师的版本' });
    expect(teacher.phonetic).toBe('保留老师的版本');
    expect(teacher.recordingPhonetic).toBeUndefined();
    expect(toPublicWord({ ...source, id: 'mine' }).phonetic).toBe('');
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
