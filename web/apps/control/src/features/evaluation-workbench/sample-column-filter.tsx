import {useEffect, useState} from 'react';
import {Filter} from 'lucide-react';
import {Popover, PopoverContent, PopoverTrigger} from '@/components/ui/popover';
import {useCurrentProjectId} from '@/hooks/use-project';
import {executionApi} from './remote';
import {Button, ErrorText, Input} from './ui';

type OptionPage = {items:string[]; next_cursor:string|null};

export function SampleColumnFilter({label, column, value, onChange, samplesPath, datasetId, datasetNames}: {
 label:string;
 column:string;
 value:string[];
 onChange(value:string[]):void;
 samplesPath:string;
 datasetId:string;
 datasetNames:Map<string,string>;
}) {
 const project=useCurrentProjectId();
 const [open,setOpen]=useState(false);
 const [draft,setDraft]=useState(value);
 const [search,setSearch]=useState('');
 const [options,setOptions]=useState<OptionPage>({items:[],next_cursor:null});
 const [loading,setLoading]=useState(false);
 const [error,setError]=useState('');
 const text=column==='input'||column==='response';
 const query=new URLSearchParams({column,search});
 if(datasetId!=='ALL')query.set('dataset_id',datasetId);
 const path=samplesPath+'/filter-options?'+query.toString();
 useEffect(()=>{
  if(!open||text)return;
  let active=true;
  const controller=new AbortController();
  setLoading(true);setError('');
  const timer=setTimeout(()=>{
   executionApi<OptionPage>(project,path,{signal:controller.signal}).then(page=>{
    if(active)setOptions(page);
   }).catch(error=>{if(active)setError(error.message);}).finally(()=>{if(active)setLoading(false);});
  },200);
  return ()=>{active=false;clearTimeout(timer);controller.abort();};
 },[open,text,project,path]);
 const optionLabel=(option:string)=>{
  if(column==='dataset_id')return datasetNames.get(option)??option;
  if(column==='guardrail_latency'||column==='duration')return option==='—'?option:option+' ms';
  return option;
 };
 return <Popover open={open} onOpenChange={next=>{
  setOpen(next);
  if(next){setDraft(value);setSearch('');setError('');}
 }}>
  <PopoverTrigger asChild>
   <button type="button" aria-label={label+' filter'} aria-pressed={value.length>0}
    className={'inline-flex items-center gap-1.5 whitespace-nowrap rounded px-1 py-1 hover:bg-muted '+(value.length?'text-primary':'')}>
    {label}<Filter aria-hidden="true" className="size-3"/>
    {value.length>0&&<span className="text-[10px]">{text?'•':value.length}</span>}
   </button>
  </PopoverTrigger>
  <PopoverContent align="start" className="w-72 space-y-2 p-3" aria-label={label+' filter options'}>
   {text
    ? <Input autoFocus aria-label={'Search '+label.toLowerCase()} placeholder="Contains…" value={draft[0]??''}
       onChange={event=>setDraft(event.target.value?[event.target.value]:[])}/>
    : <>
       <Input aria-label={'Search '+label.toLowerCase()+' options'} placeholder="Search values…" value={search} onChange={event=>setSearch(event.target.value)}/>
       <div className="max-h-56 overflow-y-auto">
        {loading?<p role="status" className="py-2 text-xs text-muted-foreground">Loading values…</p>:
         [...new Set([...draft,...options.items])].map(option=><label key={option} className="flex cursor-pointer items-start gap-2 rounded px-1 py-1.5 text-xs hover:bg-muted">
          <input type="checkbox" className="mt-0.5" checked={draft.includes(option)} onChange={event=>setDraft(previous=>
           event.target.checked?[...previous,option]:previous.filter(value=>value!==option))}/>
          <span className="break-all">{optionLabel(option)}</span>
         </label>)}
        {!loading&&!options.items.length&&!draft.length&&!error&&<p className="py-2 text-xs text-muted-foreground">No values found.</p>}
       </div>
       {options.next_cursor&&!loading&&<Button variant="ghost" size="xs" onClick={async()=>{
        setLoading(true);setError('');
        try{
         const page=await executionApi<OptionPage>(project,path+'&after='+encodeURIComponent(options.next_cursor!));
         setOptions(previous=>({items:[...previous.items,...page.items],next_cursor:page.next_cursor}));
        }catch(error){setError((error as Error).message);}finally{setLoading(false);}
       }}>Load more values</Button>}
      </>}
   <ErrorText message={error}/>
   <div className="flex justify-between gap-2 border-t pt-2">
    <Button variant="ghost" size="xs" onClick={()=>{onChange([]);setOpen(false);}}>Clear</Button>
    <Button size="xs" onClick={()=>{onChange(draft);setOpen(false);}}>Apply</Button>
   </div>
  </PopoverContent>
 </Popover>;
}
