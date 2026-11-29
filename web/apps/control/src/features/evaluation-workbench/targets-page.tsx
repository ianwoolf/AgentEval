import {useEffect,useState} from 'react';
import {useCurrentProjectId} from '@/hooks/use-project';
import {executionApi,executionPages} from './remote';
import {useWorkbench} from './provider';
import type {Target} from './contracts';
import {Button,ErrorText,Field,Frame,Input,Select,Textarea,Tabs,Pill} from './ui';

export interface AgentConfiguration {
 runtime:'codex';agent_id:string;agent_version:string;model_id:string;
 prompt_id:string;prompt_version:string;prompt:string;files:Record<string,string>;
 output_schema:Record<string,unknown>|null;timeout_seconds:number;
}
type RegisteredTarget=Target&{agent_config?:AgentConfiguration|null};
type Instance={status:string;version:number|null;name?:string;stale?:boolean;endpoint?:string;config_hash?:string};
const blank=():AgentConfiguration=>({runtime:'codex',agent_id:'',agent_version:'1.0.0',model_id:'glm-dev',prompt_id:'',prompt_version:'1.0.0',prompt:'You are a helpful assistant. Use workspace files as the source of truth.',files:{},output_schema:null,timeout_seconds:150});
const send=(body:unknown)=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});

