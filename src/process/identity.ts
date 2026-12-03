/** Normalize identities consistently for provisioning and authentication. */
export function normalizeMobile(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!/^\+?[0-9 ()-]+$/.test(raw)) return null;
  const digits = raw.replace(/[ ()-]/g, '');
  return /^\+?[0-9]{8,15}$/.test(digits) ? digits : null;
}

export function normalizeEmployeeId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(normalized) ? normalized : null;
}

export function loginSelector(value: unknown): Record<string, string> | null {
  if (typeof value !== 'string') return null;
  const input = value.trim();
  if (input.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input) && input.length <= 254 ? { email: input.toLowerCase() } : null;
  const mobile = normalizeMobile(input);
  if (mobile) return { mobile };
  const employeeId = normalizeEmployeeId(input);
  return employeeId ? { employeeId } : null;
}
