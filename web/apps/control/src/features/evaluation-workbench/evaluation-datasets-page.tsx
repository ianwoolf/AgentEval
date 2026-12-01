import {Fragment,useEffect,useState} from 'react';
import {useCurrentProjectId} from '@/hooks/use-project';
import type {Dataset,EvaluationDataset} from './contracts';
import {DatasetEditor} from './datasets-page';
import {LegacyGuardrailDatasetEditor} from './legacy-guardrail-dataset-editor';
import {EvaluationDatasetEditor} from './evaluation-dataset-editor';
import {executionPages,executionResponse} from './remote';
import {useWorkbench} from './provider';
import {Button, Empty, ErrorText, Frame, Table} from './ui';

export function EvaluationDatasetsPage() {
  const {state,setState,saveDataset}=useWorkbench();
  const [editingBenchmark,setEditingBenchmark]=useState<Dataset>();
  const project=useCurrentProjectId();
  const [editing,setEditing]=useState<EvaluationDataset|null|undefined>(undefined);
  const [expanded,setExpanded]=useState<string|null>(null);
  const [datasets,setDatasets]=useState<EvaluationDataset[]>([]);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(true);
  const [revision,setRevision]=useState(0);
  const [exporting,setExporting]=useState<string|null>(null);
  useEffect(()=>{
    let active=true;
    executionPages<EvaluationDataset>(project,'evaluation-datasets?include_legacy=true')
      .then(items=>{if(active)setDatasets(items);})
      .catch(e=>{if(active)setError(e.message);})
      .finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[project,revision]);

  async function exportDataset(dataset:EvaluationDataset) {
    setExporting(dataset.id);
    setError('');
    try {
      const response=await executionResponse(project,`evaluation-datasets/${encodeURIComponent(dataset.id)}/export`);
      const url=URL.createObjectURL(await response.blob());
      const link=document.createElement('a');
      link.href=url;
      link.download=dataset.name.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_')+'.xlsx';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch(e) {
      setError((e as Error).message);
    } finally {
      setExporting(null);
    }
  }

  if (editingBenchmark) {
    return <DatasetEditor key={editingBenchmark.id} initial={editingBenchmark} benchmarkLabels
      targetType="guardrail" onSaveType={undefined} onSave={saveDataset} onBack={()=>setEditingBenchmark(undefined)}/>;
  }
  return <Frame title="Datasets" description="Manage reusable sets of benchmark versions and their evaluators."
    action={<Button onClick={()=>setEditing(null)}>New dataset</Button>}>
    <ErrorText message={error}/>
    {loading?<p>Loading datasets…</p>:datasets.length ? <Table>
      <thead><tr><th>Dataset</th><th>Benchmarks</th><th>Cases</th><th>Used by</th><th>Actions</th></tr></thead>
      <tbody>{datasets.map(dataset=>{
        const members=dataset.benchmarks.map(member=>{
          const benchmark=state.datasets.find(item=>item.id===member.benchmark_id);
          return {member,benchmark,version:benchmark?.versions.find(item=>item.version===member.benchmark_version)};
        });
        const complete=members.every(item=>item.version);
        const cases=members.reduce((total,item)=>total+(item.version?.rows.length??0),0);
        const active=expanded===dataset.id;
        const usedBy=state.targets.filter(target=>target.evaluation_dataset?.id===dataset.id || (dataset.legacy_read_only && dataset.id===`dataset-${target.id}`));
        return <Fragment key={dataset.id}>
          <tr>
            <th scope="row">{dataset.name}{dataset.legacy_read_only&&<span className="block text-xs font-normal text-muted-foreground">Legacy Guardrail</span>}</th>
            <td>{members.length}</td>
            <td>{complete?cases.toLocaleString():'—'}</td>
            <td title={usedBy.map(target=>target.name).join(', ')}>{usedBy.length||'—'}</td>
            <td><div className="flex gap-2">
              <Button size="xs" variant="outline" aria-expanded={active}
                onClick={()=>setExpanded(active?null:dataset.id)}>{active?'Hide benchmarks':'View benchmarks'}</Button>
              <Button size="xs" variant="ghost" onClick={()=>setEditing(dataset)}>Edit</Button>
              {!dataset.legacy_read_only&&
              <Button size="xs" variant="ghost" disabled={exporting!==null} onClick={()=>void exportDataset(dataset)}>
                {exporting===dataset.id?'Exporting…':'Export Excel'}
              </Button>}
            </div></td>
          </tr>
          {active&&<tr><td colSpan={5}><Table>
            <thead><tr><th>Benchmark</th><th>Version</th><th>Cases</th><th>Evaluator</th><th>Excel tab</th><th scope="col">Actions</th></tr></thead>
            <tbody>{members.map(({member,benchmark,version})=>{
              const evaluator=state.scorers.find(item=>item.id===member.evaluator?.scorer_id);
              return <tr key={member.benchmark_id}>
                <th scope="row">{version?.name??benchmark?.draft.name??member.benchmark_id}</th>
                <td>v{member.benchmark_version}</td>
                <td>{version?.rows.length.toLocaleString()??'—'}</td>
                <td>{member.evaluator?`${evaluator?.draft.name??member.evaluator.scorer_id} · v${member.evaluator.scorer_version}`:member.legacy_evaluators?.length ? member.legacy_evaluators.map(pin=><div key={pin.scorer_id}>{state.scorers.find(s=>s.id===pin.scorer_id)?.draft.name??pin.scorer_id}{pin.scorer_version ? ` · v${pin.scorer_version}` : ''}</div>) : '—'}</td>
                <td>{member.tab_name??'Automatic'}</td>
                <td>{benchmark&&<Button size="xs" variant="outline" onClick={()=>setEditingBenchmark(benchmark)}>Edit Benchmark</Button>}</td>
              </tr>;
            })}</tbody>
          </Table></td></tr>}
        </Fragment>;
      })}</tbody>
    </Table>:<Empty>Create a dataset before configuring an evaluation.</Empty>}
    {editing?.legacy_read_only
      ? <LegacyGuardrailDatasetEditor key={editing.id} dataset={editing} onClose={()=>setEditing(undefined)} onSaved={saved=>{
        setState(previous=>({...previous,targets:previous.targets.map(target=>target.id===saved.id?saved:target)}));
        setEditing(undefined);
        setRevision(value=>value+1);
      }}/>
      : editing!==undefined&&<EvaluationDatasetEditor {...(editing ? {initial:editing} : {})} onClose={()=>setEditing(undefined)} onSaved={saved=>{
      setDatasets(items=>[...items.filter(item=>item.id!==saved.id),saved].sort((a,b)=>a.name.localeCompare(b.name)));
      setState(state=>({...state,targets:state.targets.map(target=>target.evaluation_dataset?.id===saved.id
        ? {...target,evaluation_dataset:saved}:target)}));
      setEditing(undefined);
    }}/>}
  </Frame>;
}