export function TargetsPage(){
 const project=useCurrentProjectId(),{setState}=useWorkbench();
 const [items,setItems]=useState<RegisteredTarget[]>([]),[selected,setSelected]=useState<RegisteredTarget|null>(null);
 const [creating,setCreating]=useState(false),[tab,setTab]=useState('Configuration');
 const [id,setId]=useState(''),[name,setName]=useState(''),[mode,setMode]=useState('codex');
 const [cfg,setCfg]=useState(blank),[files,setFiles]=useState('{}'),[schema,setSchema]=useState('');
 const [agentId,setAgentId]=useState(''),[agentVersion,setAgentVersion]=useState('1.0.0');
 const [instance,setInstance]=useState<Instance|null>(null),[logs,setLogs]=useState('');
 const [versions,setVersions]=useState<Array<RegisteredTarget&{config_hash?:string}>>([]);
 const [models,setModels]=useState<Array<{model_id:string;model:string}>>([]);
 const [message,setMessage]=useState(''),[result,setResult]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [search,setSearch]=useState('');
 async function load(){const rows=await executionPages<RegisteredTarget>(project,'targets');setItems(rows);setState(s=>({...s,targets:rows}));}
 useEffect(()=>{void load().catch(e=>setError(e.message));void executionApi<{items:typeof models}>(project,'agent-runtime-profiles').then(r=>setModels(r.items)).catch(e=>setError(e.message));},[project]);
 function choose(t:RegisteredTarget|null){
  setSelected(t);setCreating(!t);setId(t?.id??'');setName(t?.name??'');setTab('Configuration');setError('');setNotice('');setResult('');setLogs('');setInstance(null);
  const c=t?.agent_config??blank();setCfg(c);setFiles(JSON.stringify(c.files,null,2));setSchema(c.output_schema?JSON.stringify(c.output_schema,null,2):'');
  setMode(t?.agent_config?'codex':t?.kind==='GUARDRAIL'?'guardrail':t?.protocol??'codex');
  setAgentId(t?.components?.find(x=>x.kind==='agent')?.id??'');setAgentVersion(t?.components?.find(x=>x.kind==='agent')?.version??'1.0.0');
 }
 useEffect(()=>{
  if(!selected)return;let active=true;
  async function refresh(){try{
   const [i,l]=await Promise.all([executionApi<Instance>(project,`targets/${selected!.id}/instance`),executionApi<{logs:string}>(project,`targets/${selected!.id}/instance/logs`)]);
   if(active){setInstance(i);setLogs(l.logs);}
  }catch(e){if(active)setError((e as Error).message);}}
  void refresh();const timer=setInterval(()=>void refresh(),4000);
  void executionApi<{items:typeof versions}>(project,`targets/${selected.id}/versions`).then(r=>{if(active)setVersions(r.items);}).catch(e=>{if(active)setError(e.message);});
  return()=>{active=false;clearInterval(timer);};
 },[project,selected]);
 async function publish(){setBusy(true);setError('');try{
  const config=mode==='codex'?{...cfg,agent_id:cfg.agent_id||id,prompt_id:cfg.prompt_id||id+'-prompt',files:JSON.parse(files),output_schema:schema.trim()?JSON.parse(schema):null}:null;
  const payload={id,name,kind:mode==='guardrail'?'GUARDRAIL':'AGENT',version:(selected?.version??0)+1,definition:selected?.definition??'',revision:selected?.revision,
   protocol:mode==='guardrail'?null:mode==='codex'?'http':mode,agent_config:config,
   components:config?null:mode==='guardrail'?null:[{kind:'agent',id:agentId||id,version:agentVersion}],provider:selected?.provider??null,guardrail_id:selected?.guardrail_id??null};
  const saved=await executionApi<RegisteredTarget>(project,`targets/${encodeURIComponent(id)}`,send(payload));await load();choose(saved);setNotice(`Published Target v${saved.version}. Existing instances keep their pinned version.`);
 }catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function action(kind:'start'|'stop'|'invoke'){if(!selected)return;setBusy(true);setError('');try{
  const path=`targets/${selected.id}/instance`;
  if(kind==='invoke'){const value=await executionApi(project,path+'/invoke',send({message}));setResult(JSON.stringify(value,null,2));}
  else {const info=await executionApi<Instance>(project,path,kind==='start'?send({version:selected.version}):{method:'DELETE'});setInstance(info);}
 }catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 const field=(key:keyof AgentConfiguration,value:string|number)=>setCfg(c=>({...c,[key]:value}));
 return <Frame title="Target" description="Manage the Agent, its versioned configuration and standalone runtime. Evaluation settings live in Evaluation."
 action={<Button onClick={()=>choose(null)}>New target</Button>}>
 <ErrorText message={error}/>{notice&&<p role="status" className="text-sm text-emerald-700">{notice}</p>}
 <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
 <aside className="space-y-2"><Input aria-label="Search targets" placeholder="Search targets…" value={search} onChange={e=>setSearch(e.target.value)}/>
 {items.filter(t=>(t.name+' '+t.id).toLowerCase().includes(search.toLowerCase())).map(t=><button key={t.id} onClick={()=>choose(t)} className={`w-full rounded border p-3 text-left ${selected?.id===t.id?'border-primary bg-primary/5':''}`}>
 <span className="block text-sm font-medium">{t.name}</span><span className="block truncate font-mono text-xs text-muted-foreground">{t.id}</span>
 <span className="mt-2 flex justify-between text-xs"><span>{t.agent_config?'Codex · managed':t.kind==='GUARDRAIL'?'Guardrail':`${t.protocol?.toUpperCase()??'HTTP'} · external`}</span><span>Target v{t.version}</span></span></button>)}
 </aside>
 <section className="min-w-0 rounded border p-4">{!selected&&!creating?<p className="text-sm text-muted-foreground">Select a target or create one. No dataset or evaluator is needed to start an Agent.</p>:<>
 <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">{selected?.name??'New target'}</h2><p className="font-mono text-xs text-muted-foreground">{selected?`${selected.id} · Target v${selected.version}`:'Define once, publish, then start independently.'}</p></div>{instance&&<Pill>{instance.status}{instance.version?` · v${instance.version}`:''}</Pill>}</div>
 <Tabs items={['Configuration','Runtime & debug','Versions']} active={tab} onChange={setTab}/>
 {tab==='Configuration'&&<div className="mt-3 space-y-3">
 <div className="grid gap-3 sm:grid-cols-3"><Field label="Target name"><Input value={name} onChange={e=>setName(e.target.value)}/></Field><Field label="Target ID"><Input disabled={!!selected} value={id} onChange={e=>setId(e.target.value)}/></Field><Field label="Runtime"><Select value={mode} onChange={e=>setMode(e.target.value)}><option value="codex">Codex · managed</option><option value="http">HTTP · external</option><option value="hermes">Hermes · external</option><option value="a2a">A2A · external</option><option value="guardrail">Guardrail</option></Select></Field></div>
 {mode==='codex'?<>
 <div className="grid gap-3 sm:grid-cols-3"><Field label="Agent ID"><Input value={cfg.agent_id} placeholder={id} onChange={e=>field('agent_id',e.target.value)}/></Field><Field label="Agent version"><Input value={cfg.agent_version} onChange={e=>field('agent_version',e.target.value)}/></Field><Field label="Model"><Select value={cfg.model_id} onChange={e=>field('model_id',e.target.value)}>{models.map(m=><option key={m.model_id} value={m.model_id}>{m.model_id} · {m.model}</option>)}</Select></Field></div>
 <div className="grid gap-3 sm:grid-cols-3"><Field label="Prompt ID"><Input value={cfg.prompt_id} placeholder={id+'-prompt'} onChange={e=>field('prompt_id',e.target.value)}/></Field><Field label="Prompt version"><Input value={cfg.prompt_version} onChange={e=>field('prompt_version',e.target.value)}/></Field><Field label="Timeout (seconds)"><Input type="number" min={10} max={300} value={cfg.timeout_seconds} onChange={e=>field('timeout_seconds',Number(e.target.value))}/></Field></div>
 <Field label="Agent instructions"><Textarea rows={5} value={cfg.prompt} onChange={e=>field('prompt',e.target.value)}/></Field>
 <details className="rounded border p-2"><summary className="cursor-pointer text-sm">Workspace files & output format</summary><div className="mt-2 grid gap-3 sm:grid-cols-2"><Field label="Files (filename → text JSON)"><Textarea className="font-mono text-xs" rows={6} value={files} onChange={e=>setFiles(e.target.value)}/></Field><Field label="Output JSON schema (optional)"><Textarea className="font-mono text-xs" rows={6} value={schema} onChange={e=>setSchema(e.target.value)}/></Field></div></details>
 <p className="text-xs text-muted-foreground">Agent ID + version pins this configuration. Change the Agent version when configuration changes; change the Prompt version when instructions change.</p>
 </>:mode!=='guardrail'?<><div className="grid gap-3 sm:grid-cols-2"><Field label="Agent ID"><Input value={agentId} placeholder={id} onChange={e=>setAgentId(e.target.value)}/></Field><Field label="Agent version"><Input value={agentVersion} onChange={e=>setAgentVersion(e.target.value)}/></Field></div><p className="text-sm text-muted-foreground">This target is externally managed. Register its endpoint on the server. Identity labels do not contain its executable configuration.</p></>:<p className="text-sm">Guardrail connections are selected in the evaluation configuration.</p>}
 <div className="flex justify-end"><Button disabled={busy||!id||!name} onClick={()=>void publish()}>{selected?'Publish next version':'Create target'}</Button></div>
 </div>}
 {tab==='Runtime & debug'&&<div className="mt-3 space-y-3">{!selected?.agent_config?<p className="text-sm text-muted-foreground">External target. Publish a managed Codex configuration to use start, stop and debug.</p>:<>
 <div className="flex flex-wrap items-center gap-2"><Button disabled={busy||instance?.status!=='Stopped'} onClick={()=>void action('start')}>Start agent</Button><Button variant="outline" disabled={busy||!instance||instance.status==='Stopped'} onClick={()=>void action('stop')}>Stop agent</Button><span className="text-xs text-muted-foreground">Kubernetes · Agent only · No dataset or evaluator</span></div>
 {instance?.stale&&<p role="alert" className="text-sm text-amber-700">This instance uses an older Target version. Stop it, then start the current version.</p>}
 {instance?.endpoint&&<p className="break-all font-mono text-xs">{instance.endpoint}</p>}
 <Field label="Test input"><Textarea rows={2} value={message} onChange={e=>setMessage(e.target.value)} placeholder="Ask the Agent a question…"/></Field><Button disabled={busy||instance?.status!=='Running'||instance.stale||!message.trim()} onClick={()=>void action('invoke')}>{busy?'Working…':'Send to agent'}</Button>
 <div className="grid gap-3 xl:grid-cols-2"><div><h3 className="mb-1 text-sm font-medium">Response & tool evidence</h3><pre className="h-64 overflow-auto whitespace-pre-wrap rounded bg-muted p-3 text-xs">{result||'Responses appear here. Debug calls do not create evaluation reports.'}</pre></div><div><h3 className="mb-1 text-sm font-medium">Runtime logs</h3><pre className="h-64 overflow-auto whitespace-pre-wrap rounded bg-muted p-3 text-xs">{logs||'No runtime logs yet.'}</pre></div></div>
 </>}</div>}
 {tab==='Versions'&&<div className="mt-3 max-h-[60vh] space-y-2 overflow-auto">{versions.slice().reverse().map(v=><details key={v.version} className="rounded border p-3"><summary className="cursor-pointer text-sm">Target v{v.version} · {v.agent_config?`${v.agent_config.agent_id} @ ${v.agent_config.agent_version}`:'External identity'}{v.version===selected?.version?' · Current':''}</summary><pre className="mt-2 overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify(v,null,2)}</pre></details>)}</div>}
 </>}</section></div></Frame>;
}
