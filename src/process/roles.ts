export const PROCESS_ROLES = ['MD', 'PC', 'AH', 'AE', 'BH', 'ABDH', 'BE', 'OH', 'AOH', 'OE', 'VDR', 'DISCOM', 'CP', 'RM', 'ACCOUNTANT', 'CUSTOMER'] as const;
export type ProcessRole = typeof PROCESS_ROLES[number];

/** DISCOM is retained only to read historical accounts and notifications. */
export const canonicalRole = (role: ProcessRole): ProcessRole => role === 'DISCOM' ? 'BH' : role;
export const isSelectableRole = (role: unknown): role is ProcessRole => typeof role === 'string' && role !== 'DISCOM' && role !== 'CUSTOMER' && PROCESS_ROLES.includes(role as ProcessRole);

export function canManageDynamicValues(role: ProcessRole): boolean {
  return role === 'MD';
}

export function canTrackAllStages(role: ProcessRole): boolean {
  return role === 'MD' || role === 'PC' || role === 'AH';
}


/** Bank head and DISCOM share both sets of permissions. */
export function equivalentRoles(role: ProcessRole): ProcessRole[] {
  return role === 'AOH' ? ['AOH', 'OH'] : role === 'ABDH' ? ['ABDH', 'BH', 'DISCOM'] : role === 'BH' || role === 'DISCOM' ? ['BH', 'DISCOM'] : [role];
}

/** Human-readable labels for messages; stored role identifiers remain stable. */
export const PROCESS_ROLE_LABELS: Record<ProcessRole, string> = {
  MD: 'Managing Director', PC: 'Process Coordinator', AH: 'Admin Head', AE: 'Admin Executive',
  BH: 'Bank and Discom Head (BDH)', ABDH: 'Assistant Bank and Discom Head (ABDH)', BE: 'BANK and DISCOM Executive', OH: 'Operation Head', AOH: 'Assistant Operation Head (AOH)', OE: 'Operation Executive',
  VDR: 'Vendor', DISCOM: 'Bank and Discom Head (BDH)', CP: 'Channel Partner', RM: 'Relationship Manager', ACCOUNTANT: 'Accountant', CUSTOMER: 'Customer'
};
