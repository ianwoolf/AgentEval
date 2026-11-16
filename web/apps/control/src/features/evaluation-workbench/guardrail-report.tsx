import { GuardrailScoreDashboard, type GuardrailSummary, type GroupComparison } from "./guardrail-score-dashboard";

export interface BindingResult {
  binding_id: string;
  aspect_name: string;
  dataset_id: string;
}

export function GuardrailReport({ evaluationId, running, report, groupComparison }: {
  evaluationId: string;
  running: boolean;
  report: GuardrailSummary;
  groupComparison?: GroupComparison | undefined;
}) {
  return <GuardrailScoreDashboard report={report} evaluationId={evaluationId} running={running} groupComparison={groupComparison}/>;
}
