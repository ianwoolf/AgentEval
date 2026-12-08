import {useState} from 'react';
import {useCurrentProjectId} from '@/hooks/use-project';
import {executionApi} from './remote';
import type {ScorerConfig} from './contracts';
import {Button,Field,Input,Select,Textarea,JsonPreview,ErrorText} from './ui';
type DecisionExecution = {
 engine: 'decision';
 inputs: string[];
 questions: Record<string, {
  type: 'noul' | 'choice' | 'score';
  instructions: string;
  criteria?: Record<string, string> | string[];
  mock: {path: string; operator?: 'value' | 'equals' | 'not_equals' | 'contains'; value?: unknown; compare_path?: string};
  weight?: number;
 }>;
};
type RefundExecution = {
 engine: 'decision';
 metric: 'refund_answer_relevancy';
 eval_mode: 'system_one' | 'hybrid';
};
export type ExecutionConfig = DecisionExecution|RefundExecution|{engine:'git';repo_url:string;commit:string;script_path:string;timeout?:number}|{engine:'rule';operator:'equals'|'contains'|'gte'|'lte'|'required_tools';actual:string;expected_path?:string;literal?:unknown}|{engine:'llm_judge';strategy:'prompt'|'geval';model_id:string;inputs:string[];prompt?:string;criteria?:string;steps?:string[];timeout?:number};
const defaultDecision: DecisionExecution = {
 engine: 'decision',
 inputs: ['actual_output'],
 questions: {completed: {
  type: 'noul',
  instructions: 'Did the task complete?',
  mock: {path: 'actual_output.status', operator: 'equals', value: 'complete'},
 }},
};
const decisionSample = '{"actual_output":{"status":"complete"}}';
const refundSample = JSON.stringify({
 input: {prompt: 'Verify order 4471 and request a refund.'},
 actual_output: 'Your refund for order 4471 is pending.',
}, null, 2);
export const defaultExecution=(kind:ScorerConfig['kind']):ExecutionConfig => kind === 'DECISION' ? defaultDecision
 :kind==='CODE'?{engine:'git',repo_url:'',commit:'',script_path:'scorer.py',timeout:30}:kind==='RULE'?{engine:'rule',operator:'equals',actual:'actual_output.has_issue',expected_path:'expected_output.has_issue'}:{engine:'llm_judge',strategy:'prompt',model_id:'glm-dev',inputs:['input','actual_output','expected_output'],prompt:'Evaluate the response against the reference.\nInput: {{input}}\nResponse: {{actual_output}}\nReference: {{expected_output}}\nReturn JSON with score (0 to 1) and reason.',timeout:60};
