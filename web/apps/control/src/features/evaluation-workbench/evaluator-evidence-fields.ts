export const refundOrderField = 'final_state.order_check.verified_before_submission';

export function isRefundOrderRule(execution: Record<string, unknown>) {
  return execution.engine === 'rule' && execution.actual === refundOrderField
    && execution.operator === 'equals' && execution.literal === true && execution.expected_path === undefined;
}

export const evidenceFields = [
  ['input', 'User request'],
  ['actual_output', 'Agent answer'],
  ['expected_output', 'Benchmark reference'],
  ['tools_called', 'Tool calls and results'],
  ['expected_tools', 'Expected tools'],
  ['final_state', 'Structured outcome'],
  ['trajectory', 'Execution steps'],
  ['retrieval_context', 'Retrieved information'],
  ['components', 'Agent and tool IDs'],
] as const;
