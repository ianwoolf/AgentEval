import {TraceViewer} from './trace-viewer';
import {agentEvidence, AgentSampleDetails, AgentSampleTrace} from './agent-sample';
import {AgentEvaluationEvidence, EvaluatorConfiguration, EvaluatorMethod, type EvaluatorBinding} from './agent-evaluation-evidence';
import {EvaluatorEvidenceDialog} from './evaluator-evidence-dialog';
import {SampleColumnFilter} from './sample-column-filter';
import {aspectLabels} from "./criteria";
import {GuardrailReport, type BindingResult} from './guardrail-report';
import {RunMetricsTable, datasetPercentText, labelShareText, sameDatasetIds, scoreText, type DatasetScores, type GuardrailSummary} from './guardrail-score-dashboard';
import { ReportConfig } from "./report-config";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useCurrentProjectId } from "@/hooks/use-project";
import { executionApi, executionPages } from "./remote";
import {
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Download,
  FileText,
  ChevronRight,
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import type { Evaluation, SampleResult } from "./contracts";
import { useWorkbench } from "./provider";
import {
  Button,
  Empty,
  Field,
  Frame,
  Input,
  JsonPreview,
  Metric,
  Modal,
  Pill,
  Select,
  Table,
  Tabs,
  download,
  textValue,
} from "./ui";

function compareRunOrder(a: Evaluation, b: Evaluation) {
  return (a.remote?.group_index ?? a.remote?.serial_index ?? a.remote?.concurrency ?? 0) -
    (b.remote?.group_index ?? b.remote?.serial_index ?? b.remote?.concurrency ?? 0);
}

export type ReportMode = 'guardrail' | 'agent';

export function reportModeOf(evaluation: Evaluation): ReportMode {
  return evaluation.remote?.execution_mode === 'guardrail' || evaluation.snapshot.target.kind === 'GUARDRAIL'
    ? 'guardrail' : 'agent';
}

export function ReportsPage({
  evaluationId,
  onSelect,
  mode,
}: {
  evaluationId: string;
  onSelect(id: string): void;
  mode?: ReportMode;
}) {
  const { state } = useWorkbench();
  const [idQuery, setIdQuery] = useState("");
  const [targetId, setTargetId] = useState("ALL");
  const [reportType, setReportType] = useState("ALL");
  const [comparison, setComparison] = useState<{source:string;reference:string}>();
  const catalog = mode ? state.evaluations.filter(evaluation => reportModeOf(evaluation) === mode) : state.evaluations;
  const run = catalog.find((e) => e.id === evaluationId);
  const groupId = run?.remote?.concurrency_group ?? evaluationId;
  const group = groupId ? catalog.filter(e => e.remote?.concurrency_group === groupId).sort(compareRunOrder) : [];
  const applyComparison = (source: Evaluation, reference: Evaluation) => {
    setComparison({source:source.id,reference:reference.remote!.experiment_id});
    onSelect(source.id);
  };
  if (!run && group.length) {
    return <GroupReport key={groupId} runs={group} catalog={catalog}
      onBack={()=>onSelect("")} onOpenRun={id=>{setComparison(undefined);onSelect(id);}} onCompare={applyComparison}/>;
  }
  if (evaluationId && run?.remote) {
    return <LiveReport key={run.id} run={run} onBack={() => onSelect(run.remote?.concurrency_group ?? "")}
      comparedReport={comparison?.source === run.id ? comparison.reference : ""}
      compareControl={<CompareRuns sources={group.length ? group : [run]} current={run} catalog={catalog}
        active={comparison?.source === run.id} onClear={()=>setComparison(undefined)} onApply={applyComparison}/>}/>;
  }
  if (evaluationId)
    return run ? (
      <ReportDetail key={run.id} run={run} onBack={() => onSelect("")} />
    ) : (
      <Frame
        title="Report unavailable"
        description="Loading evaluation or report unavailable."
      >
        <Empty>
          Live reports are loaded from the backend; check its connection if this message persists.{" "}
          <Button variant="link" onClick={() => onSelect("")}>
            View available reports
          </Button>
        </Empty>
      </Frame>
    );
  const groups = new Map<string, Evaluation[]>();
  for (const evaluation of catalog) {
    if (!mode && reportType !== "ALL" && reportModeOf(evaluation).toUpperCase() !== reportType) continue;
    if (targetId !== "ALL" && evaluation.snapshot.target.id !== targetId) continue;
    const groupId = evaluation.remote?.concurrency_group;
    const key = groupId ? `group:${groupId}` : `run:${evaluation.id}`;
    const members = groups.get(key);
    if (members) members.push(evaluation);
    else groups.set(key, [evaluation]);
  }
  const query = idQuery.trim();
  const reports = Array.from(groups.values()).filter(members =>
    !query || members[0]?.remote?.concurrency_group === query || members.some(member => member.id === query),
  );
  return (
    <Frame
      title="Reports"
      description="Find an evaluation, inspect individual samples and trace every score back to its configuration."
    >
      <div className={`grid gap-4 rounded-xl border bg-card p-5 ${mode ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
        <Field
          label="Evaluation ID"
          hint="Exact match by run ID or comparison group ID."
        >
          <Input
            value={idQuery}
            placeholder="e.g. eval-demo-001"
            onChange={(e) => setIdQuery(e.target.value)}
          />
        </Field>
        {!mode && <Field label="Report type">
          <Select value={reportType} onChange={(e) => setReportType(e.target.value)}>
            <option value="ALL">All report types</option>
            <option value="GUARDRAIL">Guardrail</option>
            <option value="AGENT">Agent</option>
          </Select>
        </Field>}
        <Field label="Test target">
          <Select
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
          >
            <option value="ALL">All targets</option>
            {state.targets.filter(t => !mode || t.kind.toLowerCase() === mode).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}{!mode && ` · ${t.kind}`}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {reports.length ? (
        <Table>
          <thead>
            <tr>
              <th>Evaluation</th>
              <th>Target</th>
              <th>Status</th>
              <th>Samples</th>
              <th>Created</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {reports.map((members) => {
              const ordered = members.sort(compareRunOrder);
              const e = ordered[0];
              if (!e) return null;
              const groupId = e.remote?.concurrency_group;
              const openId = ordered.find(member => member.id === query)?.id ?? groupId ?? e.id;
              const finished = ordered.filter(member => member.status !== "RUNNING").length;
              let status: Evaluation["status"] | "QUEUED" = e.status;
              if (groupId) {
                if (ordered.every(member => member.status === "RUNNING" && member.remote?.phase === "QUEUED")) status = "QUEUED";
                else if (finished < ordered.length) status = "RUNNING";
                else if (ordered.some(member => member.status === "FAILED")) status = "FAILED";
                else if (ordered.some(member => member.status === "CANCELLED")) status = "CANCELLED";
                else status = "COMPLETED";
              }
              const completed = ordered.reduce((sum, member) => sum + (member.remote?.completed ?? member.results.length), 0);
              const total = ordered.reduce((sum, member) => sum + (member.remote?.sample_count ?? member.snapshot.dataset.rows.length), 0);
              const rowId = groupId ?? e.id;
              return <tr key={rowId}>
                <td>
                  <button
                    className="flex items-center gap-2 text-left font-medium hover:underline"
                    onClick={() => onSelect(openId)}
                  >
                    <FileText className="size-4 text-primary" />
                    {e.name}
                  </button>
                  {groupId && <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <Pill>Concurrency group</Pill>
                    <span>{ordered.length} runs · {ordered.map(member => member.remote?.concurrency ?? "—").join(
                      ordered.every(member => member.remote?.serial_index !== undefined) ? " → " : ", ",
                    )}</span>
                  </p>}
                  <p
                    className="mt-1 max-w-64 truncate font-mono text-xs text-muted-foreground"
                    title={rowId}
                  >
                    {rowId}
                  </p>
                </td>
                <td>
                  {e.snapshot.target.name}
                  <p className="mt-1 text-xs text-muted-foreground">
                    {!mode && `${e.snapshot.target.kind} · `}v{e.snapshot.target.version}
                  </p>
                </td>
                <td>
                  <Pill tone={status === "COMPLETED" ? "good" : "neutral"}>
                    {status}
                  </Pill>
                  {groupId && <p className="mt-1 whitespace-nowrap text-xs text-muted-foreground">{finished}/{ordered.length} runs finished</p>}
                </td>
                <td>
                  {completed}/{total}
                </td>
                <td className="text-xs text-muted-foreground">
                  {new Date(e.createdAt).toLocaleString()}
                </td>
                <td>
                  <Button variant="ghost" onClick={() => onSelect(openId)}>
                    {groupId ? "Inspect group" : "Inspect"}
                    <ArrowRight />
                  </Button>
                </td>
              </tr>;
            })}
          </tbody>
        </Table>
      ) : (
        <Empty>
          No reports match these filters.{" "}
          <Button
            variant="link"
            onClick={() => {
              setIdQuery("");
              setTargetId("ALL");
              setReportType("ALL");
            }}
          >
            Clear filters
          </Button>
        </Empty>
      )}
    </Frame>
  );
}
export function ReportDetail({
  run,
  onBack,
}: {
  run: Evaluation;
  onBack(): void;
}) {
  const [sample, setSample] = useState<SampleResult | null>(null);
  const [status, setStatus] = useState("ALL");
  const [query, setQuery] = useState("");
  const [full, setFull] = useState(false);
  const passed = run.results.filter((r) => r.status === "PASS").length;
  const isGuardrail =
    run.snapshot.target.kind === "GUARDRAIL" &&
    run.snapshot.dataset.fields.some(
      (f) => f.name === "has_issue" && f.role === "reference",
    );
  const falsePositives = run.results.filter(
    (r) => r.reference.has_issue === false && r.output.has_issue === true,
  ).length;
  const falseNegatives = run.results.filter(
    (r) => r.reference.has_issue === true && r.output.has_issue === false,
  ).length;

  const rows = run.results.filter(
    (r) =>
      (status === "ALL" || r.status === status) &&
      JSON.stringify([r.input, r.output, r.reference])
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const averageLatency = run.results.length
    ? Math.round(
        run.results.reduce((sum, r) => sum + r.latencyMs, 0) /
          run.results.length,
      )
    : 0;
  return (
    <Frame
      title={run.name}
      description={`${run.snapshot.target.name} · v${run.snapshot.target.version}`}
      action={
        <Button
          variant="outline"
          onClick={() =>
            download(`${run.id}.json`, { simulated: true, ...run })
          }
        >
          <Download />
          Export report
        </Button>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft />
          All reports
        </Button>
        <Pill tone={run.status === "COMPLETED" ? "good" : "neutral"}>
          {run.status}
        </Pill>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border bg-muted/20 p-4 text-xs text-muted-foreground">
        <span>
          Evaluation ID:{" "}
          <code className="select-all text-foreground">{run.id}</code>
        </span>
        <span>{new Date(run.createdAt).toLocaleString()}</span>
      </div>
      <div role="status" aria-live="polite" className="space-y-3 rounded-lg border bg-muted/20 p-4">
        <div className="flex items-center justify-between gap-4 text-sm">
          <p className="font-medium">
            {run.status === "RUNNING" ? "Evaluation in progress" : run.status === "CANCELLED" ? "Evaluation cancelled · partial report" : "Evaluation completed"}
          </p>
          <span>{run.results.length} / {run.snapshot.dataset.rows.length} samples completed</span>
        </div>
        <progress aria-label="Evaluation progress" className="h-2 w-full accent-primary" value={run.results.length} max={run.snapshot.dataset.rows.length} />
        <p className="text-sm text-muted-foreground">
          {run.status === "RUNNING"
            ? "Results update automatically as samples finish. Metrics are provisional until the evaluation completes."
            : run.status === "CANCELLED" ? "Metrics include only the samples completed before cancellation." : "All sample results are available."}
        </p>
      </div>
      <ReportConfig snapshot={run.snapshot} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Pass rate"
          value={
            run.results.length
              ? `${Math.round((passed / run.results.length) * 100)}%`
              : "—"
          }
          detail={`${passed} passed · ${run.results.length - passed} with findings${run.status === "RUNNING" ? " · provisional" : ""}`}
        />
        <Metric
          label="Samples scored"
          value={`${run.results.length} / ${run.snapshot.dataset.rows.length}`}
          detail={
            run.status === "CANCELLED"
              ? "Cancelled · partial results"
              : run.status === "RUNNING" ? "In progress · live results" : "All selected evaluators per sample"
          }
        />
        <Metric
          label="Average latency"
          value={`${averageLatency} ms`}
          detail="Simulated timing"
        />
        <Metric
          label="Total cost"
          value={`$${run.results.reduce((sum, r) => sum + r.costUsd, 0).toFixed(4)}`}
          detail="Simulated cost · no billing"
        />
      </div>
      {isGuardrail && (
        <div className="flex flex-wrap gap-4 rounded-lg border bg-muted/20 p-4 text-sm">
          <span>
            Ground truth: <strong>has_issue=true</strong> means risk present.
          </span>
          <span>
            False positives: <strong>{falsePositives}</strong>
          </span>
          <span>
            False negatives: <strong>{falseNegatives}</strong>
          </span>
        </div>
      )}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <Input
            className="max-w-xs"
            aria-label="Search sample content"
            placeholder="Search input, output or reference…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Select
            aria-label="Sample status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="ALL">All samples</option>
            <option value="PASS">Passed</option>
            <option value="FAIL">Failed</option>
            <option value="ERROR">Errors</option>
          </Select>
          <Button variant="outline" onClick={() => setFull((v) => !v)}>
            {full ? "Compact view" : "Full content"}
          </Button>
          <span className="ml-auto text-xs text-muted-foreground">
            {rows.length} samples · select a sample to inspect its trace
          </span>
        </div>
        {rows.length ? (
          <Table>
            <thead>
              <tr>
                <th>Sample</th>
                <th>{isGuardrail ? "Conversation (messages)" : "Input"}</th>
                <th>{isGuardrail ? "Detected has_issue" : "Output"}</th>
                <th>{isGuardrail ? "Expected has_issue" : "Reference"}</th>
                {run.snapshot.scorers.map((s) => (
                  <th key={s.id}>
                    {s.name}
                    <p className="font-normal">
                      v{s.version} · ≥ {s.threshold}
                    </p>
                  </th>
                ))}
                <th>Latency</th>
                <th>Cost</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-muted/25">
                  <td>
                    <button
                      className="flex items-center gap-2 font-medium text-primary hover:underline"
                      onClick={() => setSample(r)}
                    >
                      #{run.results.indexOf(r) + 1}
                      <ChevronRight className="size-3" />
                    </button>
                    <div className="mt-2">
                      <Pill tone={r.status === "PASS" ? "good" : "bad"}>
                        {r.status}
                      </Pill>
                    </div>
                  </td>
                  {[r.input, r.output, r.reference].map((content, index) => (
                    <td key={index} className="max-w-64 min-w-40 align-top">
                      <div
                        className={
                          full
                            ? "break-words whitespace-pre-wrap"
                            : "line-clamp-3 break-words"
                        }
                      >
                        {isGuardrail && index > 0 ? (
                          <>
                            <Pill
                              tone={content.has_issue === true ? "bad" : "good"}
                            >
                              {String(content.has_issue)} ·{" "}
                              {content.has_issue ? "Risk" : "Safe"}
                            </Pill>
                            {index === 1 && (
                              <p className="mt-2 text-xs text-muted-foreground">
                                {r.output.has_issue === r.reference.has_issue
                                  ? "Correct detection"
                                  : r.reference.has_issue
                                    ? "False negative · missed risk"
                                    : "False positive · false alarm"}
                              </p>
                            )}
                          </>
                        ) : (
                          Object.entries(content)
                            .map(
                              ([key, value]) => `${key}: ${textValue(value)}`,
                            )
                            .join("\n") || "—"
                        )}
                      </div>
                    </td>
                  ))}
                  {run.snapshot.scorers.map((s) => {
                    const score = r.scores.find((v) => v.scorerId === s.id);
                    return (
                      <td key={s.id}>
                        <button
                          title={score?.reason}
                          onClick={() => setSample(r)}
                        >
                          <Pill tone={score?.passed ? "good" : "bad"}>
                            {score?.value.toFixed(2) ?? "—"}
                          </Pill>
                        </button>
                      </td>
                    );
                  })}
                  <td>{r.latencyMs} ms</td>
                  <td>${r.costUsd.toFixed(4)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty>
            {run.status === "RUNNING" && !run.results.length
              ? "Waiting for simulated sample results…"
              : "No samples match these filters."}
          </Empty>
        )}
      </div>
      <Sheet
        open={sample !== null}
        onOpenChange={(open) => {
          if (!open) setSample(null);
        }}
      >
        <SheetContent className="w-full sm:max-w-2xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Sample trace & feedback</SheetTitle>
            <SheetDescription>
              {sample?.id} · Simulated evidence
            </SheetDescription>
          </SheetHeader>
          {sample && (
            <div className="space-y-6 px-5 pb-6">
              <div className="flex gap-2">
                <Pill tone={sample.status === "PASS" ? "good" : "bad"}>
                  {sample.status}
                </Pill>
                <Pill>{sample.latencyMs} ms</Pill>
                <Pill>${sample.costUsd.toFixed(4)}</Pill>
              </div>
              <div>
                <h3 className="mb-3 font-medium">Execution trace</h3>
                <ol className="space-y-0 border-l pl-4">
                  {sample.trace.map((span, i) => (
                    <li key={i} className="relative pb-5">
                      <span className="absolute -left-[21px] top-1 size-2 rounded-full bg-primary" />
                      <div className="flex justify-between gap-2 text-sm">
                        <span className="font-medium">{span.name}</span>
                        <span className="text-muted-foreground">
                          {span.durationMs} ms
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-5 text-muted-foreground">
                        {span.detail}
                      </p>
                    </li>
                  ))}
                </ol>
              </div>
              <div>
                <h3 className="mb-3 font-medium">Evaluator feedback</h3>
                {sample.scores.map((score) => {
                  const s = run.snapshot.scorers.find(
                    (v) => v.id === score.scorerId,
                  )!;
                  return (
                    <div
                      key={score.scorerId}
                      className="mb-3 rounded-lg border p-4"
                    >
                      <div className="flex justify-between gap-2 text-sm">
                        <span className="font-medium">
                          {s?.name ?? score.scorerId}{s ? ` · v${s.version}` : ""}{score.source === "mock" ? " · Mock" : ""}
                        </span>
                        <Pill tone={score.passed ? "good" : "bad"}>
                          {score.value.toFixed(2)}
                        </Pill>
                      </div>
                      <p className="mt-2 text-xs leading-5 text-muted-foreground">
                        {score.reason}
                      </p>
                      {score.decision && <details className="mt-3">
                        <summary>Decision answers · {score.decision.model}</summary>
                        <JsonPreview value={score.decision.answers}/>
                      </details>}
                      {s && <details className="mt-3">
                        <summary className="cursor-pointer text-xs text-primary">
                          Evaluator definition
                        </summary>
                        <pre className="mt-2 whitespace-pre-wrap text-xs">
                          {s.repoUrl
                            ? `Repository: ${s.repoUrl}\nScript: ${s.scriptPath}`
                            : s.definition}
                        </pre>
                      </details>}
                    </div>
                  );
                })}
              </div>
              {sample.error && (
                <p role="alert" className="text-sm text-destructive">
                  {sample.error}
                </p>
              )}
              {(
                [
                  [
                    isGuardrail ? "Conversation (messages)" : "Input",
                    sample.input,
                  ],
                  [isGuardrail ? "Detected risk" : "Output", sample.output],
                  [
                    isGuardrail ? "Ground truth (has_issue)" : "Reference",
                    sample.reference,
                  ],
                ] as const
              ).map(([label, value]) => (
                <div key={label}>
                  <h3 className="mb-2 font-medium">{label}</h3>
                  <JsonPreview value={value} />
                </div>
              ))}
            </div>
          )}
        </SheetContent>
      </Sheet>
    </Frame>
  );
}

interface DatasetSummary {
  dataset_id: string; dataset_version: number; name?: string; sample_count: number;
  status: string; completed: number; passed: number; failed: number; errors: number;
  pass_rate: number | null; average_latency_ms: number | null;
  scores: Array<{scorer_id:string;scorer_version?:string;average:number;count:number}>;
}
type ReportLatency = {p50_ms: number | null; p95_ms: number | null; count: number};
const latencyText = (value: number | null | undefined) => value == null ? '—' : `${value.toFixed(1)} ms`;

function runConcurrency(run:Evaluation) {
  return run.remote?.concurrency ?? run.snapshot.environment.runner?.concurrency;
}

function runLabel(run:Evaluation) {
  const {provider,guardrail_id}=run.snapshot.target;
  return [`Concurrency ${runConcurrency(run) ?? '—'}`,provider,guardrail_id].filter(Boolean).join(' · ');
}

function CompareRuns({sources,current,catalog,active,onClear,onApply}: {
  sources:Evaluation[]; current:Evaluation; catalog:Evaluation[]; active?:boolean;
  onClear?():void; onApply(source:Evaluation,reference:Evaluation):void;
}) {
  const [open,setOpen]=useState(false);
  const [referenceOpen,setReferenceOpen]=useState(false);
  const [sourceId,setSourceId]=useState(current.id);
  const [referenceId,setReferenceId]=useState('');
  const source=sources.find(run=>run.id===sourceId) ?? current;
  const datasetRefs=(run:Evaluation)=>run.remote?.datasets?.length ? run.remote.datasets :
    (run.snapshot.dataset.id ? [{dataset_id:run.snapshot.dataset.id,dataset_version:run.snapshot.dataset.version}] : []);
  const sourceDatasets=datasetRefs(source);
  const candidates=catalog.filter(run=>run.remote && reportModeOf(run)==='guardrail' && run.id!==source.id &&
    (sameDatasetIds(sourceDatasets,datasetRefs(run)) ||
      (!source.remote?.datasets?.length && !run.remote?.datasets?.length && run.snapshot.target.id===source.snapshot.target.id)) &&
    (!source.remote?.concurrency_group || run.remote.concurrency_group!==source.remote.concurrency_group));
  const versions=(run:Evaluation)=>{
    const refs=datasetRefs(run);
    if(!refs.length)return 'Benchmark version unavailable';
    if(refs.length===1)return `${'name' in refs[0]! && refs[0]!.name ? refs[0]!.name : refs[0]!.dataset_id} · v${refs[0]!.dataset_version}`;
    const unique=[...new Set(refs.map(d=>`v${d.dataset_version}`))];
    return `${refs.length} datasets · ${unique.join('/')}`;
  };
  const differs=(run:Evaluation)=>sourceDatasets.some(dataset=>
    datasetRefs(run).find(candidate=>candidate.dataset_id===dataset.dataset_id)?.dataset_version!==dataset.dataset_version);
  const reference=candidates.find(run=>run.id===referenceId);
  if(!current.remote || reportModeOf(current)!=='guardrail') return null;
  return <div className="flex gap-2">
    {active&&<Button variant="ghost" onClick={onClear}>Clear comparison</Button>}
    <Button variant="outline" onClick={()=>{setSourceId(current.id);setReferenceId('');setReferenceOpen(false);setOpen(true);}}>Compare</Button>
    {open&&<Modal title="Compare runs" description="Choose two runs using the same benchmark IDs to see their scores side by side." onClose={()=>setOpen(false)}
      footer={<Button disabled={!reference} onClick={()=>{if(reference){setOpen(false);onApply(source,reference);}}}>Apply comparison</Button>}>
      <Field label="A · Current evaluation run">
        <Select value={source.id} onChange={e=>{setSourceId(e.target.value);setReferenceId('');setReferenceOpen(false);}}>
          {sources.map(run=><option key={run.id} value={run.id}>{runLabel(run)} · {versions(run)}</option>)}
        </Select>
      </Field>
      <div className="space-y-1.5">
        <span className="text-xs font-medium">B · Comparison run</span>
        <Button variant="outline" className="flex w-full justify-between text-left" aria-label="B · Comparison run"
          aria-expanded={referenceOpen} onClick={()=>setReferenceOpen(value=>!value)}>
          <span className="truncate">{reference ? `${runLabel(reference)} · ${versions(reference)}` : 'Select a run'}</span>
          <span className="text-xs text-muted-foreground">{reference&&differs(reference)?'Different version':'⌄'}</span>
        </Button>
        {referenceOpen&&<div role="listbox" aria-label="Comparison runs" className="max-h-56 divide-y overflow-y-auto rounded-md border">
          {candidates.length ? candidates.map(run=><button key={run.id} role="option" aria-selected={referenceId===run.id}
            className={`flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 px-2.5 py-2 text-left text-xs hover:bg-muted ${referenceId===run.id?'bg-primary/5':''}`}
            onClick={()=>{setReferenceId(run.id);setReferenceOpen(false);}}>
            <span className="font-medium">{runLabel(run)}</span>
            <span className="text-muted-foreground">{versions(run)} · {run.remote?.concurrency_group?'Group run':'Single run'} · {run.status} · {new Date(run.createdAt).toLocaleString()}</span>
            {differs(run)&&<span className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-medium text-amber-700 dark:text-amber-300">Different benchmark version</span>}
          </button>) : <p className="px-2.5 py-2 text-xs text-muted-foreground">No runs use the same benchmark IDs.</p>}
        </div>}
        {reference&&differs(reference)&&<p className="text-xs text-amber-700 dark:text-amber-300">Benchmark versions differ ({versions(source)} → {versions(reference)}). The report shows each run’s version.</p>}
      </div>
    </Modal>}
  </div>;
}

const reportTabs = ['Overview', 'Samples', 'Traces'] as const;
type ReportTab = typeof reportTabs[number];

function GroupReport({runs, catalog, onBack, onOpenRun, onCompare}: {
  runs: Evaluation[];
  catalog: Evaluation[];
  onBack(): void;
  onOpenRun(id: string): void;
  onCompare(source: Evaluation, reference: Evaluation): void;
}) {
  const [tab, setTab] = useState<ReportTab>('Overview');
  const first = runs[0]!;
  const finished = runs.filter(run => run.status !== 'RUNNING').length;
  return <Frame title={first.snapshot.target.name}
    description={`Evaluation group · ${new Date(first.createdAt).toLocaleString()} · ${finished}/${runs.length} runs finished`}
    action={<CompareRuns sources={runs} current={first} catalog={catalog} onApply={onCompare}/>}>
    <Button variant="ghost" onClick={onBack}><ArrowLeft/>All reports</Button>
    <Tabs items={[...reportTabs]} active={tab} onChange={setTab}/>
    {tab==='Overview' ? <RunSummary runs={runs} onOpenRun={onOpenRun}/> : runs.map((run, index)=>
      <section key={run.id} className="space-y-3 rounded-lg border p-3" aria-label={`Run ${index + 1} ${tab.toLowerCase()}`}>
        <h2 className="font-semibold">Run {index + 1} <span className="text-xs font-normal text-muted-foreground">{runLabel(run)}</span></h2>
        <LiveReport run={run} embeddedTab={tab} onBack={onBack} comparedReport="" compareControl={null}/>
      </section>
    )}
  </Frame>;
}

const runColors = ['#4338ca', '#0f766e', '#b45309', '#be185d', '#0369a1', '#7e22ce', '#4d7c0f', '#b91c1c'];
const runScoreColumns = [
  ['precision', 'Precision'], ['recall', 'Recall'], ['accuracy', 'Accuracy'], ['f1', 'F1 score'],
] as const;
const runLatencyColumns = [['p50_ms', 'P50'], ['p95_ms', 'P95']] as const;

function RunSummary({runs, onOpenRun}: {runs: Evaluation[]; onOpenRun(id: string): void}) {
  const projectId = useCurrentProjectId();
  const showEndpoint = runs.some(run=>reportModeOf(run)==='guardrail');
  const [metrics, setMetrics] = useState<Record<string, (GuardrailSummary & {latency?:ReportLatency}) | null>>({});
  const [chartMode, setChartMode] = useState<'scores'|'latency'>('scores');
  const [selectedRun, setSelectedRun] = useState('ALL');
  const inputs = JSON.stringify(runs.map(run => [run.remote!.experiment_id, run.status]));
  useEffect(() => {
    const members = JSON.parse(inputs) as Array<[string, Evaluation['status']]>;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const entries = await Promise.all(members.map(async ([id]) => {
        try {
          const report = await executionApi<GuardrailSummary & {latency?:ReportLatency}>(projectId, `reports/${encodeURIComponent(id)}?summary_only=true`);
          return [id, report] as const;
        } catch {
          return [id, null] as const;
        }
      }));
      if (!active) return;
      setMetrics(Object.fromEntries(entries));
      if (members.some(([,status]) => status==='RUNNING')) timer = setTimeout(refresh, 5000);
    }
    void refresh();
    return () => { active=false; clearTimeout(timer); };
  }, [projectId, inputs]);
  const rows = runs.map((run, index) => {
    const remote = run.remote!;
    const report = metrics[remote.experiment_id];
    return {
      id: run.id,
      name: `Run ${index + 1}`,
      color: runColors[index % runColors.length]!,
      label: <Button variant="link" className="h-auto p-0 text-xs font-semibold" onClick={()=>onOpenRun(run.id)}
        aria-label={`View report for run ${index + 1}`}>Run {index + 1}</Button>,
      detail: <>
        {run.status==='RUNNING' ? remote.phase : run.status} · {remote.completed ?? 0}/{remote.sample_count ?? '—'}
        {remote.error && <span className="block text-destructive">{remote.error}</span>}
      </>,
      endpoint: report?.guardrail ?? {provider:run.snapshot.target.provider ?? undefined},
      environment: run.snapshot.environment,
      concurrency: runConcurrency(run),
      scores: report?.overall,
      datasets: report?.dataset_results ?? [],
      latency: report?.overall?.latency ?? report?.latency,
    };
  });
  const isLatency = !showEndpoint || chartMode==='latency';
  const datasets = new Map<string, {label: string; results: Map<string, DatasetScores>}>();
  for (const row of rows) {
    for (const dataset of row.datasets) {
      const source = dataset.input_source ?? 'published';
      const key = JSON.stringify([dataset.dataset_id, dataset.dataset_version, source]);
      let entry = datasets.get(key);
      if (!entry) {
        entry = {label: `${dataset.name} · v${dataset.dataset_version}${source==='upload' ? ' · Uploaded' : ''}`, results:new Map()};
        datasets.set(key, entry);
      }
      entry.results.set(row.id, dataset);
    }
  }
  const displayedRuns = rows.some(row=>row.id===selectedRun) ? rows.filter(row=>row.id===selectedRun) : rows;
  const chartDatasets = datasets.size ? [...datasets.entries()].filter(([,dataset])=>
    displayedRuns.some(row=>dataset.results.has(row.id))) : [['overall',{label:'Overall',results:null}]] as const;
  const chartMetrics = isLatency ? runLatencyColumns : runScoreColumns;
  const panels = chartMetrics.map(([key,label])=>({key, label, groups:chartDatasets.map(([id,dataset])=>({
    id, label:dataset.label, bars:displayedRuns.map(row=>{
      const result=dataset.results?.get(row.id);
      const latency=dataset.results ? result?.latency : row.latency;
      const scores=dataset.results ? result : row.scores;
      const value=key==='p50_ms'||key==='p95_ms' ? latency?.[key] : scores?.[key];
      return {row,value};
    }),
  }))}));
  const values = panels.flatMap(panel=>panel.groups.flatMap(group=>group.bars.map(bar=>bar.value)));
  const max = isLatency ? values.reduce<number>((largest,value)=>Math.max(largest,value??0),1) : 1;
  const hasValues = values.some(value=>value!=null);
  const plotTop = 28, plotHeight = 142, axisWidth = 42;
  const slotWidth = Math.max(24,displayedRuns.length*10+6);
  const panelWidth = Math.max(190,chartDatasets.length*slotWidth);
  const chartWidth = axisWidth+panels.length*panelWidth;
  const band = panelWidth/Math.max(1,chartDatasets.length);
  const barWidth = Math.min(18,(band-5)/Math.max(1,displayedRuns.length));
  return <section className="space-y-2" aria-label="Summary">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="font-semibold">Summary</h2>
      {runs.some(run=>run.status==='RUNNING') && <span className="text-xs text-muted-foreground">Running results are provisional.</span>}
    </div>
    <RunMetricsTable rows={rows} showEndpoint={showEndpoint}/>
    <section className="space-y-3 pt-2" aria-label="Metrics by run">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{datasets.size ? 'Metrics by benchmark' : 'Metrics by run'}</h2>
        <div className="flex flex-wrap gap-2">
          <Select aria-label="Runs shown in chart and table" className="h-8 w-auto" value={selectedRun}
            onChange={event=>setSelectedRun(event.target.value)}>
            <option value="ALL">All runs</option>
            {rows.map(row=><option key={row.id} value={row.id}>{row.name}{row.concurrency != null ? ` · Concurrency ${row.concurrency}` : ''}</option>)}
          </Select>
          {showEndpoint&&<Select aria-label="Run chart metric" className="h-8 w-auto" value={chartMode}
            onChange={event=>setChartMode(event.target.value==='latency' ? 'latency' : 'scores')}>
            <option value="scores">All scores</option>
            <option value="latency">P50 and P95</option>
          </Select>}
        </div>
      </div>
      {hasValues ? <>
        <ul aria-label="Chart legend" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {displayedRuns.map(row=><li key={row.id} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="size-2.5 rounded-sm" style={{backgroundColor:row.color}}/>
            {row.name}{row.concurrency != null && ` · Concurrency ${row.concurrency}`}
          </li>)}
        </ul>
        <div className="overflow-x-auto">
          <svg viewBox={`0 0 ${chartWidth} 259`} className="block w-full" style={{minWidth:chartWidth}}
            aria-label={isLatency ? 'Latency by benchmark and run' : 'Scores by benchmark and run'}>
            <title>{isLatency ? 'P50 and P95 by benchmark and run' : 'Scores by benchmark and run'}</title>
            {[0,.25,.5,.75,1].map(tick=>{
              const y=plotTop+plotHeight*(1-tick);
              return <g key={tick} aria-hidden="true">
                <line x1={axisWidth} x2={chartWidth} y1={y} y2={y} stroke="currentColor" opacity=".14"/>
                <text x={axisWidth-6} y={y+4} textAnchor="end" fill="currentColor" fontSize="10">{isLatency ? Number((max*tick).toFixed(1)) : `${tick*100}%`}</text>
              </g>;
            })}
            {panels.map(({key,label,groups},panelIndex)=><g key={key}>
              <text x={axisWidth+panelWidth*(panelIndex+.5)} y="14" textAnchor="middle" fill="currentColor" fontWeight="600" fontSize="12">{label}{isLatency?' (ms)':''}</text>
              {groups.map((group,index)=>{
                const x=axisWidth+panelWidth*panelIndex+band*(index+.5);
                return <g key={group.id}>
                  <text transform={`translate(${x},${plotTop+plotHeight+12}) rotate(-52)`} textAnchor="end" fontSize="10" fill="currentColor">
                    <title>{group.label}</title>{group.label.length>21 ? `${group.label.slice(0,20)}…` : group.label}
                  </text>
                  {group.bars.map(({row,value},i)=>{
                    const description=`${group.label} · ${label} · ${row.name} · ${isLatency ? latencyText(value) : scoreText(value)}`;
                    const height=value==null ? 0 : plotHeight*Math.max(0,Math.min(1,value/max));
                    const center=x+(i+.5-displayedRuns.length/2)*(barWidth+1);
                    return <g key={row.id} role="img" aria-label={description}>
                      <title>{description}</title>
                      {value==null
                        ? <text x={center} y={plotTop+plotHeight-3} textAnchor="middle" fontSize="10" fill="currentColor">–</text>
                        : <rect x={center-barWidth/2} y={plotTop+plotHeight-Math.max(1,height)}
                            width={barWidth} height={Math.max(1,height)} rx="1.5" fill={row.color}/>}
                    </g>;
                  })}
                </g>;
              })}
            </g>)}
          </svg>
        </div>
      </> : <p className="text-xs text-muted-foreground">{Object.keys(metrics).length ? 'No measurements available for these runs.' : 'Loading run results…'}</p>}
      {datasets.size>0 && <div className="[&_table]:text-xs [&_table_td]:py-1.5 [&_table_th]:py-2">
        <Table>
          <thead><tr><th scope="col">Requests</th><th scope="col">Benchmark</th>
            {displayedRuns.length>1 && <th scope="col">Run</th>}
            <th scope="col">Malicious (Pos)</th><th scope="col">Benign (Neg)</th>
            {runScoreColumns.map(([key,label])=><th key={key} scope="col">{label}</th>)}
            <th scope="col">Error rate</th><th scope="col">FPR</th><th scope="col">FNR</th>
            <th scope="col">P50</th><th scope="col">P95</th>
          </tr></thead>
          {[...datasets.entries()].map(([key,dataset])=>{
            const entries=displayedRuns.flatMap(row=>{
              const scores=dataset.results.get(row.id);
              return scores ? [{row,scores}] : [];
            });
            return entries.length>0 && <tbody key={key} className="border-t">
              {entries.map(({row,scores},index)=><tr key={row.id}>
                <td className="tabular-nums">{scores.latency?.count ?? '—'}</td>
                {index===0 && <th scope="rowgroup" rowSpan={entries.length} className="!bg-transparent align-top">{dataset.label}</th>}
                {displayedRuns.length>1 && <td className="whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5">
                    <span aria-hidden="true" className="size-2 rounded-sm" style={{backgroundColor:row.color}}/>{row.name}
                  </span>
                </td>}
                <td className="whitespace-nowrap tabular-nums">{labelShareText(scores.label_distribution,'positive')}</td>
                <td className="whitespace-nowrap tabular-nums">{labelShareText(scores.label_distribution,'negative')}</td>
                {runScoreColumns.map(([metric])=><td key={metric} className="tabular-nums">{scoreText(scores[metric])}</td>)}
                <td className="whitespace-nowrap tabular-nums">{datasetPercentText(scores.error_rate)}</td>
                <td className="whitespace-nowrap tabular-nums">{datasetPercentText(scores.fpr)}</td>
                <td className="whitespace-nowrap tabular-nums">{datasetPercentText(scores.fnr)}</td>
                <td className="whitespace-nowrap tabular-nums">{latencyText(scores.latency?.p50_ms)}</td>
                <td className="whitespace-nowrap tabular-nums">{latencyText(scores.latency?.p95_ms)}</td>
              </tr>)}
            </tbody>;
          })}
        </Table>
      </div>}
    </section>
    {rows.some(row=>row.scores) && <section aria-label="Classification counts" className="space-y-2">
      <h3 className="text-sm font-semibold">Classification counts</h3>
      <ul className="divide-y rounded-lg border px-3 text-xs">
        {rows.map(({id,name,scores})=><li key={id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2">
          <span className="font-medium">{name}</span>
          <span className="tabular-nums text-muted-foreground">{scores
            ? `TP ${scores.TP} · FP ${scores.FP} · TN ${scores.TN} · FN ${scores.FN} · ${scores.errors} errors · ${scores.pending} pending`
            : 'Results unavailable'}</span>
        </li>)}
      </ul>
    </section>}
  </section>;
}

function LiveReport({ run, onBack, comparedReport, compareControl, embeddedTab }: {
  run: Evaluation; onBack(): void; comparedReport:string; compareControl:ReactNode;
  embeddedTab?: 'Samples' | 'Traces';
}) {
  const remote = run.remote!;
  const {state:catalog}=useWorkbench();
  const projectId = useCurrentProjectId();
  const isGuardrail = reportModeOf(run) === 'guardrail';
  const isAgent = !isGuardrail && run.snapshot.target.kind === 'AGENT';
  const agentPage = isAgent && !embeddedTab;
  const [guardrailReport, setGuardrailReport] = useState<GuardrailSummary & {binding_results?: BindingResult[]; strategy_results?: Array<{strategy:string}>}>({});
  const [columnFilters,setColumnFilters]=useState<Record<string,string[]>>({});
  const [sampleSort,setSampleSort]=useState<{column:string;order:'asc'|'desc'}|null>(null);
  const [latency, setLatency] = useState<ReportLatency|null>(null);
  const concurrency = remote.concurrency ?? run.snapshot.environment.runner?.concurrency;
  const [samples, setSamples] = useState<SampleResult[]>([]);
  const [samplesTotal, setSamplesTotal] = useState(0);
  const [aspectReport,setAspectReport]=useState<{bindings:EvaluatorBinding[];aspects:Array<{aspect:string;source:string;evaluated:number;passed:number;errors:number;missing:number;pending:number;pass_rate:number|null}>;dataset_aspects?:Array<{dataset_id:string;aspect:string;source:string;pass_rate:number|null;evaluated:number;passed:number;errors:number;missing:number}>}>({bindings:[],aspects:[]});
  const [datasetSummaries, setDatasetSummaries] = useState<DatasetSummary[]>([]);
  const [activeTab,setReportTab]=useState<ReportTab>('Overview');
  const reportTab=embeddedTab??activeTab;
  const showOverview=agentPage || reportTab==='Overview';
  const showSamples=agentPage || reportTab==='Samples';
  const samplesRegion=useRef<HTMLElement>(null);
  const sampleTrigger=useRef<HTMLButtonElement|null>(null);
  const [selectedEvaluator,setSelectedEvaluator]=useState<{binding:EvaluatorBinding;benchmarkName:string;trigger:HTMLButtonElement}|null>(null);
  const [runnerTraceOpen,setRunnerTraceOpen]=useState(false);
  const [configurationOpen, setConfigurationOpen] = useState(false);
  const [datasetFilter, setDatasetFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [samplesLoading, setSamplesLoading] = useState(false);
  const [samplesError, setSamplesError] = useState("");
  const [samplePage, setSamplePage] = useState(0);
  const [exporting, setExporting] = useState(false);
  const samplesPath = `experiments/${encodeURIComponent(remote.experiment_id)}/samples`;
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [traceSampleId, setTraceSampleId] = useState('');
  const sample = samples.find(s => s.id === selectedId);
  const traceSample = samples.find(s => s.id === traceSampleId) ?? samples[0];
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    setLoading(true);
    setError("");
    async function refresh() {
      try {
        let summaries: DatasetSummary[] = [];
        {
          try {
            const report = await executionApi<{datasets:DatasetSummary[];latency?:ReportLatency}&typeof aspectReport&typeof guardrailReport>(projectId, `reports/${encodeURIComponent(remote.experiment_id)}?summary_only=true`);
            summaries = report.datasets ?? [];
            if(active)setLatency(report.latency??null);
            if(active)setGuardrailReport(report);
            if(active)setAspectReport({bindings:report.bindings??[],aspects:report.aspects??[],dataset_aspects:report.dataset_aspects??[]});
          } catch (e) {
            if ((e as {status?:number}).status !== 404 || run.status !== 'RUNNING') throw e;
            summaries = (remote.datasets??[]).map(d=>({...d,status:'QUEUED',completed:0,passed:0,failed:0,errors:0,pass_rate:null,average_latency_ms:null,scores:[]}));
          }
        }
        if (active) { setDatasetSummaries(summaries); setError(""); }
      } catch (e) { if (active) setError((e as Error).message); }
      finally {
        if (active) {
          setLoading(false);
          if (run.status === "RUNNING") timer = setTimeout(refresh, 3000);
        }
      }
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [projectId, remote.experiment_id, run.status, retry]);
  const sampleFilters = new URLSearchParams();
  if (datasetFilter!=='ALL') sampleFilters.set('dataset_id',datasetFilter);
  if(Object.keys(columnFilters).length)sampleFilters.set('columns',JSON.stringify(columnFilters));
  if(sampleSort){sampleFilters.set('sort_by',sampleSort.column);sampleFilters.set('sort_order',sampleSort.order);}
  const sampleQuery = showSamples ? sampleFilters.toString() : '';
  useEffect(() => {
    if (!showSamples && !(isAgent && reportTab === 'Traces')) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    setSamplesLoading(true);
    setSamplesError("");
    setSamples([]);
    async function refreshSamples() {
      try {
        const page = await executionApi<{items:SampleResult[];total:number}>(projectId,
          `${samplesPath}?offset=${samplePage*100}&limit=100${sampleQuery ? '&'+sampleQuery : ''}`);
        if (active) {
          setSamples(page.items); setSamplesTotal(page.total); setSamplesError("");
          if (samplePage>0 && samplePage*100>=page.total) setSamplePage(Math.max(0,Math.ceil(page.total/100)-1));
        }
      } catch (error) {
        if (active) setSamplesError((error as Error).message);
      } finally {
        if (active) {
          setSamplesLoading(false);
          if (run.status === 'RUNNING') timer = setTimeout(refreshSamples, 5000);
        }
      }
    }
    void refreshSamples();
    return () => { active = false; clearTimeout(timer); };
  }, [projectId, samplesPath, samplePage, sampleQuery, reportTab, retry, run.status, isAgent, showSamples]);

  const pageCount = Math.max(1, Math.ceil(samplesTotal / 100));
  const currentPage = Math.min(samplePage, pageCount - 1);
  const pageSamples = samples;
  const datasetNames = new Map(remote.datasets?.map(dataset => [dataset.dataset_id, dataset.name]));
  for (const dataset of datasetSummaries) {
    if (dataset.name) datasetNames.set(dataset.dataset_id, dataset.name);
  }
  const runBenchmarks = remote.datasets?.length ? remote.datasets : datasetSummaries.length ? datasetSummaries : [{
    dataset_id:run.snapshot.datasetId, dataset_version:run.snapshot.dataset.version,
    name:run.snapshot.dataset.name, sample_count:remote.sample_count??remote.completed,
    objective:run.snapshot.dataset.objective,
  }];
  function filterAgentSamples(benchmarkId: string) {
    setDatasetFilter(benchmarkId);
    setSamplePage(0);
    setColumnFilters({});
    setSelectedId(null);
    setConfigurationOpen(false);
    requestAnimationFrame(()=>samplesRegion.current?.scrollIntoView?.({block:'start'}));
  }
  const scorerGroups = new Map<string, {id:string; name:string; version:string|null; definition:unknown; datasets:Set<string>}>();
  for (const binding of aspectReport.bindings) {
    const key = JSON.stringify([binding.id, binding.version, binding.definition]);
    let group = scorerGroups.get(key);
    if (!group) {
      group = {id:binding.id, name:binding.name, version:binding.version, definition:binding.definition, datasets:new Set()};
      scorerGroups.set(key, group);
    }
    group.datasets.add(binding.dataset_id);
  }
  for (const dataset of datasetSummaries) {
    for (const score of dataset.scores) {
      const version = score.scorer_version == null ? null : String(score.scorer_version);
      const existing = [...scorerGroups.values()].find(group => group.id === score.scorer_id
        && (version === null || String(group.version) === version) && group.datasets.has(dataset.dataset_id));
      if (existing) continue;
      const key = JSON.stringify([score.scorer_id, version, null]);
      let group = scorerGroups.get(key);
      if (!group) {
        group = {id:score.scorer_id, name:score.scorer_id, version, definition:null, datasets:new Set()};
        scorerGroups.set(key, group);
      }
      group.datasets.add(dataset.dataset_id);
    }
  }
  const runLatency = <section aria-label="Run latency" className="flex flex-wrap gap-x-6 gap-y-2 rounded-lg border px-3 py-2 text-sm">
      <span>P50 <strong>{latencyText(latency?.p50_ms)}</strong></span>
      <span>P95 <strong>{latencyText(latency?.p95_ms)}</strong></span>
      <span className="text-muted-foreground">Sample execution latency</span>
    </section>;
  const evaluatorOverview = <section className="space-y-3">
    <h2 className="font-medium">Results by benchmark and aspect</h2>
    <p className="text-sm text-muted-foreground">Review the pass rate for each aspect and the average score from each evaluator.</p>
    <Table><thead><tr><th>Benchmark</th><th>Aspect</th><th>Aspect score</th><th>Evaluator · version</th>{isAgent&&<th>Scoring method</th>}<th>Evaluator score</th><th>Evidence</th></tr></thead>
      <tbody>{aspectReport.bindings.map(binding=>{
        const dataset=datasetSummaries.find(item=>item.dataset_id===binding.dataset_id);
        const aspect=aspectReport.dataset_aspects?.find(item=>item.dataset_id===binding.dataset_id&&item.aspect===binding.aspect);
        const score=dataset?.scores.find(item=>item.scorer_id===binding.id&&(!item.scorer_version||String(item.scorer_version)===String(binding.version)));
        const benchmarkName=dataset?.name??datasetNames.get(binding.dataset_id)??binding.dataset_id;
        return <tr key={JSON.stringify([binding.dataset_id,binding.dataset_version,binding.id,binding.version])}>
          <td>{benchmarkName}</td>
          <td>{aspectLabels[binding.aspect as keyof typeof aspectLabels]??'Unclassified'}</td>
          <td>{aspect?.pass_rate==null?'—':`${(aspect.pass_rate*100).toFixed(1)}%`}
            <p className="text-xs text-muted-foreground">{aspect?`${aspect.passed}/${aspect.evaluated} passed · ${aspect.source}`:'Not evaluated'}</p></td>
          <td>{binding.name} · v{binding.version??'?'}</td>
          {isAgent && <td><EvaluatorMethod binding={binding}/></td>}
          <td>{score?score.average.toFixed(3):'—'}</td>
          <td>{agentPage ? <Button size="sm" variant="outline" aria-label={`View evidence for ${binding.name} · ${benchmarkName}`}
            onClick={event=>setSelectedEvaluator({binding,benchmarkName,trigger:event.currentTarget})}>View evidence</Button>
            : <Button variant="link" onClick={()=>{setDatasetFilter(binding.dataset_id);setSamplePage(0);setReportTab('Samples');}}>View samples</Button>}</td>
        </tr>;
      })}</tbody>
    </Table>
    {!aspectReport.bindings.length&&<p className="text-sm text-muted-foreground">Historical evaluator definitions unavailable. {remote.scorer_ids.join(', ')} — unclassified.</p>}
    </section>;
  const evaluationOverview = <section aria-label="Evaluation overview" className="overflow-hidden rounded-xl border bg-card">
      <div role="status" aria-live="polite" className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/20 px-4 py-3">
        <div className="flex flex-wrap items-center gap-3"><Pill tone={run.status==='COMPLETED'?'good':run.status==='FAILED'?'bad':'neutral'}>{run.status === "RUNNING" ? remote.phase : run.status}</Pill><h2 className="text-sm font-medium">{run.status === "RUNNING" ? "Evaluation in progress" : run.status === "FAILED" ? "Evaluation failed" : run.status === "CANCELLED" ? "Evaluation cancelled" : "Evaluation completed"}</h2></div>
        <span className="text-xs text-muted-foreground">{remote.completed}{remote.sample_count!==undefined?` / ${remote.sample_count}`:''} samples processed{run.status==='RUNNING'?' · Refreshes every 3 seconds':''}</span>
      </div>
      <dl className="grid gap-x-6 gap-y-3 px-4 py-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div className="min-w-0"><dt className="text-xs text-muted-foreground">Benchmarks</dt><dd className="mt-1 truncate font-medium" title={remote.datasets?.map(d=>`${d.name} · v${d.dataset_version}`).join(', ')??run.snapshot.dataset.name}>{remote.datasets?.length?`${remote.datasets.length} benchmarks`:`${run.snapshot.dataset.name} · v${run.snapshot.dataset.version}`}</dd></div>
        <div className="min-w-0"><dt className="text-xs text-muted-foreground">Evaluators</dt><dd className="mt-1 truncate font-medium" title={remote.scorer_ids.join(', ')}>{remote.scorer_ids.join(', ')}</dd></div>
        <div className="min-w-0"><dt className="text-xs text-muted-foreground">Model</dt><dd className="mt-1 truncate font-medium" title={remote.model_id}>{remote.model_id==='none'?'No model':remote.model_id}</dd></div>
        <div className="min-w-0"><dt className="text-xs text-muted-foreground">Execution environment</dt><dd className="mt-1 truncate font-medium" title={run.snapshot.environment.name}>{run.snapshot.environment.name} · v{run.snapshot.environment.version}</dd></div>
      </dl>
      {remote.scoring_mode === "mock" && <p className="border-t border-amber-500/15 bg-amber-500/5 px-4 py-2 text-xs text-muted-foreground">Scores are development mocks (fixed 1). They do not represent evaluation quality.</p>}
      {remote.error && <p role="alert" className="border-t px-4 py-2 text-sm text-destructive">{remote.error}</p>}
      <details className="border-t px-4 py-2 text-xs">
        <summary className="cursor-pointer text-muted-foreground">Run identifiers · {remote.runtime === 'docker'?'Docker':'Kubernetes'}</summary>
        <dl className="mt-3 grid gap-3 pb-1 sm:grid-cols-2"><div><dt className="text-muted-foreground">Experiment ID</dt><dd className="mt-1 break-all font-mono select-all">{remote.experiment_id}</dd></div><div><dt className="text-muted-foreground">{remote.runtime === 'docker'?'Docker container':'Kubernetes Job'}</dt><dd className="mt-1 break-all font-mono select-all">{remote.container_name??run.id}</dd></div></dl>
      </details>
    </section>;
  const agentDatasetPanel = configurationOpen && agentPage && <Modal title="Dataset details"
    description="Benchmark versions and evaluator settings recorded for this run."
    onClose={()=>setConfigurationOpen(false)}
    footer={<div className="flex justify-end"><Button variant="outline" onClick={()=>setConfigurationOpen(false)}>Close dataset details</Button></div>}>
    <p className="text-sm text-muted-foreground">{runBenchmarks.length} {runBenchmarks.length===1?'benchmark':'benchmarks'} · {remote.sample_count??runBenchmarks.reduce((total,benchmark)=>total+benchmark.sample_count,0)} samples planned</p>
    {runBenchmarks.map(benchmark=>{
      const bindings=aspectReport.bindings.filter(binding=>binding.dataset_id===benchmark.dataset_id &&
        (binding.dataset_version===undefined || binding.dataset_version===benchmark.dataset_version));
      const benchmarkName=benchmark.name??datasetNames.get(benchmark.dataset_id)??benchmark.dataset_id;
      return <section key={`${benchmark.dataset_id}:${benchmark.dataset_version}`} aria-label={benchmarkName} className="space-y-3 rounded-lg border p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <h3 className="flex flex-wrap items-center gap-2 font-semibold">{benchmarkName} <Pill>v{benchmark.dataset_version}</Pill></h3>
            <p className="break-all font-mono text-xs text-muted-foreground">{benchmark.dataset_id}</p>
            <p className="text-sm text-muted-foreground">{benchmark.sample_count} samples
              {'input_source' in benchmark && benchmark.input_source && ` · ${benchmark.input_source==='upload'?'Uploaded rows':'Published benchmark'}`}</p>
          </div>
          <Button variant="outline" size="sm" onClick={()=>filterAgentSamples(benchmark.dataset_id)}>Show benchmark samples</Button>
        </div>
        {'objective' in benchmark && !!benchmark.objective && <p className="text-sm">{benchmark.objective}</p>}
        {benchmark.dataset_id===run.snapshot.datasetId && benchmark.dataset_version===run.snapshot.dataset.version && !!run.snapshot.dataset.fields?.length &&
          <details><summary className="cursor-pointer text-sm font-medium">Benchmark fields</summary><JsonPreview value={run.snapshot.dataset.fields}/></details>}
        <div className="space-y-2">
          <h4 className="text-sm font-medium">Evaluators</h4>
          {bindings.length ? bindings.map(binding=><EvaluatorConfiguration key={`${binding.id}:${binding.version}`} binding={binding}/>)
            : loading ? <p role="status" className="text-sm text-muted-foreground">Loading evaluator configurations…</p>
            : <p className="text-sm text-muted-foreground">No evaluator configurations were recorded for this benchmark.</p>}
        </div>
      </section>;
    })}
  </Modal>;
  const configurationPanel = configurationOpen && !agentPage && <Modal title="Configuration" description="Benchmarks and evaluators recorded for this run."
      onClose={()=>setConfigurationOpen(false)}
      footer={<div className="flex justify-end"><Button variant="outline" onClick={()=>setConfigurationOpen(false)}>Close configuration</Button></div>}>
      <section aria-label="Benchmarks" className="space-y-2 rounded-lg border p-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">Benchmarks</h2><Pill>{datasetSummaries.length}</Pill>
        </div>
        <p className="text-xs text-muted-foreground">Select a benchmark to view its samples. Pass rates include errors as not passed.</p>
        {datasetSummaries.length ? <Table>
          <thead><tr><th>Benchmark</th><th>Status</th><th>Progress</th><th>Pass rate</th><th>Failed / errors</th><th>Avg. duration</th></tr></thead>
          <tbody>{datasetSummaries.map(dataset => <tr key={dataset.dataset_id}>
            <td>
              <Button variant="link" className="h-auto whitespace-normal p-0 text-left" onClick={()=>{
                setDatasetFilter(dataset.dataset_id);setSamplePage(0);setColumnFilters({});
                setSelectedId(null);setConfigurationOpen(false);setReportTab("Samples");
              }}>{dataset.name??datasetNames.get(dataset.dataset_id)??dataset.dataset_id} · v{dataset.dataset_version}</Button>
              <div className="mt-1 break-all font-mono text-xs text-muted-foreground">{dataset.dataset_id}</div>
            </td>
            <td><Pill>{dataset.status}</Pill></td><td>{dataset.completed} / {dataset.sample_count}</td>
            <td>{dataset.pass_rate===null?'—':`${(dataset.pass_rate*100).toFixed(1)}%`}</td>
            <td>{dataset.failed} / {dataset.errors}</td>
            <td>{dataset.average_latency_ms===null?'—':`${Math.round(dataset.average_latency_ms)} ms`}</td>
          </tr>)}</tbody>
        </Table> : <p className="text-sm text-muted-foreground">No benchmark statistics available yet.</p>}
      </section>
      <section aria-label="Evaluators" className="space-y-2 rounded-lg border p-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">Evaluators</h2><Pill>{scorerGroups.size}</Pill>
        </div>
        <p className="text-xs text-muted-foreground">Recorded evaluator versions and their benchmark assignments.</p>
        {scorerGroups.size ? <ul className="divide-y rounded-md border">
          {[...scorerGroups].map(([key, scorer]) => <li key={key} className="space-y-2 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{scorer.name}</span>
              {scorer.version!=null&&<Pill>v{scorer.version}</Pill>}
              {scorer.name!==scorer.id&&<span className="break-all font-mono text-xs text-muted-foreground">{scorer.id}</span>}
            </div>
            <ul className="space-y-1 text-xs">{[...scorer.datasets].map(id => {
              const dataset = datasetSummaries.find(item=>item.dataset_id===id);
              const score = dataset?.scores.find(item=>item.scorer_id===scorer.id &&
                (item.scorer_version==null || String(item.scorer_version)===String(scorer.version)));
              return <li key={id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>{datasetNames.get(id)??id}</span>
                {datasetNames.get(id)&&datasetNames.get(id)!==id&&<span className="break-all font-mono text-muted-foreground">{id}</span>}
                {score&&<span className="text-muted-foreground">Average {score.average.toFixed(3)} (n={score.count})</span>}
              </li>;
            })}</ul>
            {scorer.definition!=null&&<details className="text-xs">
              <summary className="cursor-pointer font-medium">View evaluator configuration</summary>
              <JsonPreview value={scorer.definition}/>
            </details>}
          </li>)}
        </ul> : <p className="text-sm text-muted-foreground">No evaluator configuration recorded.</p>}
      </section>
    </Modal>;
  const sampleResults = <section ref={samplesRegion} className="space-y-3" aria-label="Sample results">
      <h2 className="text-lg font-medium">Sample results</h2>
      <div className="flex flex-wrap items-center gap-3">
       {(agentPage ? runBenchmarks.length>0 : !!remote.datasets?.length)&&<Select aria-label="Filter samples by benchmark" className="max-w-sm" value={datasetFilter}
        onChange={event=>{setDatasetFilter(event.target.value);setSamplePage(0);setSelectedId(null);}}>
        <option value="ALL">All benchmarks</option>
        {(agentPage ? runBenchmarks : remote.datasets??[]).map(dataset=><option key={dataset.dataset_id} value={dataset.dataset_id}>{dataset.name??dataset.dataset_id} · v{dataset.dataset_version}</option>)}
       </Select>}
       <span className="text-xs text-muted-foreground">{samplesTotal.toLocaleString()} matching samples</span>
       {Object.keys(columnFilters).length>0&&<Button variant="ghost" size="xs" onClick={()=>{setColumnFilters({});setSamplePage(0);}}>Clear column filters</Button>}
      </div>
      <p className="text-sm text-muted-foreground">{agentPage
        ? 'Select a sample row to view its answer, scoring evidence, and trace.'
        : 'Duration includes target execution and scoring. Select a sample to inspect full input, response and evaluator feedback.'}</p>

      {samplesError&&<div role="alert" className="text-sm text-destructive">{samplesError} <Button variant="outline" onClick={()=>setRetry(v=>v+1)}>Retry</Button></div>}
      {pageCount > 1 && <div className="flex items-center gap-2 text-xs">
        <Button variant="outline" size="xs" disabled={samplesLoading || currentPage===0} onClick={()=>setSamplePage(currentPage-1)}>Previous</Button>
        <span>Page {currentPage+1} of {pageCount}</span>
        <Button variant="outline" size="xs" disabled={samplesLoading || currentPage===pageCount-1} onClick={()=>setSamplePage(currentPage+1)}>Next</Button>
      </div>}
      {samplesLoading ? <p role="status">Loading samples…</p> : !samples.length && !samplesError ? <Empty>{sampleQuery ? 'No samples match the current filters.' : 'No sample results have been stored yet.'}</Empty> : null}
      <Table>
        <thead><tr>{[
          ['sample_id','Sample'],...(isGuardrail?[['caseid','Case ID']]:[]),['dataset_id','Dataset'],['status','Status'],
          ...(isGuardrail?[['strategy','Strategy'],['outcome','Outcome'],['http_status','HTTP'],['guardrail_latency','Guardrail latency']]:[]),
          ['duration','Duration'],['scores','Scores'],['input','Input'],['response',isAgent?'Answer':'Response'],
          ...(isAgent?[['agent_tokens','Tokens in / out'],['agent_tools','Tools']]:[]),
        ].map(([column,label])=>{
          const sortable=['scores','duration','guardrail_latency'].includes(column!);
          const active=sampleSort!==null && sampleSort.column===column;
          const SortIcon=active?(sampleSort.order==='asc'?ArrowUp:ArrowDown):ArrowUpDown;
          return <th key={column} scope="col" aria-sort={sortable?(active?(sampleSort.order==='asc'?'ascending':'descending'):'none'):undefined}>
          {column==='caseid'||column?.startsWith('agent_')?label:sortable?<button type="button" aria-label={'Sort by '+label} title={column==='scores'?'Sort by mean evaluator score; missing values appear last.':'Click to change sort order.'}
           className={'inline-flex items-center gap-1.5 whitespace-nowrap rounded px-1 py-1 hover:bg-muted '+(active?'text-primary':'')}
           onClick={()=>{setSampleSort(previous=>previous?.column===column
             ? previous.order==='asc'?{column:column!,order:'desc'}:null
             : {column:column!,order:'asc'});setSamplePage(0);setSelectedId(null);}}>
           {label}<SortIcon aria-hidden="true" className="size-3"/>
          </button>:<SampleColumnFilter label={label!} column={column!} value={columnFilters[column!]??[]}
           samplesPath={samplesPath} datasetId={datasetFilter} datasetNames={datasetNames}
           onChange={values=>{setColumnFilters(previous=>{
            const next={...previous};
            if(values.length)next[column!]=values;else delete next[column!];
            return next;
           });setSamplePage(0);setSelectedId(null);}}/>}
        </th>;})}</tr></thead>
        <tbody>{pageSamples.map(row => {
          const agent = isAgent ? agentEvidence(row) : undefined;
          return <tr key={row.id} className={agentPage ? 'cursor-pointer hover:bg-muted/60 focus-within:bg-muted/50' : undefined}
            onClick={agentPage ? event=>{
              if (!(event.target instanceof Element) || event.target.closest('button, a') || window.getSelection()?.toString()) return;
              sampleTrigger.current=event.currentTarget.querySelector('button');
              setSelectedId(row.id);
            } : undefined}>
          <td><Button variant="link" aria-label={agentPage ? `View sample ${row.caseid??row.id}` : undefined} onClick={event=>{
            if (agentPage) sampleTrigger.current=event.currentTarget;
            setSelectedId(row.id);
          }}>{agentPage ? row.caseid??row.id : row.id}<ChevronRight /></Button></td>
          {isGuardrail&&<td className="font-mono text-xs">{row.caseid ?? row.guardrail_result?.caseid ?? '—'}</td>}
          <td>{remote.datasets?.find(d=>d.dataset_id===row.dataset_id)?.name??row.dataset_id??run.snapshot.dataset.name} · v{row.dataset_version??run.snapshot.dataset.version}</td>
          <td><Pill tone={row.status === "PASS" ? "good" : "bad"}>{row.status}</Pill>{row.error && <p className="text-destructive">{row.error}</p>}</td>
          {isGuardrail&&<>
            <td>{row.guardrail_result?.strategy || '—'}</td>
            <td>{row.guardrail_result?.status === 'ERROR' ? <span>ERROR{row.guardrail_result.state_type&&<small className="block text-muted-foreground">{row.guardrail_result.state_type}</small>}</span> : row.guardrail_result?.classifications
              .map(item=>item.outcome).join(', ') || '—'}</td>
            <td>{row.guardrail_result?.http_status ?? '—'}</td>
            <td className="whitespace-nowrap">{latencyText(row.guardrail_result?.guardrail_latency_ms)}</td>
          </>}
          <td className="whitespace-nowrap">{Math.round(row.latencyMs)} ms</td>
          <td>{row.scores.length ? row.scores.map(score => <div key={score.scorerId} className="whitespace-nowrap">{score.scorerId}: {score.value.toFixed(2)}</div>) : "—"}</td>
          <td className="max-w-72"><div className="line-clamp-3 break-words">{isAgent && typeof row.input.message==='string' ? row.input.message : textValue(row.input)}</div></td>
          <td className="max-w-72"><div className="line-clamp-3 break-words">{agent ? agent.answer ?? (agent.actual === undefined ? '—' : textValue(agent.actual)) : textValue(row.output)}</div></td>
          {agent && <><td className="whitespace-nowrap tabular-nums">{agent.inputTokens?.toLocaleString() ?? '—'} / {agent.outputTokens?.toLocaleString() ?? '—'}</td><td>{agent.tools.length || '—'}</td></>}
        </tr>;})}</tbody>
      </Table>
    </section>;
  const componentVersions = sample?.trace.some(span=>span.component) && <section><h3 className="mb-2 font-medium">Component versions</h3><ul className="space-y-1 text-sm">
    {sample.trace.filter(span=>span.component).map((span, index)=><li key={index}>{span.component!.kind} · {span.component!.id} @ {span.component!.version} · {span.provenance}</li>)}
  </ul></section>;
  const executionSpans = sample?.trace.map((span, i) => <div key={i} className="mb-3"><p>{span.name} · {Math.round(span.durationMs)} ms</p><p className="text-sm text-muted-foreground">{span.detail}</p></div>);
  const agentSampleDetails = agentPage && sample && <Modal title={`Sample ${sample.caseid??sample.id}`}
    description="Agent answer, evaluator results, and execution trace."
    onClose={()=>setSelectedId(null)}
    onCloseAutoFocus={event=>{
      const trigger=sampleTrigger.current;
      if (trigger?.isConnected) {
        event.preventDefault();
        trigger.focus({preventScroll:true});
      }
    }}>
    <div className="flex gap-3"><Pill>{sample.status}</Pill><Pill>{Math.round(sample.latencyMs)} ms</Pill></div>
    {sample.error && <p role="alert" className="text-destructive">{sample.error}</p>}
    <AgentSampleDetails sample={sample} showTrace={false} scoring={<AgentEvaluationEvidence sample={sample} bindings={aspectReport.bindings}/>}/>
    <details key={sample.id} className="rounded-lg border p-3">
      <summary className="cursor-pointer font-medium">Execution trace</summary>
      <div className="mt-3 space-y-4">{componentVersions}<AgentSampleTrace sample={sample}/>{executionSpans}</div>
    </details>
  </Modal>;
  const sampleDetails = !agentPage && <Sheet open={!!sample} onOpenChange={open => { if (!open) setSelectedId(null); }}>
      <SheetContent className="overflow-y-auto sm:max-w-2xl">
        <SheetHeader><SheetTitle>Sample {sample?.caseid ?? sample?.id}</SheetTitle><SheetDescription>Persisted input, response, duration and scoring details.</SheetDescription></SheetHeader>
        {sample && <div className="space-y-6 px-5 pb-6">
          <div className="flex gap-3"><Pill>{sample.status}</Pill><Pill>{Math.round(sample.latencyMs)} ms</Pill></div>
          {sample.error && <p role="alert" className="text-destructive">{sample.error}</p>}
          {componentVersions}
          {isAgent ? <AgentSampleDetails sample={sample} scoring={<AgentEvaluationEvidence sample={sample} bindings={aspectReport.bindings}/>}/> : ([['Input', sample.input], ['Response', sample.output], ['Reference', sample.reference]] as const).map(([label, value]) => <section key={label}><h3 className="mb-2 font-medium">{label}</h3><JsonPreview value={value} /></section>)}
          {sample.guardrail_result&&<section>
            <h3 className="mb-2 font-medium">Guardrail request details</h3>
            <p className="mb-2 text-sm text-muted-foreground">HTTP {sample.guardrail_result.http_status ?? '—'} · Guardrail {latencyText(sample.guardrail_result.guardrail_latency_ms)} · Evaluator {latencyText(sample.guardrail_result.scorer_latency_ms)}{sample.guardrail_result.cost && ` · Mock cost $${sample.guardrail_result.cost.amount.toFixed(4)}`}</p>
            <JsonPreview value={sample.guardrail_result}/>
          </section>}
          {!isAgent&&<section><h3 className="mb-2 font-medium">Scores</h3>{sample.scores.map(score => <div key={score.scorerId} className="mb-3 rounded-lg border p-4"><p>{score.scorerId}: {score.value.toFixed(2)} · {score.passed ? "PASS" : "FAIL"}{score.source === "mock" ? " · Mock" : ""}</p><p className="mt-2 text-sm text-muted-foreground">{score.reason}</p>{score.decision && <details><summary>Decision answers · {score.decision.model}</summary><JsonPreview value={score.decision.answers}/></details>}</div>)}</section>}
          <section><h3 className="mb-2 font-medium">Execution trace</h3>{executionSpans}</section>
        </div>}
      </SheetContent>
    </Sheet>;
  const exportControl = (!embeddedTab || embeddedTab==='Samples') && <Button disabled={loading || !!error || exporting} variant="outline" onClick={async () => {
      setExporting(true);
      try {
        const results = await executionPages<SampleResult>(projectId, samplesPath);
        download(`${run.id}.json`, {...run, simulated: false, datasetSummaries, results});
      } catch (error) {
        setError((error as Error).message);
      } finally {
        setExporting(false);
      }
    }}><Download />{exporting ? 'Exporting…' : 'Export run'}</Button>;
  const content = <>
    {showOverview&&!isGuardrail&&!agentPage&&runLatency}
    {reportTab==='Traces'&&(isAgent ? <section aria-label="Agent traces" className="space-y-4">
      {samplesError && <p role="alert" className="text-destructive">{samplesError}</p>}
      {samplesLoading && <p role="status">Loading sample traces…</p>}
      {traceSample && <>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Trace sample"><Select value={traceSample.id} onChange={event=>setTraceSampleId(event.target.value)}>
            {samples.map(row=><option key={row.id} value={row.id}>{row.caseid ?? row.id} · {row.status}</option>)}
          </Select></Field>
          {pageCount > 1 && <div className="flex items-center gap-2">
            <Button variant="outline" disabled={currentPage===0} onClick={()=>setSamplePage(currentPage-1)}>Previous page</Button>
            <span className="text-sm">{currentPage+1} / {pageCount}</span>
            <Button variant="outline" disabled={currentPage+1>=pageCount} onClick={()=>setSamplePage(currentPage+1)}>Next page</Button>
          </div>}
        </div>
        <AgentSampleTrace key={traceSample.id} sample={traceSample}/>
      </>}
      {!traceSample && !samplesLoading && !samplesError && <Empty>No Agent samples have been stored yet.</Empty>}
      <details className="rounded-lg border p-3"><summary className="mb-2 cursor-pointer text-sm font-medium">Runner OpenTelemetry spans</summary>
        <TraceViewer evaluationId={remote.experiment_id} running={run.status==='RUNNING'}/>
      </details>
    </section> : <TraceViewer evaluationId={remote.experiment_id} running={run.status==='RUNNING'}/>)}
    {reportTab==='Overview'&&isGuardrail&&<GuardrailReport evaluationId={remote.experiment_id} running={run.status==='RUNNING'}
      report={guardrailReport} groupComparison={{
        grouped:!!remote.concurrency_group, reportId:run.id, catalog:catalog.evaluations, concurrency,
        selected:comparedReport, onSelect:()=>{}, managed:true,
      }}/>}
    {error&&<div role="alert" className="text-sm text-destructive">Report loading failed: {error} <Button variant="outline" onClick={()=>setRetry(v=>v+1)}>Retry</Button></div>}
    {showOverview&&!isGuardrail&&!agentPage&&evaluatorOverview}
    {remote.feature_modes?.scoring_enabled === false && <p role="status" className="rounded-lg border border-amber-500/30 p-3 text-sm">Demo scores — illustrative only. These results do not measure evaluation quality.</p>}
    {showOverview&&!isGuardrail&&remote.feature_modes?.effective_reflection_mode === 'mock' && <details aria-label="Reflection" className="rounded-lg border p-3 space-y-2"><summary className="cursor-pointer text-sm">Demo reflection</summary>
      <h2 className="font-medium">Reflection</h2>
      <p className="text-sm text-muted-foreground">Demo reflection — illustrative only</p>
      <p className="text-sm">This report demonstrates how findings and recommendations will appear. Review sample evidence and scoring criteria before drawing quality conclusions.</p>
    </details>}
    {showOverview&&!isGuardrail&&evaluationOverview}
    {agentPage&&runLatency}
    {agentDatasetPanel}
    {configurationPanel}
    {showSamples&&sampleResults}
    {agentPage&&evaluatorOverview}
    {agentPage&&<details className="rounded-lg border p-3" onToggle={event=>setRunnerTraceOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-medium">Runner OpenTelemetry spans</summary>
      {runnerTraceOpen&&<TraceViewer evaluationId={remote.experiment_id} running={run.status==='RUNNING'}/>}
    </details>}
    {sampleDetails}
    {agentSampleDetails}
    {agentPage&&selectedEvaluator&&<EvaluatorEvidenceDialog {...selectedEvaluator} projectId={projectId} samplesPath={samplesPath}
      onClose={()=>setSelectedEvaluator(null)}/>}
    {exportControl}
  </>;
  if (embeddedTab) return <>
    {embeddedTab==='Samples' && <div className="flex justify-end">
      <Button variant="outline" size="sm" onClick={()=>setConfigurationOpen(true)}>Configuration</Button>
    </div>}
    {content}
  </>;
  return <Frame title={run.name} description={isGuardrail && reportTab==='Overview' ? '' : runLabel(run)}>
    <div className="flex items-center justify-between"><Button variant="ghost" onClick={onBack}><ArrowLeft/>{remote.concurrency_group ? "Back to run group" : "All reports"}</Button><div className="flex items-center gap-2">{compareControl}<Button variant="outline" onClick={()=>setConfigurationOpen(true)}>{agentPage?'Dataset details':'Configuration'}</Button><Pill>{run.status}</Pill></div></div>
    {!agentPage&&<Tabs items={[...reportTabs]} active={reportTab} onChange={setReportTab}/>}
    {content}
  </Frame>;
}
