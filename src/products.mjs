// Fixed product invocations. Their arguments and working directory come from the adapter.
export const productOperations = new Map([
  ['kujo.mcp.repository.profile', ['mcp', 'mcp_profile.kujo', []]],
  ['kujo.mcp.manifest.validate', ['mcp', 'mcp_profile.kujo', []]],
  ['kujo.fence.architecture.check', ['fence', 'fence.kujo', ['check', '--format', 'json']]],
  ['kujo.concord.artifacts.scan', ['concord', 'concord.kujo', ['scan', '--format', 'json']]],
  ['kujo.gemini.runledger.runs.count', ['runledger', 'runledger.kujo', ['list', '--limit', '20', '--json']]],
  ['kujo.gemini.runledger.runs.list', ['runledger', 'runledger-history.kujo', []]],
  ['kujo.gemini.runledger.run.inspect', ['runledger', 'runledger-history.kujo', []]],
  ['kujo.gemini.muzzle.workflows.count', ['muzzle', 'muzzle.kujo', ['list', '--json']]],
  ['kujo.gemini.packwrite.pack.validate', ['packwrite', 'packwrite.kujo', ['validate', '--json']]],
  ['kujo.foreman.verification.plan', ['kujo-foreman', 'main.kujo', ['plan', '--repo', '.']]],
  ['kujo.gemini.workcell.evidence.verify', ['workcell', 'main.kujo',
    input => ['verify', '--run', '.workcell/runs/' + input.run_id, '--json']]]
]);
export const productIds = [...productOperations.keys()];
export const workcellEvidenceId = 'kujo.gemini.workcell.evidence.verify';
export const ledgerListId = 'kujo.gemini.runledger.runs.list';
export const ledgerInspectId = 'kujo.gemini.runledger.run.inspect';

export function productSummary(id, data) {
  if (id === 'kujo.mcp.repository.profile') {
    if (!data?.ok || !Number.isSafeInteger(data.result?.files_scanned)) return null;
    return { files_scanned: data.result.files_scanned, safe_operations: data.result.safe_operation_count,
      risky_operations: data.result.risky_operation_count, canonical_receipt_id: data.canonical_receipt_id };
  }
  if (id === 'kujo.mcp.manifest.validate') {
    const { result, canonical_receipt_id } = data ?? {};
    return data?.ok && typeof result?.passed === 'boolean' && Number.isSafeInteger(result.error_count)
      ? { verification: result.passed ? 'passed' : 'failed', errors: result.error_count, canonical_receipt_id } : null;
  }
  if (id === 'kujo.gemini.runledger.runs.count') {
    return Array.isArray(data) ? { records: data.length, limit: 20 } : null;
  }
  if (id === ledgerListId || id === ledgerInspectId) {
    return data?.ok === true ? data.summary : null;
  }
  if (id === 'kujo.concord.artifacts.scan') {
    return Array.isArray(data?.findings) ? { findings: data.findings.length } : null;
  }
  if (id === 'kujo.gemini.muzzle.workflows.count') {
    return data?.schema_version === 'muzzle.command/v1' && data.command === 'list' && Number.isSafeInteger(data.count)
      ? { workflows: data.count } : null;
  }
  if (id === 'kujo.gemini.packwrite.pack.validate') {
    return typeof data?.ok === 'boolean' && Array.isArray(data.errors) && Array.isArray(data.warnings)
      ? { verification: data.ok ? 'passed' : 'failed', errors: data.errors.length, warnings: data.warnings.length } : null;
  }
  if (id === 'kujo.foreman.verification.plan') {
    return typeof data?.ok === 'boolean' && Array.isArray(data.checks) && data.checks.length <= 16 &&
        data.checks.every(check => typeof check.id === 'string' && /^verify-[a-z-]{1,40}$/.test(check.id) &&
          typeof check.required === 'boolean')
      ? { plan_status: data.ok ? 'available' : 'unsupported', checks_executed: false,
        checks: data.checks.map(({ id, required }) => ({ id, required })) } : null;
  }
  if (id === workcellEvidenceId) {
    return typeof data?.ok === 'boolean' && typeof data.manifest?.ok === 'boolean' && typeof data.receipt?.ok === 'boolean'
      ? { verification: data.ok ? 'passed' : 'failed', manifest_valid: data.manifest.ok, receipt_valid: data.receipt.ok } : null;
  }
  if (!['passed', 'failed'].includes(data?.status) || !Number.isSafeInteger(data?.summary?.violations)) return null;
  return { status: data.status, verification: data.status, violations: data.summary.violations };
}
