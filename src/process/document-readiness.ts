export const REQUIRED_BANK_DOCUMENTS = ['AADHAAR_FRONT', 'AADHAAR_BACK', 'PAN', 'BANK_PASSBOOK', 'ELECTRICITY_BILL', 'ROOF_PHOTO'] as const;
type Reference = { toString(): string };
type Document = { _id: Reference; documentType?: string | null };
type Review = { document: Reference; decision: string };

/** Input documents are ordered newest first. Process Hub replacements take precedence. */
export function bankDocumentReadiness(management: Document[], process: Document[], reviews: Review[]) {
  const current = new Map<string, string>();
  for (const document of [...process, ...management]) {
    const type = document.documentType === 'GEO_TAG_PHOTO' ? 'ROOF_PHOTO' : document.documentType;
    if (type && !current.has(type)) current.set(type, document._id.toString());
  }
  const decisions = new Map<string, string>();
  for (const review of reviews) decisions.set(review.document.toString(), review.decision);
  const missing: string[] = [], unverified: string[] = [];
  for (const type of REQUIRED_BANK_DOCUMENTS) {
    const documentId = current.get(type);
    if (!documentId) missing.push(type);
    else if (decisions.get(documentId) !== 'VERIFIED') unverified.push(type);
  }
  return { missing, unverified, ready: missing.length === 0 && unverified.length === 0 };
}
