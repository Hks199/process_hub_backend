export const BANK_PROGRESS = ['NOT_STARTED', 'DOCUMENT_PREPARATION', 'DOCUMENT_SENT_TO_BANK', 'LOAN_IN_PROCESS', 'LOAN_APPROVED', 'LOAN_REJECTED'] as const;
export type BankProgressStatus = typeof BANK_PROGRESS[number];
const allowed: Record<BankProgressStatus, BankProgressStatus[]> = {
  NOT_STARTED: ['DOCUMENT_PREPARATION', 'DOCUMENT_SENT_TO_BANK'],
  DOCUMENT_PREPARATION: ['DOCUMENT_SENT_TO_BANK'],
  DOCUMENT_SENT_TO_BANK: ['LOAN_IN_PROCESS', 'LOAN_APPROVED', 'LOAN_REJECTED'],
  LOAN_IN_PROCESS: ['LOAN_APPROVED', 'LOAN_REJECTED'],
  LOAN_APPROVED: [],
  LOAN_REJECTED: ['DOCUMENT_PREPARATION', 'DOCUMENT_SENT_TO_BANK']
};
export function validBankProgress(from: BankProgressStatus, to: BankProgressStatus): boolean {
  return from === to || !!allowed[from]?.includes(to);
}
