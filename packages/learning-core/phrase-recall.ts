type ExampleWord = {
  spelling: string;
  meaning: string;
  example?: string | null;
  exampleZh?: string | null;
  exampleForm?: { phrase?: string; surface?: string; note?: string } | null;
};

export interface PhraseRecall {
  sentence: string;
  pieces: string[];
  order: number[];
  hint: string;
  kind: string;
}

const clean = (text?: string | null) => typeof text === 'string' ? text.trim().replace(/\s+/g, ' ') : '';
const plain = (text: string) => text.toLowerCase().replace(/’/g, "'").replace(/[‐‑]/g, '-').replace(/[.,!?:;]$/, '');
// Never turn punctuation, the apostrophe in I'm, or the hyphen in T-shirt into a tile.
const token = /^(?:[a-zÀ-ÖØ-öø-ÿĀ-ɏ\d]+(?:['’‐‑-][a-zÀ-ÖØ-öø-ÿĀ-ɏ\d]+)*['’]?|(?:[a-z]\.)+[a-z]|\d+[.:]\d+)[.,!?:;]?$/i;

function locate(words: string[], target: string) {
  if (!target) return;
  const parts = target.split(' ').map(plain);
  const start = words.findIndex((_, i) => parts.every((part,j) => words[i+j] === part));
  if (start !== -1) return { start, end: start+parts.length };
  return undefined;
}

const determiner = /^(?:the|a|an|my|your|our|his|its|their|some|every|each|many|much|another|any)$/;
const pointer = /^(?:this|these|those|that|her)$/;
const auxiliary = /^(?:is|are|was|were|do|does|did|can|may|will|should|could|would|shall|might|must|has|have|had)$/;
const pronoun = /^(?:i|we|you|it|he|she|they)$/;
const preposition = /^(?:in|on|for|with|to|by|of|from|into|at|about|near|without|under|over|between|before|after|during|around|through)$/;
const modifier = /^(?:last|next|first|second|third|one|two|three|four|five|six|seven|eight|nine|ten|big|small|little|large|old|new|long|short|red|blue|green|yellow|black|white|favourite|favorite)$/;

function joinCost(left: string, right: string) {
  const a=left.split(' '), b=right.split(' ');
  const before=plain(a[a.length-1]!), after=plain(b[0]!);
  const size=a.length+b.length;
  if (/[.,!?;:]$/.test(left)) return size+30;
  if (determiner.test(before)) return size-18;
  if (pointer.test(before) && !auxiliary.test(after) && !pronoun.test(after) &&
      !determiner.test(after) && !preposition.test(after)) return size-13;
  if (modifier.test(before) && !auxiliary.test(after) && !preposition.test(after) &&
      !determiner.test(after) && !/^(?:and|or|but|today)$/.test(after)) return size-10;
  if (preposition.test(before)) return size-6;
  if (auxiliary.test(before) && pronoun.test(after)) return size-5;
  if (pronoun.test(before) && auxiliary.test(after)) return size-4;
  if (auxiliary.test(after) || preposition.test(after) || determiner.test(after) ||
      /^(?:and|but|or|when|because|if|so)$/.test(after)) return size+9;
  return size;
}

function group(raw: string[], start: number, end: number) {
  // Keep an authored multiword expression intact. For examples whose marked
  // expression *is* the sentence, split the actual words at natural seams.
  const units: string[] = [];
  for (let i=0; i<raw.length;) {
    const next = i===start && end-start < raw.length ? end : i+1;
    const text = raw.slice(i,next).join(' ');
    const last = raw[i-1] ?? '';
    if ((/^(?:[A-Z]\.)+$|^(?:Mr|Mrs|Ms|Dr|Miss|Prof)\.?$/.test(last) && /^[A-Z]/.test(text)) ||
        (/^\d+$/.test(last) && /^(?:kg|km|cm|ml|CE|BCE)$/.test(text))) {
      units[units.length-1] += ' '+text;
    } else units.push(text);
    i=next;
  }
  // Prefer intact determiners, prepositional phrases and parallel clauses.
  // The weights only choose click targets. They never score a child's grammar.
  const count = Math.min(5, Math.max(3, Math.ceil(raw.length * 0.6)));
  while (units.length>2) {
    let best=Infinity, at=0;
    for (let i=0; i+1<units.length; i++) {
      const cost=joinCost(units[i]!,units[i+1]!);
      if (cost<best) { best=cost; at=i; }
    }
    if ((units.length<=6 && best>=0) || (units.length<=count && best>-7)) break;
    units.splice(at,2,units[at]+' '+units[at+1]);
  }
  return units;
}

// Stable across rerenders, including while selecting repeated words. Compare
// the visible pieces in order, not tile IDs; this is recall of one example.
function arrange(pieces: string[], sentence: string) {
  const labels=pieces.map(plain);
  if (new Set(labels).size<2) return null;
  let seed=0;
  for (let i=0; i<sentence.length; i++) seed=(Math.imul(seed,31)+sentence.charCodeAt(i))>>>0;
  const order=pieces.map((_,i)=>i);
  for (let i=order.length-1; i>0; i--) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const j=Math.floor(seed/4294967296*(i+1));
    [order[i],order[j]]=[order[j]!,order[i]!];
  }
  // Sampling distinct indices can still leave the same words on screen.
  if (order.map(id=>labels[id]).join(' ')===labels.join(' ')) {
    for (let shift=1; shift<pieces.length; shift++) {
      const rotated=pieces.map((_,i)=>(i+shift)%pieces.length);
      if (rotated.map(id=>labels[id]).join(' ')!==labels.join(' ')) return rotated;
    }
    return null;
  }
  return order;
}

export function phraseRecall(word: ExampleWord): PhraseRecall | null {
  const sentence=clean(word?.example);
  const spelling=clean(word?.spelling);
  if (!spelling || !sentence || sentence.length>160 || spelling.length>100) return null;
  // Keep the final mark for the completed sentence, not the last button.
  const raw=sentence.replace(/[.!?]$/, '').split(' ');
  if (raw.length<3 || raw.length>16 || raw.some(part=>!token.test(part)) || /[,;:!?\.]$/.test(raw[raw.length-1]!)) return null;
  const words=raw.map(plain);
  if (new Set(words).size<2) return null;
  const form=word.exampleForm;
  const authored=locate(words,clean(form?.phrase)) ?? locate(words,clean(form?.surface));
  const base=plain(spelling);
  let span=authored ?? locate(words,spelling);
  if (!span) {
    // Some introductory samples use regular plurals or past tense without a
    // separate note. Do not accept arbitrary substrings such as ear in learn.
    const i=words.findIndex(text=>['s','es','ed','ing'].some(suffix=>text===base+suffix));
    if(i<0)return null;
    span={start:i,end:i+1};
  }
  const pieces=group(raw,span.start,span.end);
  const order=arrange(pieces,sentence);
  if(!order)return null;
  const changed=!!authored || (span.end===span.start+1 && words[span.start]!==base);
  const kind=changed ? '词形' :
    span.end-span.start>1 ? '词组' : sentence.endsWith('?') ? '问句' : '短句';
  return {
    sentence,pieces,order,kind,
    hint:clean(word.exampleZh) || (authored && clean(form?.note)) || clean(word.meaning),
  };
}
