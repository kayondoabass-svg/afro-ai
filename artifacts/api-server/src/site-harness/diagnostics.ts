const startedAt = new Date().toISOString();
const counts: Record<string, number> = { created: 0, saved: 0, exported: 0, failed: 0 };
export function recordTemplateOperation(operation: keyof typeof counts) { counts[operation]++; }
export function templateOperationSnapshot() {
  return { startedAt, counts: { ...counts }, modelRequests: 0, scope: "This server process only; counters reset on restart. Not a billing ledger." };
}
