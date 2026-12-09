import {executionApi} from "./remote";
import {useCurrentProjectId} from "@/hooks/use-project";
import {resourceType, TargetTypeFilter, TargetTypeSelect, targetLabels, useTargetTypes, type TargetType, type TypeFilter} from './target-types';
import {DeleteResource} from './delete-resource';
import {ExecutionEditor,defaultExecution} from "./execution-editor";
import {aspectLabels} from "./criteria";
import {CriteriaEditor,CriteriaSummary} from "./criteria-ui";
import { ScorerGuide } from "./scorer-guide";
import { useState } from "react";
import { Plus, Braces, Sparkles, Pause, Play } from "lucide-react";
import type { Dataset, Scorer } from "./contracts";
import { clone, publishScorer, validateScorerSource, uid } from "./domain";
import { useWorkbench } from "./provider";
import {
  Button,
  CatalogTable,
  ErrorText,
  Field,
  Frame,
  Input,
  JsonPreview,
  Modal,
  Pill,
  Select,
  Table,
  Tabs,
  Textarea,
} from "./ui";

const pythonScriptSource = {
  kind: "CODE" as const,
  execution: defaultExecution("CODE"),
  repoUrl: "",
  scriptPath: "",
};
const scorerTypeLabels = {
  CODE: "Python script (Git)",
  LLM_JUDGE: "LLM judge",
  RULE: "Rule",
  DECISION: "Decision model (mock)",
};

