import { randomBytes } from 'node:crypto';

/** Human-readable, indexed identifier for new Process Hub customers. */
export function newCustomerCode(now = new Date()): string {
  const day = now.toISOString().slice(2, 10).replace(/-/g, '');
  const token = randomBytes(8).toString('hex').toUpperCase().match(/.{4}/g)!.join('-');
  return `PH-${day}-${token}`;
}
