export const PROCESS_ROLES = ['MD', 'PC', 'AH', 'AE', 'BH', 'BE', 'OH', 'OE', 'VDR', 'DISCOM'] as const;
export type ProcessRole = typeof PROCESS_ROLES[number];

export function canManageDynamicValues(role: ProcessRole): boolean {
  return role === 'MD';
}

export function canTrackAllStages(role: ProcessRole): boolean {
  return role === 'MD' || role === 'PC' || role === 'AH';
}

