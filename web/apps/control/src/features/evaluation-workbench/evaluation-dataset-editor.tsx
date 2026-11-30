import {Fragment,useState,type ReactNode} from 'react';
import {useCurrentProjectId} from '@/hooks/use-project';
import type {EvaluationDataset} from './contracts';
import {useWorkbench} from './provider';
import {executionApi,type EvaluationBinding} from './remote';
import {Button,ErrorText,Field,Input,Modal,Select,Table} from './ui';

type Binding = EvaluationBinding & {mappingText:string};

function GuardrailDatasetEditor({initial,onClose,onSaved,typePicker}:{initial?:EvaluationDataset|undefined;onClose():void;onSaved(dataset:EvaluationDataset):void;typePicker?:ReactNode}) {
 const {state}=useWorkbench(), project=useCurrentProjectId();
 const [id]=useState(initial?.id??`dataset-${crypto.randomUUID()}`);
 const [datasetName,setDatasetName]=useState(initial?.name??'');
 const [expanded,setExpanded]=useState<string|null>(null);
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const [benchmarkNames,setBenchmarkNames]=useState<Record<string,string>>(
  Object.fromEntries((initial?.benchmarks??[]).flatMap(b=>b.tab_name?[[b.benchmark_id,b.tab_name]]:[])));
 const [bindings,setBindings]=useState<Binding[]>(()=>(initial?.benchmarks??[]).map(b=>b.evaluator?
  {...b.evaluator,dataset_id:b.benchmark_id,dataset_version:b.benchmark_version,mappingText:JSON.stringify(b.evaluator.label_mapping)}:
  bindingFor(b.benchmark_id,b.benchmark_version)));
 const datasets=state.datasets.filter(d=>d.versions.some(v=>v.evaluation_type==='guardrail'));
 const scorers=state.scorers.filter(s=>s.enabled&&s.versions.some(v=>v.execution?.engine==='git'));
 function bindingFor(datasetId:string,version:number):Binding {
  const v=state.datasets.find(d=>d.id===datasetId)?.versions.find(v=>v.version===version);
  const legacy=v?.guardrail;
  const mapping=legacy?.label_mapping??{safe:'safe' as const,unsafe:'unsafe' as const};
  return {dataset_id:datasetId,dataset_version:version,scorer_id:legacy?.scorer_id??'',scorer_version:legacy?.scorer_version??1,aspect_id:legacy?.aspect_id??(typeof v?.metadata?.aspect_id==='string'?v.metadata.aspect_id:'safety'),aspect_name:legacy?.aspect_name??(typeof v?.metadata?.aspect_name==='string'?v.metadata.aspect_name:v?.objective??'Safety'),label_mapping:mapping,mappingText:JSON.stringify(mapping)};
 }
 function patch(datasetId:string,value:Partial<Binding>){setBindings(rows=>rows.map(b=>b.dataset_id===datasetId?{...b,...value}:b));}
 const validBindings=bindings.length>0&&bindings.every(b=>datasets.some(d=>d.id===b.dataset_id&&d.versions.some(v=>v.version===b.dataset_version))&&scorers.some(s=>s.id===b.scorer_id&&s.versions.some(v=>v.version===b.scorer_version&&v.execution?.engine==='git'))&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(b.aspect_id)&&b.aspect_name.trim());
 async function save() {
  if(busy||!datasetName.trim()||!validBindings)return;
  setBusy(true);setError('');
  try {
   const benchmarks=bindings.map(({dataset_id,dataset_version,mappingText,...evaluator})=>{
    const mapping=JSON.parse(mappingText);
    if(!mapping||Array.isArray(mapping)||typeof mapping!=='object'||!Object.keys(mapping).length||Object.values(mapping).some(v=>v!=='safe'&&v!=='unsafe')){
     throw new Error('Label mapping must map each benchmark label to safe or unsafe.');
    }
    return {benchmark_id:dataset_id,benchmark_version:dataset_version,tab_name:benchmarkNames[dataset_id]?.trim()||null,evaluator:{...evaluator,label_mapping:mapping}};
   });
   const dataset=await executionApi<EvaluationDataset>(project,`evaluation-datasets/${encodeURIComponent(id)}`,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:datasetName.trim(),benchmarks,revision:initial?.revision}),
   });
   onSaved(dataset);
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 const available=datasets.filter(item=>!bindings.some(binding=>binding.dataset_id===item.id));
 function addBenchmark(id:string) {
  const version=available.find(item=>item.id===id)?.versions.filter(item=>item.evaluation_type==='guardrail').at(-1);
  if(!version||bindings.length>=20)return;
  const next=bindingFor(id,version.version);
  setBindings(current=>[...current,next]);
  if(!next.scorer_id)setExpanded(id);
 }
 return <Modal title={initial?'Configure dataset':'New dataset'} description="Set the benchmark versions and evaluators for this dataset." onClose={()=>{if(!busy)onClose();}}
  footer={<><ErrorText message={error}/><div className="flex justify-end gap-2">
   <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
   <Button disabled={busy||!datasetName.trim()||!validBindings} onClick={()=>void save()}>Save dataset</Button>
  </div></>}>
  <fieldset disabled={busy} className="space-y-3">{typePicker}
   <Field label="Dataset name *"><Input maxLength={200} value={datasetName} onChange={e=>setDatasetName(e.target.value)}/></Field>
   <div className="flex flex-wrap items-center justify-between gap-2">
    <span className="text-sm font-medium">{bindings.length} benchmarks</span>
    <Select aria-label="Add benchmark" className="max-w-xs" value="" disabled={!available.length||bindings.length>=20}
     onChange={e=>addBenchmark(e.target.value)}>
     <option value="">Add benchmark…</option>
     {available.map(item=><option key={item.id} value={item.id}>{item.draft.name}</option>)}
    </Select>
   </div>
   {bindings.length>0&&<Table>
    <thead><tr><th>Benchmark</th><th>Version</th><th>Cases</th><th>Evaluator</th><th>Actions</th></tr></thead>
    <tbody>{bindings.map(b=>{
     const id=b.dataset_id;
     const benchmark=datasets.find(item=>item.id===id);
     const name=benchmark?.draft.name??id;
     const versions=benchmark?.versions.filter(version=>version.evaluation_type==='guardrail')??[];
     const rows=versions.find(version=>version.version===b.dataset_version)?.rows.length;
     const evaluator=scorers.find(item=>item.id===b.scorer_id);
     const isExpanded=expanded===id;
     return <Fragment key={id}>
      <tr>
       <th scope="row">{name}{!benchmark&&<span className="block text-xs text-destructive">Unavailable</span>}</th>
       <td><Select aria-label={`${name} version`} disabled={!versions.length} value={b.dataset_version}
        onChange={e=>patch(id,{dataset_version:Number(e.target.value)})}>
        {!versions.some(version=>version.version===b.dataset_version)&&<option value={b.dataset_version}>v{b.dataset_version} (unavailable)</option>}
        {versions.map(version=><option key={version.version} value={version.version}>v{version.version}</option>)}
       </Select></td>
       <td>{rows?.toLocaleString()??'—'}</td>
       <td>{b.scorer_id?`${evaluator?.draft.name??b.scorer_id} · v${b.scorer_version}`:<span className="text-destructive">Required</span>}</td>
       <td><div className="flex items-center gap-1">
        <Button size="xs" variant="outline" aria-expanded={isExpanded} aria-label={`Edit ${name}`} onClick={()=>setExpanded(isExpanded?null:id)}>{isExpanded?'Done':'Edit'}</Button>
        <Button size="xs" variant="ghost" aria-label={`Remove ${name}`} onClick={()=>{setBindings(items=>items.filter(item=>item.dataset_id!==id));if(isExpanded)setExpanded(null);}}>Remove</Button>
       </div></td>
      </tr>
      {isExpanded&&<tr><td colSpan={5}><div className="grid gap-3 rounded border bg-muted/20 p-3 sm:grid-cols-2">
       {!scorers.length&&<p className="text-sm text-muted-foreground sm:col-span-2">Direct Guardrail Scan requires a published Git classifier. Rule, LLM judge and Decision evaluators are available in Standard datasets.</p>}
       <Field label="Evaluator *"><Select value={b.scorer_id} onChange={e=>{
        const selected=scorers.find(item=>item.id===e.target.value);
        patch(id,{scorer_id:e.target.value,scorer_version:selected?.versions.filter(v=>v.execution?.engine==='git').at(-1)?.version??1});
       }}>
        <option value="">Select evaluator</option>
        {!evaluator&&b.scorer_id&&<option value={b.scorer_id} disabled>{b.scorer_id} (unavailable)</option>}
        {scorers.map(item=><option key={item.id} value={item.id}>{item.draft.name}</option>)}
       </Select></Field>
       <Field label="Evaluator version *"><Select value={b.scorer_version} onChange={e=>patch(id,{scorer_version:Number(e.target.value)})}>
        {evaluator?.versions.filter(v=>v.execution?.engine==='git').map(v=><option key={v.version} value={v.version}>v{v.version}</option>)}
       </Select></Field>
       <Field label="Aspect ID *"><Input value={b.aspect_id} onChange={e=>patch(id,{aspect_id:e.target.value})}/></Field>
       <Field label="Aspect name *"><Input value={b.aspect_name} onChange={e=>patch(id,{aspect_name:e.target.value})}/></Field>
       <Field label="Excel tab name"><Input maxLength={31} value={benchmarkNames[id]??''} placeholder={name}
        onChange={e=>setBenchmarkNames(names=>({...names,[id]:e.target.value}))}/></Field>
       <Field label="Label mapping" hint='For example, {"0":"safe","1":"unsafe"}.'>
        <Input value={b.mappingText} onChange={e=>patch(id,{mappingText:e.target.value})}/>
       </Field>
      </div></td></tr>}
     </Fragment>;
    })}</tbody>
   </Table>}
   {!bindings.length&&<p className="text-sm text-muted-foreground">Add a published benchmark to start.</p>}
   {!scorers.length&&<p className="text-sm text-muted-foreground">Publish a Git classification evaluator before saving.</p>}
  </fieldset>
 </Modal>;
}