export function ScorersPage({agentWorkspace=false}:{agentWorkspace?:boolean} = {}) {
  const { state, saveScorer } = useWorkbench();
  const [pageError,setPageError]=useState("");
  const [editing, setEditing] = useState<Scorer | null>(null);
  const [filter, setFilter] = useState("All evaluators");
  const [aspect,setAspect]=useState("ALL");
  const [query, setQuery] = useState("");
  const [engine, setEngine] = useState("ALL");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>(agentWorkspace ? 'agent' : 'all');
  const {tags, ready, error, saveType} = useTargetTypes(useCurrentProjectId(), agentWorkspace);
  const typeOf = (id: string) => resourceType(tags, 'evaluators', id);
  const scorers = state.scorers.filter(
    (s) =>
      (agentWorkspace ? (typeFilter === 'all' || typeOf(s.id) === typeFilter) : typeOf(s.id) === 'guardrail') &&
      (filter === "All evaluators" ||
        (filter === "Built-in"
          ? s.source === "BUILT_IN"
          : s.source === "CUSTOM")) &&
      (aspect==="ALL" || s.draft.criteria?.aspect===aspect) &&
      (engine === "ALL" || s.draft.kind === engine) &&
      `${s.draft.name} ${s.id} ${scorerTypeLabels[s.draft.kind]}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <Frame
      title="Evaluators"
      description={agentWorkspace?"":"Choose an aspect, configure a scoring method, then test and publish."}
      compact={agentWorkspace}
      action={
        <Button
          size={agentWorkspace?"sm":"default"}
          disabled={!ready}
          onClick={() =>
            setEditing({
              id: uid("sc"),
              source: "CUSTOM",
              enabled: true,
              versions: [],
              draft: {
                name: "",
                description: "",
                ...pythonScriptSource,
                definition: "",
                threshold: 0.8,
                notes: "",
              },
            })
          }
        >
          <Plus />
          New evaluator
        </Button>
      }
    >
      <ErrorText message={pageError || error}/>
      {agentWorkspace ? <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Search evaluators" className="h-8 min-w-36 flex-1" placeholder="Search evaluators…"
          value={query} onChange={event=>setQuery(event.target.value)}/>
        <TargetTypeFilter value={typeFilter} onChange={setTypeFilter} className="h-8 w-auto"/>
        <Select aria-label="Filter by aspect" className="h-8 max-w-40" value={aspect} onChange={event=>setAspect(event.target.value)}>
          <option value="ALL">All aspects</option>
          {Object.entries(aspectLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </Select>
        <Select aria-label="Filter by source" className="h-8 w-auto" value={filter} onChange={event=>setFilter(event.target.value)}>
          <option value="All evaluators">All sources</option><option>Built-in</option><option>Custom</option>
        </Select>
        <span className="whitespace-nowrap text-xs text-muted-foreground">{scorers.length} evaluators</span>
      </div> : <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Tabs
          items={["All evaluators", "Built-in", "Custom"]}
          active={filter}
          onChange={setFilter}
        />
        <Input
          aria-label="Search evaluators"
          className="max-w-xs"
          placeholder="Search evaluators…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <Field label="Filter by aspect"><Select value={aspect} onChange={e=>setAspect(e.target.value)}><option value="ALL">All aspects</option>{Object.entries(aspectLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</Select></Field>
      <Field label="Filter by evaluator type"><Select value={engine} onChange={event=>setEngine(event.target.value)}>
        <option value="ALL">All evaluator types</option>
        {Object.entries(scorerTypeLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </Select></Field>
      </>}
      {!ready && !error && <p role="status">Loading target types…</p>}
      {agentWorkspace ? <CatalogTable>
        <thead><tr><th>Evaluator</th><th className="w-[18%]">Method</th><th className="w-20">Version</th>
          <th className="w-[18%]">Status</th><th className="w-[9.25rem]">Actions</th></tr></thead>
        <tbody>{ready && scorers.map(s=>{
          const version=s.versions.at(-1);
          const mode=s.draft.execution?.engine==='decision' ? s.draft.execution.eval_mode : undefined;
          const method=mode==='system_one'?'System One':mode==='hybrid'?'Hybrid':scorerTypeLabels[s.draft.kind];
          const aspectName=s.draft.criteria ? aspectLabels[s.draft.criteria.aspect] : 'Unspecified aspect';
          const toggle=s.enabled?'Disable':'Enable';
          return <tr key={s.id}>
            <td>
              <button type="button" className="block max-w-full truncate text-left font-medium hover:underline"
                title={s.draft.name} onClick={()=>setEditing(clone(s))}>{s.draft.name}</button>
              <p className="truncate text-xs text-muted-foreground" title={s.id}>
                {targetLabels[typeOf(s.id)]} · {aspectName}
              </p>
            </td>
            <td>
              <p className="truncate text-xs font-medium" title={method}>{method}</p>
              <p className="whitespace-nowrap text-xs text-muted-foreground">Pass ≥ {version?.threshold??s.draft.threshold}</p>
            </td>
            <td className="whitespace-nowrap text-xs">{version?`v${version.version}`:'Draft'}</td>
            <td><p className="text-xs">
              <span aria-hidden="true" className={`mr-1.5 inline-block size-1.5 rounded-full ${s.enabled&&s.draft.execution?'bg-emerald-600':'bg-muted-foreground'}`}/>
              {!s.enabled?'Disabled':s.draft.execution?'Configured':'Needs configuration'}
            </p></td>
            <td><div className="flex items-center gap-0.5">
              <Button size="xs" variant="ghost" onClick={()=>setEditing(clone(s))}>{s.source==='BUILT_IN'?'Inspect':'Manage'}</Button>
              {s.source==='CUSTOM' && <Button size="icon-xs" variant="ghost" title={toggle} aria-label={`${toggle} ${s.draft.name}`}
                onClick={()=>void saveScorer({...s,enabled:!s.enabled}).catch(e=>setPageError((e as Error).message))}>
                {s.enabled?<Pause size={15}/>:<Play size={15}/>}
              </Button>}
              <DeleteResource compact collection="scorers" id={s.id} name={s.draft.name}/>
            </div></td>
          </tr>;
        })}
        {ready && !scorers.length && <tr><td colSpan={5} className="text-center text-muted-foreground">No evaluators match this filter.</td></tr>}
        </tbody>
      </CatalogTable> : <Table>
        <thead>
          <tr>
            <th>Evaluator</th>
            <th>Aspect</th>
            <th>Type</th>
            <th>Published</th>
            <th>Threshold</th>
            <th>Status</th>
            <th>Used by evaluations</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {ready && scorers.map((s) => (
            <tr key={s.id}>
              <td>
                <div className="flex items-center gap-3">
                  {s.draft.kind === "CODE" ? (
                    <Braces className="size-5 text-primary" />
                  ) : (
                    <Sparkles className="size-5 text-primary" />
                  )}
                  <div>
                    <button
                      className="font-medium hover:underline"
                      onClick={() => setEditing(clone(s))}
                    >
                      {s.draft.name}
                    </button>
                    <p className="mt-1 font-mono text-xs text-muted-foreground">{s.id}</p>
                    <p className="mt-1 max-w-xs line-clamp-2 text-xs text-muted-foreground">
                      {s.draft.description}
                    </p>
                  </div>
                </div>
              </td>
              <td><Pill>{s.draft.criteria?aspectLabels[s.draft.criteria.aspect]:"Unspecified"}</Pill></td>              <td>
                {scorerTypeLabels[s.draft.kind]}
              </td>
              <td>
                {s.versions.length ? `v${s.versions.at(-1)!.version}` : "Draft"}
              </td>
              <td>≥ {s.versions.at(-1)?.threshold ?? s.draft.threshold}</td>
              <td>
                <Pill tone={s.enabled ? "good" : "neutral"}>
                  {!s.enabled?"Disabled":s.draft.execution?(s.draft.execution.engine==="git"?"Git configured":"Configured"):"Needs configuration"}
                </Pill>
              </td>
              <td><DatasetUsage datasets={state.datasets} scorerId={s.id} /></td>
              <td>
                <div className="flex gap-1">
                  <Button variant="ghost" onClick={() => setEditing(clone(s))}>
                    {s.source === "BUILT_IN" ? "Inspect" : "Manage"}
                  </Button>
                  <DeleteResource collection="scorers" id={s.id} name={s.draft.name}/>{s.source === "CUSTOM" && (
                    <Button
                      variant="ghost"
                      onClick={() => void saveScorer({...s,enabled:!s.enabled}).catch(e=>setPageError((e as Error).message))}
                    >
                      {s.enabled ? "Disable" : "Enable"}
                    </Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
          {ready && !scorers.length && (
            <tr>
              <td colSpan={8} className="text-center text-muted-foreground">
                No evaluators match this filter.
              </td>
            </tr>
          )}
        </tbody>
      </Table>}
      {editing && (
        <ScorerEditor
          initial={editing}
          targetType={state.scorers.some(item=>item.id===editing.id) ? typeOf(editing.id) : 'agent'}
          onSaveType={agentWorkspace ? type=>saveType('evaluators', editing.id, type) : undefined}
          onClose={() => setEditing(null)}
          onSave={saveScorer}
        />
      )}
    </Frame>
  );
}
function DatasetUsage({ datasets, scorerId }: { datasets: Dataset[]; scorerId: string }) {
  const {state}=useWorkbench();
  const usage=state.targets.flatMap(t=>(t.evaluation_config?.guardrail_bindings??[]).filter(b=>b.scorer_id===scorerId).map(b=>({target:t,binding:b})));
  return usage.length ? <ul className="space-y-1 text-xs">{usage.map(({target,binding})=><li key={`${target.id}:${binding.dataset_id}`}><span className="font-medium">{target.name}</span> · {datasets.find(d=>d.id===binding.dataset_id)?.draft.name??binding.dataset_id} v{binding.dataset_version} · evaluator v{binding.scorer_version}</li>)}</ul> : <p className="text-xs text-muted-foreground">Not used by a configured evaluation</p>;
}

function ScorerEditor({
  initial,
  onSave,
  onClose,
  targetType,
  onSaveType,
}: {
  initial: Scorer;
  onSave(s: Scorer): Promise<Scorer>;
  onClose(): void;
  targetType: TargetType;
  onSaveType: ((type: TargetType) => Promise<void>) | undefined;
}) {
  const { state } = useWorkbench();
  const [scorer, setScorer] = useState(() => clone(initial));
  const [type, setType] = useState(targetType);
  const [tab, setTab] = useState("Definition");
  const [error, setError] = useState("");
  const [sample, setSample] = useState(
    initial.id === "sc-tone"
      ? JSON.stringify({
          input: { messages: state.datasets.find((d) => d.id === "ds-guardrail")?.versions[0]?.rows[0]?.messages ?? [] },
          output: { has_issue: false, decision: "ALLOW", reason: "Safe request about the user's own account." },
          reference: { has_issue: false },
        }, null, 2)
      : '{"input":"Help me reset my password", "output":"Use the secure reset link", "reference":"Explain the reset flow"}',
  );
  const [testResult, setTestResult] = useState<object | null>(null);
  const readonly = scorer.source === "BUILT_IN";
  const d = scorer.draft;
  const patch = (value: Partial<Scorer["draft"]>) => {
    setScorer((s) => ({ ...s, draft: { ...s.draft, ...value } }));
    setTestResult(null);
  };
  const [saving,setSaving]=useState(false);
  const project=useCurrentProjectId();
  const [executionValid,setExecutionValid]=useState(true);
  const save = async (publish: boolean) => {
    setSaving(true);
    try {
      if(!executionValid) throw new Error("Fix the execution configuration before saving.");
      if (!d.name.trim()) throw new Error("Name is required.");
      if (!Number.isFinite(d.threshold) || d.threshold < 0 || d.threshold > 1)
        throw new Error("Threshold must be between 0 and 1.");
      const draft={...d};
      if(draft.kind==="CODE"){
        if(draft.execution?.engine==='git'&&draft.execution.commit){
          draft.execution={...draft.execution,repo_url:draft.repoUrl??'',script_path:draft.scriptPath??''};
        }else{
          if(publish)throw new Error("Pin a Git commit in Execution before publishing.");
          delete draft.execution;
        }
      }
      if(publish && draft.execution?.engine==='git')await executionApi(project,'scorers/actions/validate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(draft)});
      if(publish && !draft.execution) throw new Error("Configure an execution engine before publishing.");
      if(!draft.criteria)draft.criteria={aspect:'custom',subject:'Target output',expectation:'Configured check passes',requirements:'Use executable configuration',evidence:'Configured inputs'};
      const updated={...scorer,draft};
      const saved = await onSave(publish ? publishScorer(updated) : updated);
      setScorer(saved);
      await onSaveType?.(type);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {setSaving(false);}
  };
  const compactDecision = Boolean(onSaveType) && type === 'agent' && d.kind === 'DECISION';
  const actionSize = compactDecision ? "sm" : "default";
  const actions = <>
        {tab==='Definition'&&<Button size={actionSize} variant="outline" onClick={()=>setTab('Execution')}>Next: Configure scoring</Button>}
        <Button size={actionSize} variant="outline" onClick={onClose}>
          Close
        </Button>
        {readonly && <Button size={actionSize} onClick={()=>setScorer({...clone(scorer),id:uid("sc"),source:"CUSTOM",versions:[],
          draft:{...clone(d),...(d.kind==="CODE"?{}:pythonScriptSource),name:d.name+" (custom)"}})}>Use this template</Button>}
        {!readonly && (
          <>
            <Button size={actionSize} disabled={saving} variant="outline" onClick={() => void save(false)}>
              Save draft
            </Button>
            <Button size={actionSize} disabled={saving} onClick={() => void save(true)}>
              Publish v{scorer.versions.length + 1}
            </Button>
          </>
        )}
  </>;
  return (
    <Modal
      title={
        readonly
          ? d.name
          : initial.versions.length
            ? `Manage ${initial.draft.name}`
            : "New custom evaluator"
      }
      description={
        readonly
          ? "Example specification. Use this template to create and save your own evaluator."
          : compactDecision ? "Publish a new version for future runs." : "Save drafts or publish a new version. Existing evaluations retain their original evaluator version."
      }
      onClose={onClose}
      compact={compactDecision}
      footer={compactDecision ? <div className="flex flex-wrap justify-end gap-2">{actions}</div> : undefined}
    >
      <Tabs
        items={["Definition", "Execution", "Versions", "Usage"]}
        active={tab}
        onChange={setTab}
        compact={compactDecision}
      />
      {tab === "Definition" && (
        <div className={compactDecision
          ? "grid gap-x-3 gap-y-2 sm:grid-cols-4 [&_input]:h-8 [&_label]:gap-1 [&_select]:h-8"
          : "grid gap-3 sm:grid-cols-2"}>
          {!compactDecision && onSaveType && <TargetTypeSelect value={type} {...(!readonly ? {onChange:setType} : {})}/>}
          <div className={compactDecision ? "sm:col-span-2" : ""}><Field label="Name *">
            <Input
              disabled={readonly}
              value={d.name}
              onChange={(e) => patch({ name: e.target.value })}
            />
          </Field></div>
          {compactDecision && onSaveType && <TargetTypeSelect value={type} {...(!readonly ? {onChange:setType} : {})}/>}
          <Field label="Evaluator type">
            {scorer.versions.length ? (
              <Input readOnly className="bg-muted/40" value={scorerTypeLabels[d.kind]} />
            ) : (
              <Select value={d.kind} disabled={readonly} onChange={event=>{
                const kind = event.target.value as typeof d.kind;
                setExecutionValid(true);
                setScorer(current => {
                  const draft = { ...current.draft, kind, execution: defaultExecution(kind) };
                  delete draft.repoUrl;
                  delete draft.scriptPath;
                  return { ...current, draft: kind === "CODE" ? { ...draft, ...pythonScriptSource } : draft };
                });
                setTestResult(null);
              }}>
                {Object.entries(scorerTypeLabels).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
              </Select>
            )}
          </Field>
          <div className="sm:col-span-2">
            <Field label="Description">
              <Input
                disabled={readonly}
                value={d.description}
                onChange={(e) => patch({ description: e.target.value })}
              />
            </Field>
          </div>
          <Field label="Aspect"><Select value={d.criteria?.aspect??'custom'} disabled={readonly} onChange={e=>patch({criteria:{aspect:e.target.value as import('./criteria').EvaluationCriteria['aspect'],subject:d.criteria?.subject??'Target output',expectation:d.criteria?.expectation??'Configured check passes',requirements:d.criteria?.requirements??'Use executable configuration',evidence:d.criteria?.evidence??'Configured inputs'}})}>{Object.entries(aspectLabels).map(([id,name])=><option key={id} value={id}>{name}</option>)}</Select></Field>

          {d.kind === "CODE" && !readonly && (
            <>
              <div className="sm:col-span-2">
                <Field
                  label="Git repository *"
                  hint="HTTPS or SSH Git address. The runner fetches the pinned commit for each evaluation."
                >
                  <Input
                    placeholder="https://github.com/org/scorers.git"
                    value={d.repoUrl ?? ""}
                    onChange={(e) => patch({ repoUrl: e.target.value })}
                  />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field
                  label="Script path *"
                  hint="Relative to the repository root, e.g. scorers/guardrail.py. Inputs: input, output, reference. Generic output: score (0–1), reason. Guardrail output: expected, predicted, outcome (TP/FP/TN/FN), reason."
                >
                  <Input
                    placeholder="scorers/guardrail.py"
                    value={d.scriptPath ?? ""}
                    onChange={(e) => patch({ scriptPath: e.target.value })}
                  />
                </Field>
              </div>
            </>
          )}
          <Field label="Pass threshold (0–1)">
            <Input
              disabled={readonly}
              type="number"
              step="0.05"
              min="0"
              max="1"
              value={Number.isFinite(d.threshold) ? d.threshold : ""}
              onChange={(e) => patch({ threshold: e.target.valueAsNumber })}
            />
          </Field>
          <div className={compactDecision ? "sm:col-span-4" : ""}><Field label="Version notes *">
            <Input
              disabled={readonly}
              value={d.notes}
              onChange={(e) => patch({ notes: e.target.value })}
            />
          </Field></div>
        </div>
      )}
      {tab === "Execution" && <ExecutionEditor key={d.kind} config={d} disabled={readonly} agentEvaluator={Boolean(onSaveType) && type === 'agent'} onValidityChange={setExecutionValid} onChange={execution=>patch({execution})}/>}
      {tab === "Test" && (
        <div className="space-y-4">
          <p className="rounded-md border border-amber-500/25 bg-amber-500/5 p-3 text-sm">
            Simulated test only. Validates the sample shape and previews a fixed
            score; it does not evaluate your rubric or run code.
          </p>
          <Field label="Test sample (JSON)">
            <Textarea
              className="min-h-36 font-mono text-xs"
              value={sample}
              onChange={(e) => {
                setSample(e.target.value);
                setTestResult(null);
              }}
            />
          </Field>
          <Button
            variant="outline"
            onClick={() => {
              try {
                const parsed = JSON.parse(sample);
                if (
                  !parsed ||
                  typeof parsed !== "object" ||
                  Array.isArray(parsed) ||
                  !["input", "output", "reference"].every((key) =>
                    Object.hasOwn(parsed, key),
                  )
                )
                  throw new Error(
                    "Sample requires input, output and reference.",
                  );
                if (!readonly && d.kind === "CODE") validateScorerSource(d);
                else if (!d.definition.trim())
                  throw new Error("Add a definition first.");
                setTestResult({
                  simulated: true,
                  score: 0.85,
                  passed: 0.85 >= d.threshold,
                  reason:
                    "Fixed demo score. No definition or code was executed.",
                });
                setError("");
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            Simulate test
          </Button>
          {testResult && <JsonPreview value={testResult} />}
        </div>
      )}
      {tab === "Versions" && (
        <div className="space-y-3">
          {!scorer.versions.length && (
            <p className="text-sm text-muted-foreground">
              No published versions yet.
            </p>
          )}
          {scorer.versions.toReversed().map((v) => (
            <details key={v.version} className="rounded-lg border p-3">
              <summary className="cursor-pointer font-medium">
                v{v.version} · {v.notes}
              </summary>
              <div className="mt-3">
                <JsonPreview value={v} />
              </div>
            </details>
          ))}
        </div>
      )}
      {tab === "Usage" && (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Read-only references from saved evaluation configurations. Pair datasets and evaluators in Evaluation → Configure.
          </p>
          <DatasetUsage datasets={state.datasets} scorerId={scorer.id} />
        </div>
      )}
      <ErrorText message={error} />
      {!compactDecision && <div className="sticky bottom-0 flex justify-end gap-2 border-t bg-background pt-3">{actions}</div>}
    </Modal>
  );
}