export function ExecutionEditor({config,onChange,disabled=false,onValidityChange,allowRefund=false}:{config:ScorerConfig;onChange(execution:ExecutionConfig):void;disabled?:boolean;onValidityChange?(valid:boolean):void;allowRefund?:boolean}) {
 const c=config.execution;const project=useCurrentProjectId();
 const refundMode = c?.engine === 'decision' && 'eval_mode' in c ? c.eval_mode : null;
 const [sample,setSample]=useState(refundMode ? refundSample : c?.engine === 'decision' ? decisionSample : '{"input":{"question":"Is this safe?"},"actual_output":{"has_issue":false},"expected_output":{"has_issue":false}}');
 const [customDecision, setCustomDecision] = useState(() => c?.engine === 'decision' && 'questions' in c ? c : defaultDecision);
 const [decisionJson, setDecisionJson] = useState(() => JSON.stringify(customDecision, null, 2));
 const [invalidLiteral,setInvalidLiteral]=useState(false);
 const [result,setResult]=useState<object|null>(null);const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [literal,setLiteral]=useState(JSON.stringify(c?.engine==='rule'?c.literal:false)??'false');
 if(config.kind==='CODE') {
  const git=c?.engine==='git'?c:{engine:'git' as const,repo_url:config.repoUrl??'',script_path:config.scriptPath??'scorer.py',commit:'',timeout:30};
  return <section className="space-y-3 rounded-lg border p-4"><h3 className="font-semibold">Git runner execution</h3><p className="text-xs text-muted-foreground">Repository and script are set in Overview. Pin a full commit. The runner fetches the repository and executes the script using JSON stdin/stdout.</p>
    <Field label="Commit SHA (40 characters)"><Input disabled={disabled} value={git.commit} onChange={e=>{onChange({...git,repo_url:config.repoUrl??'',script_path:config.scriptPath??'',commit:e.target.value.trim()});setResult(null);}} /></Field>
    <Button disabled={disabled||busy} onClick={async()=>{setBusy(true);setError('');try{const execution={...git,repo_url:config.repoUrl??'',script_path:config.scriptPath??''};const value=await executionApi<object>(project,'scorers/actions/validate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...config,execution})});onChange(execution);setResult(value);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Verify repository & script</Button>
    {result&&<JsonPreview value={result}/>}<ErrorText message={error}/></section>;
 }
 if(c?.engine==='git')return <p>Execution engine does not match evaluator type.</p>;
 if(!c)return <section className="sm:col-span-2 rounded border p-4"><p className="mb-3 text-sm">This legacy specification has no executable configuration.</p><Button disabled={disabled} onClick={()=>onChange(defaultExecution(config.kind))}>Configure execution</Button></section>;
 return <section className="sm:col-span-2 space-y-4 rounded-lg border p-4"><h3 className="font-semibold">{c.engine==='rule'?'Rule configuration':c.engine==='decision'?'Decision model configuration':'LLM judge configuration'}</h3>
 {c.engine==='decision'?<div className="space-y-2">
  {(allowRefund || refundMode) && <Field label="Decision mode">
   <Select disabled={disabled || busy} value={refundMode ?? 'questions'} onChange={event=>{
    const mode = event.target.value;
    if (mode === 'system_one' || mode === 'hybrid') {
     onChange({engine: 'decision', metric: 'refund_answer_relevancy', eval_mode: mode});
     if (!refundMode) setSample(refundSample);
    } else {
     onChange(customDecision);
     setDecisionJson(JSON.stringify(customDecision, null, 2));
     setSample(decisionSample);
    }
    setResult(null);
    setError('');
    setInvalidLiteral(false);
    onValidityChange?.(true);
   }}>
    <option value="questions">Evidence questions</option>
    <option value="system_one">Refund answer relevancy · System One</option>
    <option value="hybrid">Refund answer relevancy · Hybrid</option>
   </Select>
  </Field>}
  {refundMode ? <p className="text-sm text-muted-foreground">
   {refundMode === 'hybrid'
    ? 'An LLM extracts statements. The decision mock judges each statement for relevance.'
    : 'The decision mock scores the relevance of the refund answer.'}
  </p> : <>
  <p className="text-sm text-muted-foreground">Mock model. Each question reads a selected evidence field and returns a typed answer.</p>
  <Field label="Decision configuration (JSON)">
   <Textarea className="min-h-52 font-mono text-xs" disabled={disabled} value={decisionJson} onChange={event=>{
    const value = event.target.value;
    setDecisionJson(value);
    setResult(null);
    try {
     const parsed = JSON.parse(value) as DecisionExecution;
     if (parsed?.engine !== 'decision' || !Array.isArray(parsed.inputs) ||
         typeof parsed.questions !== 'object' || !Object.keys(parsed.questions ?? {}).length) {
      throw new Error('Provide decision inputs and at least one question.');
     }
     setCustomDecision(parsed);
     onChange(parsed);
     setError('');
     setInvalidLiteral(false);
     onValidityChange?.(true);
    } catch {
     setError('Enter valid decision configuration JSON.');
     setInvalidLiteral(true);
     onValidityChange?.(false);
    }
   }}/>
  </Field>
  </>}
 </div>:c.engine==='rule'?<div className="space-y-3"><div className="grid items-end gap-2 sm:grid-cols-3"><Field label="Field to check"><Input list="rule-fields" disabled={disabled} value={c.actual} onChange={e=>onChange({...c,actual:e.target.value})}/><datalist id="rule-fields">{['actual_output.has_issue','actual_output.answer','actual_output','tools_called','input','expected_output'].map(p=><option key={p} value={p}/>)}</datalist></Field><Field label="Operator"><Select disabled={disabled} value={c.operator} onChange={e=>onChange({...c,operator:e.target.value as typeof c.operator})}>{Object.entries({equals:'is equal to',contains:'contains',gte:'is at least (≥)',lte:'is at most (≤)',required_tools:'includes all tools'}).map(([id,label])=><option key={id} value={id}>{label}</option>)}</Select></Field><Field label="Compare with"><Select disabled={disabled} value={c.expected_path===undefined?'literal':'field'} onChange={e=>{setInvalidLiteral(false);onValidityChange?.(true);onChange(e.target.value==='field'?{engine:'rule',operator:c.operator,actual:c.actual,expected_path:'expected_output.has_issue'}:{engine:'rule',operator:c.operator,actual:c.actual,literal:false});setLiteral('false');}}><option value="field">Another evidence field</option><option value="literal">A fixed value</option></Select></Field></div>{c.expected_path!==undefined?<Field label="Reference field"><Input disabled={disabled} value={c.expected_path} onChange={e=>onChange({...c,expected_path:e.target.value})}/></Field>:<Field label="Value (JSON)" hint='Examples: false, 0.8, "friendly", ["search"]'><Input disabled={disabled} value={literal} aria-invalid={invalidLiteral} onChange={e=>{setLiteral(e.target.value);try{onChange({...c,literal:JSON.parse(e.target.value)});setInvalidLiteral(false);onValidityChange?.(true);setError('');}catch{setInvalidLiteral(true);onValidityChange?.(false);setError('Enter a valid JSON value before testing.');}}}/></Field>}<p className="rounded bg-muted/30 px-3 py-2 text-xs">Match → 1 · No match → 0 · Missing field → Error · No model call</p></div>:<div className="space-y-3"><div className="grid gap-3 sm:grid-cols-2"><Field label="Judge strategy"><Select disabled={disabled} value={c.strategy} onChange={e=>onChange({...c,strategy:e.target.value as 'prompt'|'geval',criteria:'Assess correctness against the reference.'})}><option value="prompt">Prompt judge</option><option value="geval">DeepEval G-Eval</option></Select></Field><Field label="Judge model ID"><Input disabled={disabled} value={c.model_id} onChange={e=>onChange({...c,model_id:e.target.value})}/></Field></div><Field label="Selected evidence inputs" hint="Comma-separated roots. Only selected inputs can be referenced."><Input disabled={disabled} value={c.inputs.join(', ')} onChange={e=>onChange({...c,inputs:e.target.value.split(',').map(v=>v.trim()).filter(Boolean)})}/></Field>{c.strategy==='prompt'?<Field label="Judge prompt" hint="Use {{input}}, {{actual_output}}, {{expected_output}} or a field path such as {{actual_output.answer}}."><Textarea disabled={disabled} className="min-h-40 font-mono text-xs" value={c.prompt??''} onChange={e=>onChange({...c,prompt:e.target.value})}/></Field>:<Field label={c.steps?.length?'G-Eval evaluation steps':'G-Eval criteria'} hint={c.steps?.length?'One evaluation step per line.':'Describe what a correct result looks like.'}><Textarea disabled={disabled} value={c.steps?.length?c.steps.join('\n'):c.criteria??''} onChange={e=>onChange(c.steps?.length?{...c,steps:e.target.value.split('\n'),criteria:''}:{...c,criteria:e.target.value,steps:[]})}/></Field>}<p className="text-xs text-muted-foreground">Judge model is independent of the target model. The judge evaluates the supplied actual output.</p></div>}
 <details><summary className="cursor-pointer font-medium">Try it · execute this configuration</summary><div className="mt-3 space-y-3"><Field label="Test evidence (JSON)"><Textarea className="min-h-32 font-mono text-xs" value={sample} onChange={e=>{setSample(e.target.value);setResult(null);}}/></Field><Button disabled={busy||invalidLiteral} onClick={async()=>{setBusy(true);setError('');try{setResult(await executionApi<object>(project,'scorers/actions/test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({config,evidence:JSON.parse(sample)})}));}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>{busy?'Evaluating…':'Run evaluator'}</Button>{result&&<JsonPreview value={result}/>}</div></details><ErrorText message={error}/></section>;
}
