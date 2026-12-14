// The imported edition can differ from dictionary headword pronunciation.
// Only amend an exact legacy value in the school series. Never rewrite a
// teacher's replacement, a custom book or a stored practice snapshot.
const changes = new Map<string, string>([
  ['re/reɪ/', '/riː/'],
  ['a/ə/', '/ə, eɪ/'],
  ['kilometre/ˌkɪˈlɔˌmətɝ/', '/ˈkɪləˌmiːtər/'],
  ['windy/ˈwaɪndi/', '/ˈwɪndi/'],
  ['piano/piːˈænə/', '/piˈænoʊ/'],
  ['playground/ˈpleɪˌɡraʊn/', '/ˈpleɪɡraʊnd/'],
  ['next/neks/', '/nekst/'],
  ['last/læs/', '/læst/'],
  ['hard-working/ˌhɑrdhˈwɝkɪŋ/', '/ˌhɑrdˈwɝkɪŋ/'],
  ['thousand/ˈθaʊzən/', '/ˈθaʊzənd/'],
  ['postcard/ˈpoʊˌskɑrd/', '/ˈpoʊstkɑrd/'],
  ['pumpkin/ˈpʌmkɪn/', '/ˈpʌmpkɪn/'],
  ['between/biːtˈwiːn/', '/bɪˈtwiːn/'],
  ['beside/ˌbiːˈsaɪd/', '/bɪˈsaɪd/'],
  ['postman/ˈpoʊsmən/', '/ˈpoʊstmən/'],
  ['video/ˈvɪdiːoʊ/', '/ˈvɪdioʊ/'],
  ['ear/iːr/', '/ɪr/'],
  ['hear/hiːr/', '/hɪr/'],
  ['here/hiːr/', '/hɪr/'],
  ['tomato/təˈmɑˌtoʊ/', '/təˈmeɪtoʊ/'],
  ['most/moʊs/', '/moʊst/'],
  ['around/ɝˈaʊn/', '/əˈraʊnd/'],
  ['located/ˈloʊˌkeɪd/', '/loʊˈkeɪtɪd/'],
  ['regular/ˈreɪɡjəlɝ/', '/ˈreɡjəlɝ/'],
  ['international/ˌɪnɝˈnæʃənəl/', '/ˌɪntɝˈnæʃənəl/'],
  ['center/ˈsenɝ/', '/ˈsentɝ/'],
  ['emotional/ˈiːˌmoʊʃənəl/', '/ɪˈmoʊʃənəl/'],
  ['emotion/ˈiːˌmoʊʃən/', '/ɪˈmoʊʃən/'],
  ['enter/ˈenɝ/', '/ˈentɝ/'],
  ['dentist/ˈdenɪst/', '/ˈdentɪst/'],
  ['landscape/ˈlænˌskeɪp/', '/ˈlændskeɪp/'],
  ['differently/ˈdɪfɝˈentli/', '/ˈdɪfərəntli/'],
  ['reunion/riːˈunjən/', '/ˌriːˈjuːnjən/'],
  ['effect/ˈiːfekt/', '/əˈfekt/'],
  ['plenty/ˈpleni/', '/ˈplenti/'],
  ['fantasy/ˈfænəsi/', '/ˈfæntəsi/'],
  ['gentle/ˈdʒenəl/', '/ˈdʒentəl/'],
  ['adventure/ædˈventʃɝ/', '/ədˈventʃɝ/'],
  ['gentleman/ˈdʒenəlmən/', '/ˈdʒentəlmən/'],
  ['gentlemen/ˈdʒenəlmɪn/', '/ˈdʒentəlmən/'],
  ['reuse/riːˈjus/', '/ˌriːˈjuːz/'],
]);

// Reference transcriptions of the packaged English audio, not unique
// pronunciations for proper names. Re-recording a clip requires a fresh check.
const recordingNotes = new Map<string, string>([
  ['75648ab75780d18c16296177', '/tɝˈpɑn/'],       // Turpan
  ['22e578d6ea300e621b182875', '/ˈmæli/'],         // Malee
  ['7901c0e06368dc68bfca1ee3', '/puːˈkɛt/'],      // Phuket
  ['e2b98c11b3ca9360fff1b772', '/ˈkaɪtoʊ/'],      // Kaito
  ['e7dd8ea5a9b64c065f12339f', '/ˈdɪkən/'],       // Dickon
  ['3085124fa8ffe3c5b3f3a7a9', '/ˈhoʊli/'],       // Holi
  ['f1a46760fca104f2700bfee3', '/ˌkuːkʊlˈkɑn/'], // Kukulkan
  ['df7fee63aa793eb94b856866', '/ˈwaɪldˌeɪd/'],   // WildAid
]);

export function recordingPhonetic(clip: string) {
  return recordingNotes.get(clip);
}

export function schoolPhonetic(spelling: string, phonetic: string): string {
  return changes.get(spelling + phonetic) ?? phonetic;
}
