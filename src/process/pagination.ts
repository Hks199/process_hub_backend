import { Types } from 'mongoose';

export interface CaseCursor { updatedAt: Date; id: Types.ObjectId }

export function encodeCaseCursor(updatedAt: Date, id: Types.ObjectId): string {
  return Buffer.from(JSON.stringify({ updatedAt: updatedAt.toISOString(), id: id.toString() })).toString('base64url');
}

export function decodeCaseCursor(value: unknown): CaseCursor | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > 256 || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid cursor');
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || !('updatedAt' in parsed) || !('id' in parsed) || typeof parsed.updatedAt !== 'string' || typeof parsed.id !== 'string' || !/^[a-fA-F0-9]{24}$/.test(parsed.id)) throw new Error('Invalid cursor');
    const updatedAt = new Date(parsed.updatedAt);
    if (!Number.isFinite(updatedAt.getTime()) || updatedAt.toISOString() !== parsed.updatedAt) throw new Error('Invalid cursor');
    return { updatedAt, id: new Types.ObjectId(parsed.id) };
  } catch { throw new Error('Invalid cursor'); }
}
