/** Basic signature checks; they are not a substitute for malware scanning or image decoding. */
export function matchesFileSignature(data: Buffer, contentType: string): boolean {
  if (data.length < 12) return false;
  if (contentType === 'image/jpeg') return data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (contentType === 'image/png') return data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (contentType === 'image/webp') return data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP';
  if (contentType === 'application/pdf') return data.subarray(0, 5).toString() === '%PDF-';
  if (contentType === 'video/mp4' || contentType === 'video/quicktime') return data.subarray(4, 8).toString() === 'ftyp';
  return false;
}
