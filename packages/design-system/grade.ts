export function gradeTheme(grade?: number | null) {
  if (grade && grade >= 7) return 'wq-junior'
  return grade && grade <= 3 ? 'wq-sprout' : 'wq-trail'
}
