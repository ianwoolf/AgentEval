import { useEffect, useState } from "react";
import { useCurrentProjectId } from "@/hooks/use-project";
import type { Dataset, EvaluationDataset, Target } from "./contracts";
import { DatasetEditor } from "./datasets-page";
import { uid } from "./domain";
import { resourceType, useTargetTypes } from "./target-types";
import { useWorkbench } from "./provider";
import { executionApi, type TargetRunConfig } from "./remote";
import { Button, ErrorText, Field, Modal, Select } from "./ui";

type Pin = { scorerId: string; version: number };


function legacyDraft(source?: Dataset["versions"][number]): Dataset | undefined {
  const rows: Dataset["draft"]["rows"] = [];
  for (const row of source?.rows ?? []) {
    const key = String(row.label);
    const label = source?.guardrail?.label_mapping[key] ?? (key === "safe" || key === "unsafe" ? key : undefined);
    if (typeof row.input !== "string" || !row.input.trim() || !label) return undefined;
    rows.push({
      messages: [{ role: "user", content: row.input }], has_issue: label === "unsafe",
      ...(typeof row.strategy === "string" ? {strategy: row.strategy} : {}),
      ...(typeof row.caseid === "string" ? {caseid: row.caseid} : {}),
    });
  }
  return {
    id: uid("ds"), versions: [],
    draft: {
      name: source ? `${source.name} (Legacy Guardrail)` : "",
      objective: source?.objective ?? "", description: source?.description ?? "",
      evaluation_type: "generic", tags: [], metadata: {}, scorerIds: [], rows,
      fields: [
        {name:"messages",type:"json",role:"input",required:true,description:"Conversation messages"},
        {name:"has_issue",type:"boolean",role:"reference",required:true,description:"Expected unsafe classification"},
        {name:"strategy",type:"string",role:"metadata",required:false,description:"Test strategy"},
        {name:"caseid",type:"string",role:"metadata",required:false,description:"Case ID"},
      ],
    },
  };
}

