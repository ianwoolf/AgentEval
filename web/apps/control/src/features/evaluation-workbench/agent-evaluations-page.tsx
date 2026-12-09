import {Fragment, useEffect, useState} from 'react';
import {Plus, X} from 'lucide-react';
import {useCurrentProjectId} from '@/hooks/use-project';
import {executionApi, executionPages} from './remote';
import {Button, Empty, ErrorText, Field, Frame, Input, Modal, Pill, Select, Table} from './ui';
import {resourceType, TargetTypeBadge, TargetTypeFilter, TargetTypeSelect, targetLabels, type TypeFilter, type TypeResource, type TypeTag} from './target-types';
import {TargetsPage} from './targets-page';
import {DatasetsPage} from './datasets-page';
import {ScorersPage} from './scorers-page';
import {useWorkbench} from './provider';

type Pin = {scorer_id: string; scorer_version: number};
type Member = {dataset_id: string; dataset_version: number; evaluators: Pin[]};
type AgentDataset = {id: string; name: string; revision?: string; target_type?: 'agent' | 'workflow'; benchmarks: Member[]};
type AgentType = NonNullable<AgentDataset['target_type']>;
type Version = {name: string; version: number};
type Catalog<T> = {id: string; versions: T[]};
type Benchmark = Version & {cases: number; suggested_evaluators: Pin[]};
type Evaluator = Version & {engine: string | null; unavailable: string | null};
type Target = Version & {id: string};
type Environment = Version & {modelId: string};
type EvaluationConfiguration = {
  target_id: string;
  target_type: AgentType;
  dataset_id: string;
  environment_id: string;
  environment_version: number;
  revision: string;
};
const root = 'agent-v2';

async function catalog<T>(project: string, name: string) {
  const items: T[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const page: {items: T[]; next_offset: number | null} = await executionApi(project, `${root}/catalog/${name}?offset=${offset}`);
    items.push(...page.items);
    offset = page.next_offset;
  }
  return items;
}

const pinValue = (id: string, version: number) => JSON.stringify([id, version]);
const post = (body: unknown, extra: Record<string, string> = {}) => ({
  method: 'POST', headers: {'Content-Type': 'application/json', ...extra}, body: JSON.stringify(body),
});
const newDraft = (): AgentDataset => ({id: `agent-dataset-${crypto.randomUUID()}`, name: '', target_type: 'agent', benchmarks: []});
const agentTypes: AgentType[] = ['agent', 'workflow'];
const datasetType = (dataset: AgentDataset): AgentType => dataset.target_type ?? 'agent';

export type AgentSection = 'Evaluation' | 'Datasets' | 'Benchmarks' | 'Evaluators' | 'Target';

