import {useEffect,useState} from 'react';
import {useCurrentProjectId} from '@/hooks/use-project';
import type {EvaluationDataset,Target} from './contracts';
import {useWorkbench} from './provider';
import {executionApi,executionPages,type TargetRunConfig,type EndpointRegistry,type RunEndpoint} from './remote';
import {Button,ErrorText,Field,Input,Modal,Select,Textarea} from './ui';

export function EvaluationConfigurator({initial,onClose,onSaved}:{initial?:Target|undefined;onClose():void;onSaved(id?:string):void}) {
 const {state,setState}=useWorkbench(), project=useCurrentProjectId();
 const [id]=useState(initial?.id??crypto.randomUUID());
 const [name,setName]=useState(initial?.name??'');
 const [description,setDescription]=useState(initial?.definition??'');
 const [type,setType]=useState<'guardrail'|'http'|'hermes'|'a2a'>(initial?.kind==='AGENT' ? initial.protocol??'http' : 'guardrail');
 const [agentId,setAgentId]=useState(initial?.components?.find(ref=>ref.kind==='agent')?.id??id);
 const [agentVersion,setAgentVersion]=useState(initial?.components?.find(ref=>ref.kind==='agent')?.version??'1.0.0');
 const [benchmark,setBenchmark]=useState('');
 const [datasetId,setDatasetId]=useState(initial?.evaluation_dataset?.id??'');
 const [datasets,setDatasets]=useState<EvaluationDataset[]>([]);
 const [environment,setEnvironment]=useState('');
 const [registry,setRegistry]=useState<EndpointRegistry>({providers:[]});
 const [endpoint,setEndpoint]=useState<RunEndpoint|null>(null);
 const [busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const [legacyRevision,setLegacyRevision]=useState<string>();
 const isAgent=type!=='guardrail';
 const agentDatasets=state.datasets.flatMap(d=>d.versions.filter(v=>(v.scorerIds?.length??0)&&v.evaluation_type!=='guardrail').map(v=>({id:d.id,...v})));
 const agentDataset=agentDatasets.find(d=>JSON.stringify([d.id,d.version])===benchmark);
 const dataset=datasets.find(item=>item.id===datasetId);
 const legacy=dataset?.legacy_read_only===true;
 const environments=state.environments.flatMap(e=>e.versions.filter(v=>isAgent||legacy||v.modelId==='none').map(v=>({id:e.id,...v})));
 const env=environments.find(e=>`${e.id}:${e.version}`===environment);
 useEffect(()=>{
  let active=true;
  Promise.all([
   executionPages<EvaluationDataset>(project,'evaluation-datasets?include_legacy=true'),
   executionApi<EndpointRegistry>(project,'guardrail-instances'),
   initial?executionApi<TargetRunConfig>(project,`targets/${encodeURIComponent(id)}/config`).catch(e=>{if(e.status!==404)throw e;return null;}):null,
  ]).then(([items,instances,config])=>{
   if(!active)return;
   const ownLegacy=initial?.kind==='GUARDRAIL' && items.find(item=>item.legacy_read_only && item.id===`dataset-${id}`);
   setDatasets(items.filter(item=>!item.legacy_read_only||item===ownLegacy));setRegistry(instances);
   if(ownLegacy&&config){
    setDatasetId(ownLegacy.id);
    setLegacyRevision(config.revision);
   }
   if(config){setBenchmark(JSON.stringify([config.dataset_id,config.dataset_version]));setEnvironment(`${config.environment_id}:${config.environment_version}`);setEndpoint(config.default_endpoint??null);}
  }).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;};
 },[project,id,initial]);
 async function save(run:boolean){
  if(busy||!env||!name.trim()||(isAgent?!agentDataset:!dataset))return;
  setBusy(true);setError('');
  try{
   const saved=await executionApi<Target>(project,`targets/${encodeURIComponent(id)}/configuration`,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
     revision:initial?.revision,
     target:{id,name:name.trim(),kind:isAgent?'AGENT':'GUARDRAIL',guardrail_id:null,provider:null,version:initial?.version??1,definition:description,
      ...(isAgent?{protocol:type,components:[...(initial?.components??[]).filter(ref=>ref.kind!=='agent'),{kind:'agent',id:agentId,version:agentVersion}]}:{})},
     config:isAgent?{dataset_id:agentDataset!.id,dataset_version:agentDataset!.version,environment_id:env.id,environment_version:env.version,
      scorer_selection:'dataset',scoring_mode:'installed',data_source:'published'}:
      {evaluation_dataset_id:dataset!.id,environment_id:env.id,environment_version:env.version,
       ...(legacy?{legacy_config_revision:legacyRevision}:{default_endpoint:endpoint})},
    }),
   });
   setState(s=>({...s,targets:s.targets.some(t=>t.id===id)?s.targets.map(t=>t.id===id?saved:t):[...s.targets,saved]}));
   onSaved(run?id:undefined);
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 const canSave=!busy&&!loading&&!!name.trim()&&!!env&&(isAgent?!!agentDataset&&!!agentId&&!!agentVersion:!!dataset);
 return <Modal title={initial?'Configure evaluation':'New evaluation'} description="Choose a dataset and the defaults for its runs."
  onClose={()=>{if(!busy)onClose();}} footer={<><ErrorText message={error}/><div className="flex justify-end gap-2">
   <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
   <Button variant="outline" disabled={!canSave} onClick={()=>void save(false)}>Save</Button>
   <Button disabled={!canSave} onClick={()=>void save(true)}>Save & run</Button>
  </div></>}>
 {loading?<p>Loading configuration…</p>:<fieldset disabled={busy} className="space-y-3">
  <div className="rounded border p-3 text-sm"><strong>{initial?.name??name}</strong><span className="ml-2 text-muted-foreground">Target v{initial?.version??1}</span><p className="mt-1 text-xs">Agent identity and runtime configuration are managed in the Target tab.</p></div>
  {isAgent ? <>
   <Field label="Benchmark *"><Select value={benchmark} onChange={event=>setBenchmark(event.target.value)}>
    <option value="">Select benchmark</option>{agentDatasets.map(d=><option key={JSON.stringify([d.id,d.version])} value={JSON.stringify([d.id,d.version])}>{d.name} · v{d.version}</option>)}
   </Select></Field>
  </> : <>
  <Field label="Dataset *" hint="Manage benchmark membership and evaluators in Datasets.">
   <Select value={datasetId} onChange={e=>setDatasetId(e.target.value)}>
    <option value="">Select dataset</option>
    {datasetId&&!dataset&&<option value={datasetId} disabled>Dataset unavailable</option>}
    {datasets.map(item=><option key={item.id} value={item.id}>{item.name} · {item.benchmarks.length} benchmarks{item.legacy_read_only?' · Legacy Guardrail':''}</option>)}
   </Select>
  </Field>
  {dataset&&<details className="rounded border px-3 py-2">
   <summary className="cursor-pointer text-xs font-medium">{dataset.benchmarks.length} benchmarks</summary>
   <ul className="mt-2 flex flex-wrap gap-2 text-xs text-muted-foreground" aria-label="Selected benchmarks">
    {dataset.benchmarks.map(b=>{
     const version=state.datasets.find(item=>item.id===b.benchmark_id)?.versions.find(v=>v.version===b.benchmark_version);
     return <li className="rounded border px-2 py-1" key={b.benchmark_id}>{version?.name??b.benchmark_id} · v{b.benchmark_version}</li>;
    })}
   </ul>
  </details>}
  {!legacy&&<Field label="Default Guardrail endpoint">
  <Select value={endpoint?JSON.stringify(endpoint):''} onChange={e=>setEndpoint(e.target.value?JSON.parse(e.target.value):null)}>
   <option value="">Require selection at trigger</option>
   {endpoint&&!registry.providers.some(p=>p.id===endpoint.provider&&p.instances.some(i=>i.id===endpoint.guardrail_id))&&
    <option value={JSON.stringify(endpoint)}>{endpoint.provider} / {endpoint.guardrail_id} (unavailable)</option>}
   {registry.providers.flatMap(p=>p.instances.map(i=><option key={JSON.stringify([p.id,i.id])} disabled={!i.enabled}
    value={JSON.stringify({provider:p.id,guardrail_id:i.id})}>{p.name} / {i.name||i.id}{!i.enabled?' (disabled)':''}</option>))}
  </Select>
 </Field>}</>}
  <details open={!env||undefined} className="rounded border px-3 py-2">
   <summary className="cursor-pointer text-sm">Runner profile {env?`· ${env.name} v${env.version}`:'· required'}</summary>
   <div className="mt-3 space-y-3">
    <Field label="Runner profile *"><Select value={environment} onChange={e=>setEnvironment(e.target.value)}>
     <option value="">Select a runner profile</option>
     {environment&&!env&&<option value={environment} disabled>Unavailable profile</option>}
     {environments.map(item=><option key={`${item.id}:${item.version}`} value={`${item.id}:${item.version}`}>
      {item.name} · v{item.version} · {item.cpuMillicores}m CPU · {item.memoryMiB} MiB
     </option>)}
    </Select></Field>
    <Field label="Description"><Textarea value={description} onChange={e=>setDescription(e.target.value)}/></Field>
   </div>
  </details>
 </fieldset>}
 </Modal>;
}