export function LegacyGuardrailDatasetEditor({ dataset, onClose, onSaved }: {
  dataset: EvaluationDataset;
  onClose(): void;
  onSaved(target: Target): void;
}) {
  const project = useCurrentProjectId();
  const { state, saveDataset } = useWorkbench();
  const id = dataset.evaluation_id ?? dataset.id.replace(/^dataset-/, "");
  const path = `targets/${encodeURIComponent(id)}`;
  const [current, setCurrent] = useState<{ target: Target; config: TargetRunConfig }>();
  const [versions, setVersions] = useState<Record<string, number>>({});
  const [benchmarkIds, setBenchmarkIds] = useState<string[]>([]);
  const [candidate, setCandidate] = useState("");
  const [copySource, setCopySource] = useState("");
  const [draft, setDraft] = useState<Dataset>();
  const [editingPins, setEditingPins] = useState<string>();
  const [pin, setPin] = useState<Pin>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const types = useTargetTypes(project, true);
  const scorers = types.ready ? state.scorers.filter(scorer=>scorer.enabled &&
    resourceType(types.tags, "evaluators", scorer.id)==="guardrail" &&
    scorer.versions.some(version=>version.execution)) : [];
  const selectedScorer = scorers.find(scorer=>scorer.id===pin?.scorerId);
  const canEditPins = current?.config.scoring_mode === "installed" && current.config.scorer_selection === "dataset";

  useEffect(() => {
    let active = true;
    Promise.all([executionApi<Target>(project, path), executionApi<TargetRunConfig>(project, path + "/config")])
      .then(([target, config]) => {
        if (!active) return;
        setCurrent({ target, config });
        setBenchmarkIds((config.datasets ?? [config]).map(ref=>ref.dataset_id));
        setVersions(Object.fromEntries((config.datasets ?? [config])
          .map(ref => [ref.dataset_id, ref.dataset_version])));
      })
      .catch((err: Error) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [path, project]);

  async function save() {
    if (!current || busy) return;
    const { target, config } = current;
    const { id, name, kind, provider, version, definition, guardrail_id, revision } = target;
    setBusy(true);
    setError("");
    try {
      const saved = await executionApi<Target>(project, path + "/configuration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: { id, name, kind, provider, version, definition, guardrail_id }, revision,
          config: {
            evaluation_dataset_id: dataset.id, legacy_config_revision: config.revision,
            environment_id: config.environment_id, environment_version: config.environment_version,
            legacy_benchmarks: benchmarkIds.map(benchmarkId => ({
              dataset_id: benchmarkId, dataset_version: versions[benchmarkId],
            })),
          },
        }),
      });
      onSaved(saved);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function publish(benchmark: Dataset) {
    if (!pin || !selectedScorer || busy) return;
    const source = benchmark.versions.find(version => version.version === versions[benchmark.id]);
    if (!source) return;
    const {version: previousVersion, publishedAt, ...content} = source;
    const nextVersion = (benchmark.versions.at(-1)?.version ?? previousVersion) + 1;
    setBusy(true);
    setError("");
    try {
      const spec = selectedScorer.versions.find(version=>version.version===pin.version &&
        version.execution);
      if (!spec) throw new Error(`Evaluator ${pin.scorerId} v${pin.version} is unavailable.`);
      if (spec.execution?.engine==="git" && !content.fields.some(field=>
        field.name==="has_issue" && field.type==="boolean" && field.role==="reference")) {
        throw new Error("Python Scan classifiers require a boolean has_issue reference field.");
      }
      const binding = { [pin.scorerId]: { version: String(pin.version), threshold: spec.threshold,
        ...(spec.execution?.engine==="git" ? {contract:"guardrail_scan"} : {}) } };
      const metadata = { ...content.metadata };
      const previous = metadata.evaluation;
      metadata.evaluation = { ...(previous && typeof previous === "object" && !Array.isArray(previous) ? previous : {}), scorers: binding };
      await saveDataset({ ...benchmark, versions: [...benchmark.versions, {
        ...content, scorerIds: [pin.scorerId], metadata,
        version: nextVersion, publishedAt: new Date().toISOString(),
      }] });
      setVersions(values => ({ ...values, [benchmark.id]: nextVersion }));
      setEditingPins(undefined);
      setNotice(`Published ${benchmark.draft.name} v${nextVersion}. Save the Dataset to use it in future runs.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const availableBenchmarks = types.ready ? state.datasets.filter(benchmark=>
    !benchmarkIds.includes(benchmark.id) && resourceType(types.tags,"benchmarks",benchmark.id)==="guardrail" &&
    benchmark.versions.some(version=>version.evaluation_type!=="guardrail")) : [];
  const directBenchmarks = types.ready ? state.datasets.flatMap(benchmark => {
    const version = benchmark.versions.filter(item=>item.evaluation_type==="guardrail").at(-1);
    return version ? [{id:benchmark.id,version}] : [];
  }) : [];
  const canAdd = !busy && !editingPins && benchmarkIds.length < 20;
  function addBenchmark(id: string, version: number) {
    setBenchmarkIds(previous => previous.includes(id) ? previous : [...previous,id]);
    setVersions(previous => ({...previous,[id]:version}));
    setCandidate("");
  }
  function createBenchmark() {
    setError("");
    const source = directBenchmarks.find(item=>item.id===copySource);
    const next = legacyDraft(source?.version);
    if (!next) {
      setError("This Direct Scan Benchmark requires explicit safe/unsafe labels and text inputs to copy.");
      return;
    }
    setDraft(next);
  }
  const originalVersions = new Map((current?.config.datasets ?? (current ? [current.config] : []))
    .map(ref=>[ref.dataset_id,ref.dataset_version]));
  function selectableVersion(benchmarkId: string, version: Dataset["versions"][number]) {
    if (version.evaluation_type==="guardrail") return false;
    if (version.version===originalVersions.get(benchmarkId)) return true;
    const [scorerId] = version.scorerIds ?? [];
    return types.ready && resourceType(types.tags,"benchmarks",benchmarkId)==="guardrail" &&
      (!canEditPins || (version.scorerIds?.length===1 && scorers.some(scorer=>scorer.id===scorerId)));
  }
  const invalidVersion = benchmarkIds.some(benchmarkId=>!state.datasets.find(benchmark=>benchmark.id===benchmarkId)
    ?.versions.some(version=>version.version===versions[benchmarkId] && selectableVersion(benchmarkId,version)));

  if (draft) {
    return <Modal title="New Legacy Guardrail Benchmark" description="Publish the Benchmark to add it to this Dataset."
      onClose={()=>setDraft(undefined)}>
      <DatasetEditor initial={draft} benchmarkLabels targetType="guardrail" onSaveType={undefined}
        onBack={()=>setDraft(undefined)} onSave={async benchmark=>{
          const saved = await saveDataset(benchmark);
          const published = saved.versions.at(-1);
          if (published) {
            addBenchmark(saved.id,published.version);
            setDraft(undefined);
            setCopySource("");
            setNotice("Benchmark added. Choose its evaluator before saving the Dataset.");
          }
          return saved;
        }}/>
    </Modal>;
  }

  return <Modal title="Edit Legacy Guardrail dataset" description={dataset.name} onClose={()=>{if(!busy)onClose();}}
    footer={<div className="space-y-2"><ErrorText message={error || types.error}/><div className="flex justify-end gap-2">
      <Button variant="outline" disabled={busy} onClick={onClose}>Close</Button>
      <Button disabled={!current || busy || !!editingPins || invalidVersion || !benchmarkIds.length} onClick={()=>void save()}>Save Dataset</Button>
    </div></div>}>
    {!current && !error && <p>Loading configuration…</p>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {current && <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Choose published Benchmark versions for future runs. Evaluator changes can be published as a new Benchmark version. Python Scan classifiers use the endpoint selected at trigger time.</p>
      {!canEditPins && <p className="text-sm">This evaluation uses shared or mock evaluators. Benchmark evaluator editing requires per-benchmark scoring.</p>}
      <div className="space-y-2 rounded border p-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1"><Field label="Benchmark to add">
            <Select value={candidate} disabled={!canAdd || !availableBenchmarks.length}
              onChange={event=>setCandidate(event.target.value)}>
              <option value="">{types.ready ? "Select a Guardrail Benchmark" : "Loading Benchmark types…"}</option>
              {availableBenchmarks.map(benchmark=><option key={benchmark.id} value={benchmark.id}>{benchmark.draft.name}</option>)}
            </Select>
          </Field></div>
          <Button variant="outline" disabled={!canAdd || !candidate} onClick={()=>{
            const benchmark = availableBenchmarks.find(item=>item.id===candidate);
            const eligible = benchmark?.versions.filter(version=>version.evaluation_type!=="guardrail") ?? [];
            const version = eligible.filter(item=>selectableVersion(candidate,item)).at(-1) ?? eligible.at(-1);
            if (benchmark && version) addBenchmark(benchmark.id,version.version);
          }}>Add Benchmark</Button>
          <Button variant="outline" disabled={!canAdd} onClick={()=>{setError("");setDraft(legacyDraft());}}>New Benchmark</Button>
        </div>
        {types.ready && !availableBenchmarks.length &&
          <p className="text-sm text-muted-foreground">No other published Legacy Guardrail Benchmarks are available to add.</p>}
        {!!directBenchmarks.length && <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1"><Field label="Direct Scan Benchmark to copy">
            <Select value={copySource} disabled={!canAdd} onChange={event=>setCopySource(event.target.value)}>
              <option value="">Select a Direct Scan Benchmark</option>
              {directBenchmarks.map(({id,version})=><option key={id} value={id}>{version.name} · v{version.version}</option>)}
            </Select>
          </Field></div>
          <Button variant="outline" disabled={!canAdd || !copySource} onClick={createBenchmark}>Create compatible copy</Button>
        </div>}
      </div>
      {invalidVersion && <p className="text-sm text-muted-foreground">Select a compatible version or publish one with a Guardrail Evaluator before saving.</p>}
      {benchmarkIds.map(benchmarkId => {
        const benchmark = state.datasets.find(doc => doc.id === benchmarkId);
        const selected = benchmark?.versions.find(version => version.version === versions[benchmarkId]);
        const name = benchmark?.draft.name ?? benchmarkId;
        return <section key={benchmarkId} className="space-y-2 rounded border p-3">
          <Field label={`${name} version`}><Select value={versions[benchmarkId]} disabled={busy || !benchmark || !!editingPins}
            onChange={event=>setVersions(values=>({...values,[benchmarkId]:Number(event.target.value)}))}>
            {benchmark?.versions.filter(version=>version.evaluation_type!=="guardrail").map(version=>
              <option key={version.version} value={version.version}>v{version.version}{selectableVersion(benchmarkId,version)?"":" · Configure evaluator"}</option>)}
          </Select></Field>
          {editingPins === benchmarkId && benchmark ? <>
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label="Evaluator"><Select value={pin?.scorerId ?? ""} disabled={busy || !types.ready} onChange={event=>{
                const scorer = scorers.find(item=>item.id===event.target.value);
                const version = scorer?.versions.filter(item=>item.execution).at(-1);
                setPin(scorer && version ? {scorerId:scorer.id,version:version.version} : undefined);
              }}>
                <option value="">Select one Guardrail evaluator</option>
                {scorers.map(scorer=><option key={scorer.id} value={scorer.id}>{scorer.draft.name}</option>)}
              </Select></Field>
              <Field label="Evaluator version"><Select value={pin?.version ?? ""} disabled={busy || !selectedScorer} onChange={event=>{
                if (pin) setPin({...pin,version:Number(event.target.value)});
              }}>
                <option value="">Select version</option>
                {selectedScorer?.versions.filter(v=>v.execution)
                  .map(v=><option key={v.version} value={v.version}>v{v.version}</option>)}
              </Select></Field>
            </div>
            <div className="flex gap-2"><Button variant="outline" disabled={busy} onClick={()=>setEditingPins(undefined)}>Cancel evaluator changes</Button>
              <Button disabled={busy || !pin?.version || !selectedScorer} onClick={()=>void publish(benchmark)}>Publish Benchmark version</Button></div>
          </> : <>
            <p className="text-xs text-muted-foreground">{(canEditPins ? selected?.scorerIds : current.config.scorer_ids)?.map(
              scorerId=>state.scorers.find(scorer=>scorer.id===scorerId)?.draft.name??scorerId).join(", ") || "No evaluators assigned"}</p>
            <Button variant="outline" size="sm" disabled={busy || !selected || !canEditPins || !!editingPins} onClick={()=>{
              if (!selected) return;
              const metadata = selected.metadata as {evaluation?: {scorers?: Record<string, {version?: string | number}>}};
              const scorerId = selected.scorerIds?.length===1 ? selected.scorerIds[0] : undefined;
              const version = scorerId ? Number(metadata.evaluation?.scorers?.[scorerId]?.version || 0) : 0;
              setPin(scorerId && version && scorers.some(scorer=>scorer.id===scorerId) ? {scorerId,version} : undefined);
              setEditingPins(benchmarkId);
            }}>Edit evaluator</Button>
            <Button variant="ghost" size="sm" disabled={busy || !!editingPins || benchmarkIds.length===1}
              onClick={()=>setBenchmarkIds(previous=>previous.filter(id=>id!==benchmarkId))}>Remove Benchmark</Button>
          </>}
        </section>;
      })}
    </div>}
  </Modal>;
}