export function AgentEvaluationsPage({section, datasetId, manage, onSectionChange}: {
  section: AgentSection;
  datasetId?: string;
  manage: boolean;
  onSectionChange(section: AgentSection): void;
}) {
  const project = useCurrentProjectId();
  const {state} = useWorkbench();
  const [datasets, setDatasets] = useState<AgentDataset[]>([]);
  const [benchmarks, setBenchmarks] = useState<Catalog<Benchmark>[]>([]);
  const [evaluators, setEvaluators] = useState<Catalog<Evaluator>[]>([]);
  const [targets, setTargets] = useState<Target[]>([]);
  const [environments, setEnvironments] = useState<Catalog<Environment>[]>([]);
  const [configurations, setConfigurations] = useState<EvaluationConfiguration[]>([]);
  const [draft, setDraft] = useState<AgentDataset>(newDraft);
  const [editing, setEditing] = useState(false);
  const [picker, setPicker] = useState<{kind:'benchmark'} | {kind:'evaluator'; benchmarkId:string} | null>(null);
  const [expanded, setExpanded] = useState('');
  const [evaluationType, setEvaluationType] = useState<AgentType>('agent');
  const [evaluationAction, setEvaluationAction] = useState<'configure'|'trigger'|null>(null);
  const [historyTargetId, setHistoryTargetId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [environmentPin, setEnvironmentPin] = useState('');
  const [evaluationDatasetId, setEvaluationDatasetId] = useState('');
  const [report, setReport] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [reload, setReload] = useState(0);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('agent');
  const [tags, setTags] = useState<TypeTag[]>([]);
  const usesCatalog = section === 'Datasets' || section === 'Evaluation';

  useEffect(() => {
    if (!usesCatalog) {
      setLoaded(false);
      return;
    }
    let active = true;
    setLoaded(false);
    setError('');
    Promise.all([
      executionPages<AgentDataset>(project, `${root}/datasets`),
      catalog<Catalog<Benchmark>>(project, 'benchmarks'), catalog<Catalog<Evaluator>>(project, 'evaluators'),
      catalog<Target>(project, 'targets'), catalog<Catalog<Environment>>(project, 'environments'),
      executionPages<TypeTag>(project, `${root}/target-types`),
      executionPages<EvaluationConfiguration>(project, `${root}/configurations`).catch(failure => {
        if (failure.status===404) return [];
        throw failure;
      }),
    ]).then(([suites, cases, scorers, agents, profiles, classifications, defaults]) => {
      if (!active) return;
      setDatasets(suites); setBenchmarks(cases); setEvaluators(scorers); setTargets(agents); setEnvironments(profiles);
      setTags(classifications);
      setConfigurations(defaults);
      const linkedDataset = suites.find(item => item.id === datasetId);
      if (linkedDataset) {setDraft(linkedDataset); setEditing(true);}
      setLoaded(true);
    }).catch((failure: Error) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [project, reload, usesCatalog, datasetId]);

  const saved = datasets.find(dataset => dataset.id === draft.id);
  const availableDatasets = datasets.filter(dataset => datasetType(dataset) === evaluationType);
  const evaluationDataset = availableDatasets.find(dataset => dataset.id === evaluationDatasetId);
  const runnerVersions = environments.flatMap(item=>item.versions.map(version=>({...version, id:item.id})));
  const selectedRunner = runnerVersions.find(item=>pinValue(item.id,item.version)===environmentPin);
  const configurationFor = (id: string, type: AgentType = evaluationType) =>
    configurations.find(item=>item.target_id===id && item.target_type===type);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const typeOf = (resource: TypeResource, id: string) => resourceType(tags, resource, id);
  const matchesType = (dataset: AgentDataset, resource: TypeResource, id: string) =>
    !dataset.target_type || typeOf(resource, id) === dataset.target_type;
  const matchesDraft = (resource: TypeResource, id: string) => matchesType(draft, resource, id);
  const addableBenchmarks = benchmarks.flatMap(item=>{
    const latest=item.versions.at(-1);
    return latest && matchesDraft('benchmarks', item.id) && !draft.benchmarks.some(member=>member.dataset_id===item.id)
      ? [{id:item.id, latest}] : [];
  });
  const canAddBenchmark = draft.benchmarks.length<20 && addableBenchmarks.length>0;
  const runnable = (dataset: AgentDataset) => dataset.benchmarks.length > 0 && dataset.benchmarks.every(member =>
    matchesType(dataset, 'benchmarks', member.dataset_id) &&
    benchmarks.some(item => item.id === member.dataset_id && item.versions.some(v => v.version === member.dataset_version)) &&
    member.evaluators.length > 0 && member.evaluators.every(pin => matchesType(dataset, 'evaluators', pin.scorer_id) &&
      evaluators.some(item => item.id === pin.scorer_id && item.versions.some(v => v.version === pin.scorer_version && !v.unavailable))),
  );
  const canUseSelection = !!targetId && !!selectedRunner && !!evaluationDataset?.revision && runnable(evaluationDataset);

  function change(next: AgentDataset) {
    setDraft(next);
    setNotice('');
    setReport('');
    setRequestId(crypto.randomUUID());
  }

  function setMember(index: number, member: Member) {
    change({...draft, benchmarks: draft.benchmarks.map((value, i) => i === index ? member : value)});
  }

  function selectBenchmark(id: string, version: Benchmark): Member {
    return {dataset_id: id, dataset_version: version.version, evaluators: version.suggested_evaluators.filter(pin =>
      matchesDraft('evaluators', pin.scorer_id) && evaluators.some(item => item.id === pin.scorer_id && item.versions.some(v => v.version === pin.scorer_version && !v.unavailable)))};
  }

  async function save() {
    setBusy(true); setError(''); setNotice('');
    try {
      const value = await executionApi<AgentDataset>(project, `${root}/datasets/${encodeURIComponent(draft.id)}`,
        post({name: draft.name.trim(), revision: draft.revision, target_type: draft.target_type, benchmarks: draft.benchmarks}));
      setDatasets(previous => [...previous.filter(dataset => dataset.id !== value.id), value]);
      change(value);
      setEvaluationDatasetId(value.id);
      setEditing(false);
      setNotice('Dataset saved.');
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  async function run() {
    const target = targets.find(item => item.id === targetId);
    if (!target || !evaluationDataset?.revision || !selectedRunner || !canUseSelection) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const value = await executionApi<{id: string}>(project, `${root}/datasets/${encodeURIComponent(evaluationDataset.id)}/runs`,
        post({dataset_revision: evaluationDataset.revision, target_id: target.id, target_version: target.version,
          environment_id:selectedRunner.id, environment_version:selectedRunner.version}, {'Idempotency-Key': requestId}));
      setReport(value.id);
      setRequestId(crypto.randomUUID());
      setNotice('Evaluation queued.');
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  async function saveConfiguration() {
    if (!manage || !canUseSelection || !evaluationDataset || !selectedRunner) return;
    setBusy(true); setError('');
    try {
      const saved = await executionApi<EvaluationConfiguration>(project, `${root}/configurations/${encodeURIComponent(targetId)}`,
        post({revision:configurationFor(targetId)?.revision, target_type:evaluationType, dataset_id:evaluationDataset.id,
          environment_id:selectedRunner.id, environment_version:selectedRunner.version}));
      setConfigurations(items=>[...items.filter(item=>item.target_id!==saved.target_id || item.target_type!==saved.target_type),saved]);
      setEvaluationAction(null);
      setNotice('Evaluation configuration saved.');
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  function edit(dataset: AgentDataset) {
    setPicker(null);
    change(dataset);
    setError('');
    setEditing(true);
  }

  function openEvaluation(action: 'configure'|'trigger', id: string, dataset?: AgentDataset) {
    const type = dataset ? datasetType(dataset) : evaluationType;
    const defaults = configurationFor(id,type);
    setEvaluationType(type);
    setEvaluationDatasetId(dataset?.id ?? defaults?.dataset_id ?? '');
    setEnvironmentPin(defaults ? pinValue(defaults.environment_id,defaults.environment_version) : '');
    setTargetId(id);
    setReport('');
    setNotice('');
    setError('');
    setRequestId(crypto.randomUUID());
    if (section!=='Evaluation') onSectionChange('Evaluation');
    setEvaluationAction(action);
  }

  const reportUrl = (id: string) => `/${encodeURIComponent(project)}/evaluation/reports?mode=agent&evaluationId=${encodeURIComponent(id)}${manage ? '&manage=true' : ''}`;
  const history = state.evaluations.filter(run => run.snapshot.target.id === historyTargetId && run.snapshot.target.kind === 'AGENT');
  if (section === 'Target') return <TargetsPage/>;
  if (section === 'Benchmarks') return <DatasetsPage benchmarkLabels agentWorkspace/>;
  if (section === 'Evaluators') return <ScorersPage agentWorkspace/>;
  return <div className="space-y-3">
    {!editing && !evaluationAction && <ErrorText message={error}/>}
    {!loaded && (error ? <Button variant="outline" onClick={() => setReload(n => n + 1)}>Retry</Button> : <p role="status">Loading Agent catalog…</p>)}
    {loaded && <fieldset disabled={busy} className="space-y-4">
      {section === 'Evaluation' ? <Frame title="Evaluation" description="Choose a target, run an evaluation, then review its results.">
        {!evaluationAction && notice && <p role="status" className="text-sm">{notice}</p>}
        <div className="flex items-end justify-between gap-4">
          <TargetTypeSelect value={evaluationType} types={agentTypes} onChange={type=>{
            setEvaluationType(type as AgentType);
            setEvaluationDatasetId('');
            setEnvironmentPin('');
          }}/>
          <p className="text-sm text-muted-foreground">{targets.length} {targets.length === 1 ? 'target' : 'targets'}</p>
        </div>
        {targets.length ? <Table>
          <thead><tr><th>Target</th><th>Type</th><th>Run target</th><th>Version</th><th>Configuration</th><th>Actions</th></tr></thead>
          <tbody>{targets.map(target=>{
            const defaults = configurationFor(target.id);
            const dataset = datasets.find(item=>item.id===defaults?.dataset_id && datasetType(item)===evaluationType);
            const runner = runnerVersions.find(item=>item.id===defaults?.environment_id && item.version===defaults.environment_version);
            return <tr key={target.id}>
            <th scope="row">{target.name}<p className="mt-1 font-mono text-xs text-muted-foreground">{target.id}</p></th>
            <td><TargetTypeBadge type={evaluationType}/></td><td>Registered endpoint</td><td>v{target.version}</td>
            <td>{defaults ? <>
              <p>{dataset?.name ?? 'Dataset unavailable'}</p>
              <p className="text-xs text-muted-foreground">{runner ? `${runner.name} · v${runner.version}` : 'Runner profile unavailable'}</p>
            </> : 'No saved configuration'}</td>
            <td><div className="flex gap-2">
              <Button variant="outline" onClick={()=>setHistoryTargetId(target.id)}>History</Button>
              {manage && <Button variant="outline" onClick={()=>openEvaluation('configure',target.id)}>Evaluation settings</Button>}
              <Button onClick={()=>openEvaluation('trigger',target.id)}>Trigger</Button>
            </div></td>
          </tr>;})}</tbody>
        </Table> : <Empty>Register a target before running an evaluation.</Empty>}
        {historyTargetId && <Modal title="Evaluation history" description={targets.find(item=>item.id===historyTargetId)?.name??historyTargetId}
          onClose={()=>setHistoryTargetId('')}>
          {history.length ? <Table>
            <thead><tr><th>Evaluation</th><th>Status</th><th>Created</th><th>Report</th></tr></thead>
            <tbody>{history.map(run=><tr key={run.id}><th scope="row">{run.name}</th><td><Pill>{run.status}</Pill></td>
              <td>{new Date(run.createdAt).toLocaleString()}</td>
              <td><a className="text-primary underline" href={reportUrl(run.id)}>Open report</a></td></tr>)}</tbody>
          </Table> : <Empty>No evaluations have run for this target.</Empty>}
        </Modal>}
        {evaluationAction && <Modal title={evaluationAction==='configure' ? 'Configure evaluation' : 'Trigger evaluation'}
          description={evaluationAction==='configure'
            ? `Set the default ${targetLabels[evaluationType]} dataset and runner profile for ${targets.find(item=>item.id===targetId)?.name ?? targetId}.`
            : `Choose a ${targetLabels[evaluationType]} dataset and runner profile.`}
          onClose={()=>{if(!busy){setEvaluationAction(null);setError('');setNotice('');}}}>
        <fieldset disabled={busy} className="space-y-3">
        <ErrorText message={error}/>
        <Field label="Evaluation dataset"><Select value={evaluationDatasetId} onChange={event => {
          setEvaluationDatasetId(event.target.value);setRequestId(crypto.randomUUID());setReport('');setNotice('');
        }}>
          <option value="">Select a saved dataset</option>
          {evaluationDatasetId && !evaluationDataset && <option value={evaluationDatasetId} disabled>Saved dataset unavailable</option>}
          {availableDatasets.map(item =>
            <option key={item.id} value={item.id}>{item.name}</option>)}
        </Select></Field>
        {!availableDatasets.length && <Button variant="link" onClick={()=>{
          setEvaluationAction(null);onSectionChange('Datasets');edit({...newDraft(),target_type:evaluationType});
        }}>Create a dataset</Button>}
        {evaluationDataset && !runnable(evaluationDataset) && <p role="alert" className="text-sm text-destructive">Review unavailable benchmarks or evaluators in the saved dataset.</p>}
        {evaluationAction==='trigger' && <Field label="Agent Target"><Select value={targetId} onChange={event => {
          const next = event.target.value;
          const defaults = configurationFor(next);
          setTargetId(next);
          if (!evaluationDatasetId && defaults) setEvaluationDatasetId(defaults.dataset_id);
          if (!environmentPin && defaults) setEnvironmentPin(pinValue(defaults.environment_id,defaults.environment_version));
          setRequestId(crypto.randomUUID());setReport('');setNotice('');
        }}>
          <option value="">Select an Agent</option>{targets.map(item => <option key={item.id} value={item.id}>{item.name} · v{item.version}</option>)}
        </Select></Field>}
        <Field label="Runner profile"><Select value={environmentPin} onChange={event => {setEnvironmentPin(event.target.value);setRequestId(crypto.randomUUID());setReport('');setNotice('');}}>
          <option value="">Select a runner profile version</option>
          {environmentPin && !selectedRunner && <option value={environmentPin} disabled>Saved runner profile unavailable</option>}
          {runnerVersions.map(item =>
            <option key={pinValue(item.id, item.version)} value={pinValue(item.id, item.version)}>{item.name} · v{item.version}</option>)}
        </Select></Field>
        {evaluationAction==='configure'
          ? <Button disabled={busy || !canUseSelection} onClick={()=>void saveConfiguration()}>Save configuration</Button>
          : <Button disabled={busy || !canUseSelection} onClick={() => void run()}>Run evaluation</Button>}
        {notice && <p role="status" className="text-sm">{notice}</p>}
        {report && <a className="block text-sm text-primary underline" href={reportUrl(report)}>Open report</a>}
        </fieldset>
        </Modal>}
      </Frame> : <Frame title="Datasets" description="Manage reusable sets of benchmark versions and their evaluators."
        action={<Button onClick={()=>edit({...newDraft(),target_type:typeFilter==='workflow'?'workflow':'agent'})}>New dataset</Button>}>
      <TargetTypeFilter value={typeFilter} onChange={setTypeFilter} types={agentTypes}/>
      {notice && <p role="status" className="text-sm">{notice}</p>}
      <Table>
        <thead><tr><th>Dataset</th><th>Target type</th><th>Benchmarks</th><th>Cases</th><th>Actions</th></tr></thead>
        <tbody>{datasets.filter(dataset=>typeFilter==='all'||datasetType(dataset)===typeFilter).map(dataset=>{
          const members = dataset.benchmarks.map(member=>({
            member, version: benchmarks.find(item=>item.id===member.dataset_id)?.versions.find(version=>version.version===member.dataset_version),
          }));
          const active = expanded === dataset.id;
          return <Fragment key={dataset.id}>
            <tr><th scope="row">{dataset.name}</th><td><TargetTypeBadge type={datasetType(dataset)}/></td>
              <td>{members.length}</td>
              <td>{members.every(item=>item.version) ? members.reduce((sum, item)=>sum+(item.version?.cases??0),0).toLocaleString() : '—'}</td>
              <td><div className="flex gap-2">
                <Button size="xs" variant="outline" aria-expanded={active} onClick={()=>setExpanded(active?'':dataset.id)}>
                  {active?'Hide benchmarks':'View benchmarks'}
                </Button>
                <Button size="xs" variant="ghost" onClick={()=>edit(dataset)}>Edit</Button>
                <Button size="xs" variant="ghost" disabled={!runnable(dataset)} onClick={()=>openEvaluation('trigger','',dataset)}>Use in evaluation</Button>
              </div></td>
            </tr>
            {active&&<tr><td colSpan={5}><Table>
              <thead><tr><th>Benchmark</th><th>Version</th><th>Cases</th><th>Evaluators</th></tr></thead>
              <tbody>{members.map(({member,version})=><tr key={member.dataset_id}>
                <th scope="row">{version?.name??member.dataset_id}</th><td>v{member.dataset_version}</td><td>{version?.cases??'—'}</td>
                <td>{member.evaluators.map(pin=>{
                  const evaluator = evaluators.find(item=>item.id===pin.scorer_id)?.versions.find(version=>version.version===pin.scorer_version);
                  return `${evaluator?.name??pin.scorer_id} · v${pin.scorer_version}`;
                }).join(', ')}</td>
              </tr>)}</tbody>
            </Table></td></tr>}
          </Fragment>;
        })}</tbody>
      </Table>
      {!datasets.some(dataset=>typeFilter==='all'||datasetType(dataset)===typeFilter) && <Empty>No datasets match this target type.</Empty>}
      {editing && <Modal title={saved?'Configure dataset':'New dataset'}
        description="Choose benchmark and evaluator versions." compact
        onClose={()=>{if(!busy){setEditing(false);setError('');}}}
        footer={<div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={()=>{setEditing(false);setError('');}}>Cancel</Button>
          <Button size="sm" disabled={busy || !dirty || !draft.name.trim() || !runnable(draft)}
            onClick={()=>void save()}>Save dataset</Button>
        </div>}>
        <fieldset disabled={busy} className="space-y-3">
          <ErrorText message={error}/>
          <div className="grid grid-cols-[minmax(0,1fr)_7.5rem] items-end gap-3 [&_input]:h-8 [&_label]:gap-1 [&_select]:h-8">
            <Field label="Dataset name"><Input maxLength={200} value={draft.name}
              onChange={event=>change({...draft,name:event.target.value})}/></Field>
            <TargetTypeSelect value={datasetType(draft)} types={agentTypes} onChange={type=>{
              setPicker(null);
              change({...draft,target_type:type as AgentType});
            }}/>
          </div>
          <div className="flex items-center justify-between gap-2 border-b pb-1.5">
            <h2 className="text-sm font-semibold">Benchmarks <span className="font-normal text-muted-foreground">({draft.benchmarks.length})</span></h2>
            {canAddBenchmark && <Button size="xs" variant="outline" aria-expanded={picker?.kind==='benchmark'}
              onClick={()=>setPicker(picker?.kind==='benchmark'?null:{kind:'benchmark'})}>
              <Plus size={14}/> Add benchmark
            </Button>}
          </div>
          {picker?.kind==='benchmark' && canAddBenchmark && <div aria-label="Available benchmarks" role="group"
            className="max-h-44 divide-y overflow-y-auto rounded-md border bg-muted/20">
            {addableBenchmarks.map(({id,latest})=><button key={id} type="button"
              className="flex w-full flex-wrap items-baseline justify-between gap-x-3 px-3 py-1.5 text-left text-sm hover:bg-muted focus-visible:outline-2"
              onClick={()=>{
                change({...draft,benchmarks:[...draft.benchmarks,selectBenchmark(id,latest)]});
                setPicker(null);
              }}>
              <span className="font-medium">{latest.name}</span>
              <span className="text-xs text-muted-foreground">v{latest.version} · {latest.cases} {latest.cases===1?'case':'cases'}</span>
            </button>)}
          </div>}
          {!draft.benchmarks.length && picker?.kind!=='benchmark' && <p className="py-2 text-sm text-muted-foreground">
            {canAddBenchmark?'Add a benchmark to choose its evaluators.':'No published benchmarks match this target type.'}
          </p>}
          <div className="space-y-2">
            {draft.benchmarks.map((member, index) => {
              const item = benchmarks.find(benchmark => benchmark.id === member.dataset_id);
              const version = item?.versions.find(value => value.version === member.dataset_version);
              const matchingEvaluators = evaluators.filter(scorer => matchesDraft('evaluators',scorer.id));
              const remaining = matchingEvaluators.filter(scorer => !member.evaluators.some(pin=>pin.scorer_id===scorer.id));
              const canAddEvaluator = member.evaluators.length<25 && remaining.some(scorer=>scorer.versions.some(value=>!value.unavailable));
              const choosing = picker?.kind==='evaluator' && picker.benchmarkId===member.dataset_id;
              return <section key={member.dataset_id} className="rounded-md border">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b bg-muted/25 px-2.5 py-1.5">
                  <h3 className="min-w-0 flex-1 break-words text-sm font-semibold">{version?.name??member.dataset_id}</h3>
                  <Select aria-label="Benchmark version" className="h-7 w-auto px-1.5 text-xs" value={member.dataset_version}
                    onChange={event=>{
                      const selected = item?.versions.find(value=>value.version===Number(event.target.value));
                      if (selected) {
                        setMember(index,selectBenchmark(member.dataset_id,selected));
                        setPicker(null);
                      }
                    }}>
                    {!version && <option value={member.dataset_version}>v{member.dataset_version} · unavailable</option>}
                    {item?.versions.map(value=><option key={value.version} value={value.version}>
                      v{value.version} · {value.cases} {value.cases===1?'case':'cases'}
                    </option>)}
                  </Select>
                  <Button size="icon-sm" variant="ghost" aria-label={`Remove benchmark ${version?.name??member.dataset_id}`} onClick={()=>{
                    change({...draft,benchmarks:draft.benchmarks.filter((_,i)=>i!==index)});
                    setPicker(null);
                  }}><X size={15}/></Button>
                </div>
                <div className="px-2.5 py-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-medium text-muted-foreground">Evaluators ({member.evaluators.length})</h4>
                    {canAddEvaluator && <Button size="xs" variant="ghost" aria-expanded={choosing}
                      onClick={()=>setPicker(choosing?null:{kind:'evaluator',benchmarkId:member.dataset_id})}>
                      <Plus size={14}/> Add evaluator
                    </Button>}
                  </div>
                  {member.evaluators.length===0 && <p className="py-1 text-sm text-muted-foreground">
                    {canAddEvaluator?'Add at least one evaluator.':'No published evaluator is available for this benchmark.'}
                  </p>}
                  <ul className="divide-y" aria-label="Selected evaluators">{member.evaluators.map(pin=>{
                    const scorer = evaluators.find(value=>value.id===pin.scorer_id)?.versions.find(value=>value.version===pin.scorer_version);
                    const suggested = version?.suggested_evaluators.some(value=>value.scorer_id===pin.scorer_id && value.scorer_version===pin.scorer_version);
                    return <li key={pin.scorer_id} className="flex min-h-8 items-center gap-2 text-sm">
                      <div className="min-w-0 flex-1 break-words py-1">
                        {scorer?.name??pin.scorer_id} <span className="text-xs text-muted-foreground">v{pin.scorer_version}
                          {scorer?.engine==='git' && ' · Git script'}</span>
                        {suggested && <span className="ml-2 text-xs text-muted-foreground">Benchmark default</span>}
                        {(!scorer || scorer.unavailable) && <p className="text-xs text-destructive">{scorer?.unavailable??'Unavailable'}</p>}
                      </div>
                      <Button size="icon-sm" variant="ghost" aria-label={`Remove ${scorer?.name??pin.scorer_id}`} onClick={()=>
                        setMember(index,{...member,evaluators:member.evaluators.filter(value=>value.scorer_id!==pin.scorer_id)})}><X size={14}/></Button>
                    </li>;
                  })}</ul>
                  {choosing && canAddEvaluator && <Select aria-label="Choose evaluator version"
                    className="mt-1 h-8 w-full text-xs" value="" onChange={event=>{
                      if (!event.target.value) return;
                      const [scorer_id,scorer_version] = JSON.parse(event.target.value);
                      setMember(index,{...member,evaluators:[...member.evaluators,{scorer_id,scorer_version}]});
                      setPicker(null);
                    }}>
                    <option value="">Choose an evaluator version</option>
                    {remaining.flatMap(scorer=>scorer.versions.map(value=>
                      <option key={pinValue(scorer.id,value.version)} value={pinValue(scorer.id,value.version)} disabled={!!value.unavailable}>
                        {value.name} · v{value.version}{value.engine && ` · ${value.engine==='git'?'Git script':value.engine}`}{value.unavailable && ` · ${value.unavailable}`}
                      </option>))}
                  </Select>}
                </div>
              </section>;
            })}
          </div>
        </fieldset>
      </Modal>}
      </Frame>}
    </fieldset>}
  </div>;
}
