import {useEffect,useRef,useState} from 'react';
import {executionApi} from './remote';
import {Button,ErrorText,Select,Textarea} from './ui';

type Turn={id:string;trace_id:string;message:string;answer:string;status:'running'|'completed'|'error';error?:string;created_at:string;deadline:string};
type Conversation={id:string;name:string;data:{target_version:number;turns:Turn[]}};
type Summary={id:string;name:string;created_at:string;target_version:number};
type Detail={data:{trace_id:string;content_omitted?:boolean;result?:{actual_output?:unknown;tools_called?:unknown[]};telemetry?:{requests?:Array<{status_code?:number;duration_ms:number;request:unknown;response:unknown;provider_request_id?:string}>;events?:unknown[]}}};
const post=(value:unknown)=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});

export function AgentDebugChat({project,targetId,version,ready}:{project:string;targetId:string;version:number;ready:boolean}){
 const root=`targets/${encodeURIComponent(targetId)}/debug/conversations`;
 const [sessions,setSessions]=useState<Summary[]>([]),[total,setTotal]=useState(0);
 const [chat,setChat]=useState<Conversation|null>(null),[message,setMessage]=useState('');
 const [busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const [details,setDetails]=useState<Record<string,Detail>>({}),[inspecting,setInspecting]=useState('');
 const bottom=useRef<HTMLDivElement>(null);
 const pending=chat?.data.turns.some(t=>t.status==='running'&&new Date(t.deadline).getTime()>Date.now())??false;
 const stale=!!chat&&chat.data.target_version!==version;
 const disabled=busy||loading||pending;
 useEffect(()=>{let active=true;
  void (async()=>{try{
   const page=await executionApi<{items:Summary[];total:number}>(project,root);
   if(!active)return;setSessions(page.items);setTotal(page.total);
   const first=page.items.slice().sort((a,b)=>b.created_at.localeCompare(a.created_at))[0];
   if(first){const value=await executionApi<Conversation>(project,`${root}/${first.id}`);if(active)setChat(value);}
  }catch(e){if(active)setError((e as Error).message);}finally{if(active)setLoading(false);}})();
  return()=>{active=false;};
 },[project,root]);
 useEffect(()=>{bottom.current?.scrollIntoView?.({block:'nearest'});},[chat]);
 useEffect(()=>{if(!pending||!chat)return;let active=true;
  const timer=setInterval(()=>{void executionApi<Conversation>(project,`${root}/${chat.id}`).then(c=>{if(active)setChat(c);}).catch(e=>{if(active)setError((e as Error).message);});},3000);
  return()=>{active=false;clearInterval(timer);};
 },[pending,chat?.id,project,root]);
 async function choose(id:string){setLoading(true);setError('');try{setChat(await executionApi<Conversation>(project,`${root}/${id}`));setDetails({});setMessage('');}catch(e){setError((e as Error).message);}finally{setLoading(false);}}
 async function send(){if(disabled||!ready||stale||!message.trim())return;setBusy(true);setError('');try{
  let current=chat;
  if(!current){current=await executionApi<Conversation>(project,root,post({title:message.trim().slice(0,80)}));setChat(current);
   setSessions(s=>[...s,{id:current!.id,name:current!.name,created_at:new Date().toISOString(),target_version:version}]);setTotal(n=>n+1);}
  const value=await executionApi<Conversation>(project,`${root}/${current.id}/messages`,post({message:message.trim()}));
  setChat(value);setMessage('');
 }catch(e){setError((e as Error).message);if(chat)void executionApi<Conversation>(project,`${root}/${chat.id}`).then(setChat).catch(()=>{});}finally{setBusy(false);}}
 async function inspect(turn:Turn){if(!chat)return;setInspecting(turn.id);setError('');try{
  const value=await executionApi<Detail>(project,`${root}/${chat.id}/turns/${turn.id}`);setDetails(d=>({...d,[turn.id]:value}));
 }catch(e){setError((e as Error).message);}finally{setInspecting('');}}
 async function more(){setLoading(true);try{const page=await executionApi<{items:Summary[];total:number}>(project,`${root}?offset=${sessions.length}`);setSessions(s=>[...s,...page.items]);setTotal(page.total);}catch(e){setError((e as Error).message);}finally{setLoading(false);}}
 return <section className="space-y-3" aria-label="Agent debug chat">
  <div className="flex flex-wrap gap-2"><Select aria-label="Chat history" disabled={disabled} value={chat?.id??''} onChange={e=>void choose(e.target.value)}>
   <option value="" disabled>New chat</option>{sessions.slice().sort((a,b)=>b.created_at.localeCompare(a.created_at)).map(s=><option key={s.id} value={s.id}>{s.name} · Target v{s.target_version}</option>)}
  </Select><Button variant="outline" disabled={disabled} onClick={()=>{setChat(null);setDetails({});setMessage('');setError('');}}>New chat</Button>
  {sessions.length<total&&<Button variant="outline" disabled={disabled} onClick={()=>void more()}>Load more chats</Button>}</div>
  <ErrorText message={error}/>
  {stale&&<p role="alert" className="text-sm text-amber-700">This chat belongs to Target v{chat!.data.target_version}. Start a new chat for v{version}.</p>}
  <div role="log" aria-label="Conversation" aria-live="polite" className="h-[28rem] space-y-4 overflow-y-auto rounded border bg-muted/20 p-4">
   {!chat?.data.turns.length&&<p className="text-sm text-muted-foreground">Start a conversation. Messages and traces are saved on the server. Each turn receives the previous conversation in a fresh workspace.</p>}
   {chat?.data.turns.map(turn=><article key={turn.id} className="space-y-2">
    <div className="ml-8 rounded-lg bg-primary/10 p-3"><p className="mb-1 text-xs font-medium">You</p><p className="whitespace-pre-wrap break-words text-sm">{turn.message||'Input content omitted by policy'}</p></div>
    <div className="mr-8 rounded-lg border bg-background p-3"><p className="mb-1 text-xs font-medium">Agent · {turn.status}</p>
     <p className="whitespace-pre-wrap break-words text-sm">{turn.status==='running'?(new Date(turn.deadline).getTime()>Date.now()?'Working…':'Request interrupted or timed out. You can send another message.'):turn.error||turn.answer||'Response content omitted by policy'}</p>
     <p className="mt-2 break-all font-mono text-xs text-muted-foreground">Trace {turn.trace_id}</p>
     {turn.status!=='running'&&<Button variant="outline" disabled={!!inspecting} onClick={()=>void inspect(turn)}>{inspecting===turn.id?'Loading trace…':'Inspect trace'}</Button>}
     {details[turn.id]&&<div className="mt-2 space-y-2 text-xs">
      {details[turn.id]?.data.content_omitted&&<p>Trace content omitted by policy.</p>}
      <details><summary className="cursor-pointer">Structured response</summary><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(details[turn.id]?.data.result?.actual_output??null,null,2)}</pre></details>
      <details><summary className="cursor-pointer">Tool calls ({details[turn.id]?.data.result?.tools_called?.length??0})</summary><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(details[turn.id]?.data.result?.tools_called??[],null,2)}</pre></details>
      {details[turn.id]?.data.telemetry?.requests?.map((r,i)=><details key={i}><summary className="cursor-pointer">LLM request {i+1} · HTTP {r.status_code??'error'} · {r.duration_ms} ms</summary><pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(r,null,2)}</pre></details>)}
      <details><summary className="cursor-pointer">Codex events</summary><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(details[turn.id]?.data.telemetry?.events??[],null,2)}</pre></details>
     </div>}
    </div>
   </article>)}
   {busy&&<p role="status" className="text-sm">Agent is working…</p>}<div ref={bottom}/>
  </div>
  <form className="space-y-2" onSubmit={e=>{e.preventDefault();void send();}}>
   <Textarea aria-label="Message" rows={3} maxLength={4000} value={message} disabled={disabled} onChange={e=>setMessage(e.target.value)} placeholder="Message the Agent…" onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send();}}}/>
   <div className="flex items-center justify-between gap-2"><p className="text-xs text-muted-foreground">{ready?'Enter to send · Shift+Enter for a new line':'Start the current Agent version to send messages.'}</p><Button type="submit" disabled={disabled||!ready||stale||!message.trim()}>Send message</Button></div>
  </form>
 </section>;
}