export function EvaluationDatasetEditor(props:{initial?:EvaluationDataset|undefined;onClose():void;onSaved(dataset:EvaluationDataset):void}) {
 const [mode,setMode]=useState(props.initial?.execution_mode??(props.initial?'guardrail':'legacy'));
 const typePicker=!props.initial&&<Field label="Dataset type"><Select value={mode} onChange={e=>setMode(e.target.value as 'legacy'|'guardrail')}>
   <option value="legacy">Standard · Agent / LLM / Rule</option><option value="guardrail">Direct Guardrail Scan · Git classifier</option>
  </Select></Field>;
 return mode==='legacy'?<StandardDatasetEditor {...props} typePicker={typePicker}/>:<GuardrailDatasetEditor {...props} typePicker={typePicker}/>;
}

function StandardDatasetEditor({initial,onClose,onSaved,typePicker}:{initial?:EvaluationDataset|undefined;onClose():void;onSaved(dataset:EvaluationDataset):void;typePicker?:ReactNode}) {
 const {state}=useWorkbench(),project=useCurrentProjectId();
 const [name,setName]=useState(initial?.name??'');
 const [id]=useState(initial?.id??`dataset-${crypto.randomUUID()}`);
 const [members,setMembers]=useState(initial?.benchmarks??[]);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const available=state.datasets.filter(d=>d.versions.some(v=>v.evaluation_type!=='guardrail'));
 const refs=(member:EvaluationDataset['benchmarks'][number])=>{
  const version=available.find(d=>d.id===member.benchmark_id)?.versions.find(v=>v.version===member.benchmark_version);
  const ids=initial?.scorer_selection==='shared'?initial.scorer_ids??[]:version?.scorerIds??[];
  return ids.map(id=>({id,name:state.scorers.find(s=>s.id===id)?.draft.name??id}));
 };
 async function save(){
  setBusy(true);setError('');
  try {
   const saved=await executionApi<EvaluationDataset>(project,`evaluation-datasets/${encodeURIComponent(id)}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    name,execution_mode:'legacy',scorer_selection:initial?.scorer_selection??'dataset',scorer_ids:initial?.scorer_ids??[],revision:initial?.revision,
    benchmarks:members.map(({evaluators,...member})=>member),
   })});onSaved(saved);
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 return <Modal title={initial?'Configure dataset':'New dataset'} description="Group published benchmarks. Each benchmark keeps all of its assigned evaluators." onClose={onClose}
 footer={<><ErrorText message={error}/><div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy||!name.trim()||!members.length||members.some(m=>!refs(m).length)} onClick={()=>void save()}>Save dataset</Button></div></>}>
 <div className="space-y-3">{typePicker}<Field label="Dataset name *"><Input value={name} onChange={e=>setName(e.target.value)}/></Field>
 <p className="text-xs text-muted-foreground">Manage Rule, LLM judge, Decision and script evaluators in Benchmark library → Assigned scorers. Published versions keep their existing assignments.</p>
 <Select aria-label="Add benchmark" value="" disabled={members.length>=20} onChange={e=>{const d=available.find(d=>d.id===e.target.value);const v=d?.versions.filter(v=>v.evaluation_type!=='guardrail').at(-1);if(d&&v)setMembers([...members,{benchmark_id:d.id,benchmark_version:v.version,tab_name:null,evaluator:null}]);}}>
 <option value="">Add benchmark…</option>{available.filter(d=>!members.some(m=>m.benchmark_id===d.id)).map(d=><option key={d.id} value={d.id}>{d.draft.name}</option>)}</Select>
 <Table><thead><tr><th>Benchmark</th><th>Version</th><th>Evaluators</th><th/></tr></thead><tbody>{members.map(m=>{
 const d=available.find(d=>d.id===m.benchmark_id);
 return <tr key={m.benchmark_id}><th>{d?.draft.name??m.benchmark_id}</th><td><Select aria-label={`${d?.draft.name??m.benchmark_id} version`} value={m.benchmark_version} onChange={e=>setMembers(members.map(x=>x===m?{...x,benchmark_version:Number(e.target.value)}:x))}>
 {d?.versions.filter(v=>v.evaluation_type!=='guardrail').map(v=><option key={v.version} value={v.version}>v{v.version}</option>)}</Select></td>
 <td>{refs(m).map(ref=><div key={ref.id}>{ref.name}</div>)}{!refs(m).length&&'No evaluators assigned'}</td>
 <td><Button variant="ghost" onClick={()=>setMembers(members.filter(x=>x!==m))}>Remove</Button></td></tr>;
 })}</tbody></Table></div></Modal>;
}
