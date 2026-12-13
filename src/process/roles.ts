export const PROCESS_ROLES = ['MD', 'PC', 'AH', 'AE', 'BH', 'BE', 'OH', 'OE', 'VDR', 'DISCOM', 'CP', 'RM'] as const;
export type ProcessRole = typeof PROCESS_ROLES[number];

export function canManageDynamicValues(role: ProcessRole): boolean {
  return role === 'MD';
}

export function canTrackAllStages(role: ProcessRole): boolean {
  return role === 'MD' || role === 'PC' || role === 'AH';
}


/** Bank head and DISCOM share both sets of permissions. */
export function equivalentRoles(role: ProcessRole): ProcessRole[] {
  return role === 'BH' || role === 'DISCOM' ? ['BH', 'DISCOM'] : [role];
}

/** Human-readable labels for messages; stored role identifiers remain stable. */
export const PROCESS_ROLE_LABELS: Record<ProcessRole, string> = {
  MD: 'Managing Director', PC: 'Process Coordinator', AH: 'Admin Head', AE: 'Admin Executive',
  BH: 'Bank Head', BE: 'BANK and DISCOM Executive', OH: 'Operation Head', OE: 'Operation Executive',
  VDR: 'Vendor', DISCOM: 'Distribution Company (DISCOM)', CP: 'Channel Partner', RM: 'Relationship Manager'
};
