// Count Unicode code points consistently in the form, API and exported archive.
// Zero-width joiners in a visible emoji sequence remain valid.
export function nicknameIssue(value: string) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return '请填写孩子昵称';
  if (Array.from(text).length > 12) return '昵称最多 12 个字，请缩短后再试。';
  if (/[<>\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(text))
    return '昵称里有不能显示的符号，请换个名字。';
  if (!/[^\s\p{Cf}\p{M}\u2800\u3164\uffa0]/u.test(text))
    return '昵称里至少要有一个看得见的字或图案。';
  return '';
}
