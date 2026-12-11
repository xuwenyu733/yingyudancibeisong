let pending: { receipt?: string } | undefined;

/** Keep the keyboard handoff in this page session, without changing repeat or history URLs. */
export function rememberPracticeResultFocus(receipt?: string) {
  pending = { receipt };
}

export function takePracticeResultFocus(receipt?: string): boolean {
  const requested = pending;
  pending = undefined;
  return !!requested && requested.receipt === receipt;
}
