/** Parse rupees as exact integer paise without rounding fractional paise. */
export function toPaise(value: unknown): number {
  if (typeof value !== 'string' && typeof value !== 'number') throw new Error('Enter an amount in rupees');
  const text = String(value).trim();
  const match = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) throw new Error('Amount must be a non-negative rupee value with at most two decimal places');
  const paise = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(paise)) throw new Error('Amount is too large');
  return paise;
}

export function verifiedPaise(payments: { amount: number; amountPaise?: number | null }[]): number {
  return payments.reduce((total, payment) => {
    const amount = payment.amountPaise ?? toPaise(payment.amount);
    const next = total + amount;
    if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isSafeInteger(next)) throw new Error('Invalid stored payment amount');
    return next;
  }, 0);
}

export function loanSummary(sanctioned: number, verified: number, pending: number) {
  if (![sanctioned, verified, pending].every(value => Number.isSafeInteger(value) && value >= 0) || verified + pending > sanctioned) throw new Error('Invalid stored loan balance');
  return {
    currency: 'INR', sanctionedPaise: sanctioned, verifiedPaise: verified, pendingPaise: pending,
    remainingPaise: sanctioned - verified, availablePaise: sanctioned - verified - pending,
    disbursementStatus: verified === 0 ? 'NOT_DISBURSED' : verified === sanctioned ? 'FULLY_DISBURSED' : 'PARTIALLY_DISBURSED'
  };
}

/** MD may verify their own submission; other verifiers must be a different user. */
export function canVerifyDisbursement(role: string, submitterId: string, verifierId: string): boolean {
  return !!submitterId && !!verifierId && (role === 'MD' || submitterId !== verifierId);
}
