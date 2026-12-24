const discomManagers = ['MD', 'PC', 'BH', 'ABDH', 'DISCOM'];
const meterStatuses = ['GENERATION_METER_ISSUED', 'GENERATION_METER_INSTALLATION_DONE'];
const dcrStatuses = ['DCR_DONE', 'FILE_SUBMITTED_TO_DISCOM_FOR_GENERATION_METER', 'GENERATION_METER_ISSUED', 'GENERATION_METER_INSTALLATION_DONE', 'NET_METERING_IN_PROCESS', 'NET_METERING_DONE', 'GENERATION_METER_SENT_TO_OH', 'GENERATION_METER_INSTALLED', 'INSPECTION_DONE', 'GENERATION_METER_ON'];
export function assignmentRouting(status: string, target: string, role: string, discomStage: boolean) {
  const discomManager = discomManagers.includes(role) && ['CP', 'BE'].includes(target);
  const meterAssignment = target === 'OE' && meterStatuses.includes(status);
  return {
    dcrAssignment: dcrStatuses.includes(status) && discomManager,
    discomTaskAssignment: discomStage && discomManager,
    meterAssignment,
    canAssignMeter: !meterAssignment || ['MD', 'OH', 'AOH'].includes(role)
  };
}
