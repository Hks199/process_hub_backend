/** bcrypt only uses the first 72 UTF-8 bytes; reject longer passwords when setting one. */
export function validNewPassword(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const password = value.trim();
  return password.length >= 12 && Buffer.byteLength(password, 'utf8') <= 72;
}
