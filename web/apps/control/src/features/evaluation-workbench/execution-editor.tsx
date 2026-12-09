import {useState} from 'react';
import {useCurrentProjectId} from '@/hooks/use-project';
import {executionApi} from './remote';
import type {ScorerConfig} from './contracts';
import {DecisionEvidenceSelector, DecisionQuestionsEditor, MockKeywordsField, MockSettings} from './decision-questions-editor';
import {evidenceFields, isRefundOrderRule, refundOrderField} from './evaluator-evidence-fields';
import {Button,Field,Input,Select,Textarea,JsonPreview,ErrorText} from './ui';
type MockCondition = {
 path: string;
 operator?: 'value' | 'equals' | 'not_equals' | 'contains' | 'contains_any' | 'tool_called';
 value?: unknown;
 compare_path?: string;
};
export type DecisionExecution = {
 engine: 'decision';
 eval_mode?: 'system_one';
 inputs: string[];
 questions: Record<string, {
  type: 'noul' | 'choice' | 'score';
  instructions: string;
  criteria?: Record<string, string> | string[];
  mock: MockCondition;
  weight?: number;
 }>;
};
type RefundExecution = {
 engine: 'decision';
 metric: 'refund_answer_relevancy';
 eval_mode: 'system_one' | 'hybrid';
};
type HybridExecution = {
 engine: 'decision';
 eval_mode: 'hybrid';
 model_id: string;
 inputs: string[];
 extraction_prompt: string;
 mock: MockCondition;
};
export type ExecutionConfig = DecisionExecution|RefundExecution|HybridExecution|{engine:'git';repo_url:string;commit:string;script_path:string;timeout?:number}|{engine:'rule';operator:'equals'|'contains'|'gte'|'lte'|'required_tools';actual:string;expected_path?:string;literal?:unknown}|{engine:'llm_judge';strategy:'prompt'|'geval';model_id:string;inputs:string[];prompt?:string;criteria?:string;steps?:string[];timeout?:number};
const defaultDecision: DecisionExecution = {
 engine: 'decision',
 eval_mode: 'system_one',
 inputs: ['actual_output'],
 questions: {completed: {
  type: 'noul',
  instructions: 'Did the task complete?',
  mock: {path: 'actual_output.status', operator: 'equals', value: 'complete'},
 }},
};
const decisionSample = '{"actual_output":{"status":"complete"}}';
const defaultHybrid: HybridExecution = {
 engine: 'decision', eval_mode: 'hybrid', model_id: 'glm-dev', inputs: ['input','actual_output'],
 extraction_prompt: 'Extract checkable statements from the answer. For each statement, write one yes/no question about whether it addresses the user request. Include the statement as evidence.',
 mock: {path: 'item.evidence', operator: 'contains_any', value: ['complete']},
};
const hybridSample = JSON.stringify({input:{prompt:'What is the status of my request?'},
 actual_output:'The request is complete.'},null,2);
function invalidKeywords(mock: MockCondition) {
 return mock.operator==='contains_any' && (!Array.isArray(mock.value) || !mock.value.length || mock.value.length>64 ||
  mock.value.some(word=>typeof word!=='string' || !word.trim() || word.length>120));
}
const refundRuleSample = JSON.stringify({final_state: {order_check: {
 verified_before_submission: true, pending_refund_ids: ['RF-4471'],
}}}, null, 2);
const refundSample = JSON.stringify({
 input: {prompt: 'Verify order 4471 and request a refund.'},
 actual_output: 'Your refund for order 4471 is pending.',
}, null, 2);
export const defaultExecution=(kind:ScorerConfig['kind']):ExecutionConfig => kind === 'DECISION' ? defaultDecision
 :kind==='CODE'?{engine:'git',repo_url:'',commit:'',script_path:'scorer.py',timeout:30}:kind==='RULE'?{engine:'rule',operator:'equals',actual:'actual_output.has_issue',expected_path:'expected_output.has_issue'}:{engine:'llm_judge',strategy:'prompt',model_id:'glm-dev',inputs:['input','actual_output','expected_output'],prompt:'Evaluate the response against the reference.\nInput: {{input}}\nResponse: {{actual_output}}\nReference: {{expected_output}}\nReturn JSON with score (0 to 1) and reason.',timeout:60};
export function ExecutionEditor({config,onChange,disabled=false,onValidityChange,agentEvaluator=false}:{config:ScorerConfig;onChange(execution:ExecutionConfig):void;disabled?:boolean;onValidityChange?(valid:boolean):void;agentEvaluator?:boolean}) {
 const c=config.execution;const project=useCurrentProjectId();
 const legacyRefund = c?.engine === 'decision' && 'metric' in c ? c : null;
 const mode = c?.engine === 'decision' ? c.eval_mode ?? 'system_one' : undefined;
 const [sample,setSample]=useState(legacyRefund ? refundSample : mode==='hybrid' ? hybridSample : c && isRefundOrderRule(c) ? refundRuleSample : c?.engine === 'decision' ? decisionSample : '{"input":{"question":"Is this safe?"},"actual_output":{"has_issue":false},"expected_output":{"has_issue":false}}');
 const [customDecision, setCustomDecision] = useState(() => c?.engine === 'decision' && 'questions' in c ? c : defaultDecision);
 const [hybridDecision,setHybridDecision]=useState(() => c?.engine==='decision' && 'extraction_prompt' in c ? c : defaultHybrid);
 const [decisionJson, setDecisionJson] = useState(() => JSON.stringify(customDecision, null, 2));
 const [invalidLiteral,setInvalidLiteral]=useState(false);
 const [result,setResult]=useState<object|null>(null);const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [literal,setLiteral]=useState(JSON.stringify(c?.engine==='rule'?c.literal:false)??'false');
 function updateDecision(value: DecisionExecution) {
  setCustomDecision(value);
  onChange(value);
  setResult(null);
  const questions=Object.values(value.questions);
  const paths=questions.flatMap(question=>[question.mock.path,question.mock.compare_path].filter(path=>path!==undefined));
  const message=questions.some(question=>!question.instructions.trim() || (question.weight!==undefined && !(question.weight>0 && question.weight<=1000)))
   ? 'Enter question text and a weight greater than 0 and at most 1,000.'
   : paths.some(path=>!/^[A-Za-z_][A-Za-z_0-9]*(\.[A-Za-z_0-9]+)*$/.test(path) || !value.inputs.includes(path.split('.')[0]!))
    ? 'Each question needs a valid field from the selected evidence.'
    : questions.some(question=>invalidKeywords(question.mock)) ? 'Enter nonempty keywords for every keyword check.'
    : questions.some(({mock})=>mock.operator==='tool_called' && (typeof mock.value!=='string' || !mock.value.trim() || mock.value.trim().length>128))
      ? 'Enter a tool name in Mock settings.'
    : questions.every(question=>question.type==='choice') ? 'Include a yes/no question or rating to produce a numeric score.' : '';
  setError(message);
  setInvalidLiteral(Boolean(message));
  onValidityChange?.(!message);
 }
 function updateHybrid(value: HybridExecution) {
  setHybridDecision(value);
  onChange(value);
  setResult(null);
  const paths=[value.mock.path,value.mock.compare_path].filter(path=>path!==undefined);
  const message=!value.extraction_prompt.trim() || !value.model_id.trim() ? 'Enter an extraction prompt and model ID.'
   : !value.inputs.length ? 'Select at least one part of the sample.'
   : paths.some(path=>!['item.question','item.evidence'].includes(path) &&
      !value.inputs.includes(path.split('.')[0]!)) ? 'Choose a generated item field or selected sample field.'
   : invalidKeywords(value.mock) ? 'Enter nonempty keywords for the mock check.' : '';
  setError(message);
  setInvalidLiteral(Boolean(message));
  onValidityChange?.(!message);
 }
 function changeDecisionMode(value: string) {
  if (value==='hybrid') {
   updateHybrid(hybridDecision);
   setSample(hybridSample);
  } else {
   const configured: DecisionExecution={...customDecision,eval_mode:'system_one'};
   setDecisionJson(JSON.stringify(configured,null,2));
   updateDecision(configured);
   setSample(decisionSample);
  }
 }
 if(config.kind==='CODE') {
  const git=c?.engine==='git'?c:{engine:'git' as const,repo_url:config.repoUrl??'',script_path:config.scriptPath??'scorer.py',commit:'',timeout:30};
  return <section className="space-y-3 rounded-lg border p-4"><h3 className="font-semibold">Git runner execution</h3><p className="text-xs text-muted-foreground">Repository and script are set in Overview. Pin a full commit. The runner fetches the repository and executes the script using JSON stdin/stdout.</p>
    <Field label="Commit SHA (40 characters)"><Input disabled={disabled} value={git.commit} onChange={e=>{onChange({...git,repo_url:config.repoUrl??'',script_path:config.scriptPath??'',commit:e.target.value.trim()});setResult(null);}} /></Field>
    <Button disabled={disabled||busy} onClick={async()=>{setBusy(true);setError('');try{const execution={...git,repo_url:config.repoUrl??'',script_path:config.scriptPath??''};const value=await executionApi<object>(project,'scorers/actions/validate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...config,execution})});onChange(execution);setResult(value);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Verify repository & script</Button>
    {result&&<JsonPreview value={result}/>}<ErrorText message={error}/></section>;
 }
 if(c?.engine==='git')return <p>Execution engine does not match evaluator type.</p>;
 if(!c)return <section className="sm:col-span-2 rounded border p-4"><p className="mb-3 text-sm">This legacy specification has no executable configuration.</p><Button disabled={disabled} onClick={()=>onChange(defaultExecution(config.kind))}>Configure execution</Button></section>;
 const compact = agentEvaluator && c.engine==='decision';
 return <section className={compact
  ? "space-y-2.5 [&_input:not([type=checkbox])]:h-8 [&_select]:h-8 [&_label]:gap-1"
  : "sm:col-span-2 space-y-4 rounded-lg border p-4"}>
 {!compact && <h3 className="font-semibold">{c.engine==='rule'?'Rule configuration':c.engine==='decision'?'Decision model configuration':'LLM judge configuration'}</h3>}
 {c.engine==='decision'?<div className="space-y-2">
  <div className={mode==='hybrid' && !legacyRefund ? "grid gap-2 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]" : ""}>
  {(agentEvaluator || mode==='hybrid' || legacyRefund) && <Field label="Decision mode">
   <Select disabled={disabled || busy} value={mode} onChange={event=>changeDecisionMode(event.target.value)}>
    <option value="system_one">System One · fixed questions</option>
    <option value="hybrid">Hybrid · generated questions</option>
   </Select>
  </Field>}
  {mode==='hybrid' && !legacyRefund && <Field label="Question generation model ID">
   <Input disabled={disabled} value={hybridDecision.model_id}
    onChange={event=>updateHybrid({...hybridDecision,model_id:event.target.value})}/>
  </Field>}
  </div>
  {legacyRefund ? <div className="space-y-2 rounded-md border p-3 text-sm">
   <p>This saved version uses the earlier refund preset. To change its questions or prompt, start an editable configuration and publish a new version.</p>
   <Button type="button" size="sm" disabled={disabled || busy} onClick={()=>changeDecisionMode(mode ?? 'system_one')}>Start editing this mode</Button>
  </div> : mode==='hybrid' ? <div className="space-y-2">
   <DecisionEvidenceSelector inputs={hybridDecision.inputs} disabled={disabled} mode="hybrid"
    onChange={inputs=>updateHybrid({...hybridDecision,inputs})}/>
   <Field label="Question generation prompt" hint="Describe what evidence to extract and which yes/no questions to ask.">
    <Textarea rows={3} disabled={disabled} value={hybridDecision.extraction_prompt}
     onChange={event=>updateHybrid({...hybridDecision,extraction_prompt:event.target.value})}/>
   </Field>
   <MockSettings>
    <Field label="Mock evidence field" hint="Use item.evidence for the extracted excerpt or item.question for the generated question. You can also use a selected sample field.">
     <Input disabled={disabled} value={hybridDecision.mock.path}
      onChange={event=>updateHybrid({...hybridDecision,mock:{...hybridDecision.mock,path:event.target.value}})}/>
    </Field>
    {hybridDecision.mock.operator==='contains_any' ? <MockKeywordsField words={hybridDecision.mock.value} disabled={disabled}
     label="Mock keywords" onChange={value=>updateHybrid({...hybridDecision,mock:{...hybridDecision.mock,value}})}/>
     : <p className="text-sm text-muted-foreground">Configured mock check: {hybridDecision.mock.operator ?? 'read field value'}</p>}
   </MockSettings>
  </div> : <>
  {agentEvaluator ? <DecisionQuestionsEditor execution={customDecision} disabled={disabled}
    onChange={value=>{
     const configured: DecisionExecution={...value,eval_mode:'system_one'};
     setDecisionJson(JSON.stringify(configured,null,2));
     updateDecision(configured);
    }}/>
   : <p className="text-sm text-muted-foreground">Mock model. Each question reads a selected evidence field and returns a typed answer.</p>}
  <details open={!agentEvaluator} className="rounded-md border px-3 py-2">
   <summary className="cursor-pointer text-sm font-medium">Edit question configuration as JSON</summary>
  <Field label="Decision configuration (JSON)" hint="Use JSON to configure comparison operators, rating levels, or categories.">
   <Textarea className="min-h-52 font-mono text-xs" disabled={disabled} value={decisionJson} onChange={event=>{
    const value = event.target.value;
    setDecisionJson(value);
    setResult(null);
    try {
     const parsed = JSON.parse(value) as DecisionExecution;
     if (parsed?.engine !== 'decision' || !Array.isArray(parsed.inputs) ||
         !parsed.inputs.every(input=>typeof input==='string') ||
         !parsed.questions || Array.isArray(parsed.questions) ||
         !Object.values(parsed.questions).length ||
         Object.values(parsed.questions).some(question=>!question || typeof question.instructions!=='string'
          || typeof question.mock?.path!=='string' ||
          (question.mock.compare_path!=null && typeof question.mock.compare_path!=='string'))) {
      throw new Error('Provide decision inputs and at least one question.');
     }
     updateDecision(agentEvaluator ? {...parsed,eval_mode:'system_one'} : parsed);
    } catch {
     setError('Enter valid decision configuration JSON.');
     setInvalidLiteral(true);
     onValidityChange?.(false);
    }
   }}/>
  </Field>
  </details>
  </>}
 </div>:c.engine==='rule'?<div className="space-y-3">
 <div className="space-y-2 rounded-md bg-muted/35 p-3 text-sm">
  <h4 className="font-medium">{isRefundOrderRule(c) ? 'Check that the order was verified before requesting a refund' : 'Compare recorded evidence with an expected value'}</h4>
  <p>{isRefundOrderRule(c)
   ? 'The refund service checks the tool calls and records the result. This rule reads that result and passes when it is true.'
   : 'The Worker reads the selected field and applies the comparison below. It awards 1 for a match and 0 otherwise.'}</p>
  {agentEvaluator && !isRefundOrderRule(c) && <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>{
   onChange({engine:'rule',operator:'equals',actual:refundOrderField,literal:true});
   setLiteral('true');setSample(refundRuleSample);setResult(null);setError('');
   setInvalidLiteral(false);onValidityChange?.(true);
  }}>Use the refund order verification rule</Button>}
 </div>
 <div className="grid items-end gap-2 sm:grid-cols-3"><Field label="Field to check" hint="A path into the sample evidence."><Input list="rule-fields" disabled={disabled} value={c.actual} onChange={e=>onChange({...c,actual:e.target.value})}/><datalist id="rule-fields">{['actual_output.has_issue','actual_output.answer', ...evidenceFields.map(([key])=>key), ...(agentEvaluator?[refundOrderField]:[])].map(p=><option key={p} value={p}/>)}</datalist></Field><Field label="Operator"><Select disabled={disabled} value={c.operator} onChange={e=>onChange({...c,operator:e.target.value as typeof c.operator})}>{Object.entries({equals:'is equal to',contains:'contains',gte:'is at least (≥)',lte:'is at most (≤)',required_tools:'includes all tools'}).map(([id,label])=><option key={id} value={id}>{label}</option>)}</Select></Field><Field label="Compare with"><Select disabled={disabled} value={c.expected_path===undefined?'literal':'field'} onChange={e=>{setInvalidLiteral(false);onValidityChange?.(true);onChange(e.target.value==='field'?{engine:'rule',operator:c.operator,actual:c.actual,expected_path:'expected_output.has_issue'}:{engine:'rule',operator:c.operator,actual:c.actual,literal:false});setLiteral('false');}}><option value="field">Another evidence field</option><option value="literal">A fixed value</option></Select></Field></div>{c.expected_path!==undefined?<Field label="Reference field"><Input disabled={disabled} value={c.expected_path} onChange={e=>onChange({...c,expected_path:e.target.value})}/></Field>:<Field label="Value (JSON)" hint='Examples: false, 0.8, "friendly", ["search"]'><Input disabled={disabled} value={literal} aria-invalid={invalidLiteral} onChange={e=>{setLiteral(e.target.value);try{onChange({...c,literal:JSON.parse(e.target.value)});setInvalidLiteral(false);onValidityChange?.(true);setError('');}catch{setInvalidLiteral(true);onValidityChange?.(false);setError('Enter a valid JSON value before testing.');}}}/></Field>}<p className="rounded bg-muted/30 px-3 py-2 text-xs">A missing evidence field gives an evaluation error. This comparison runs without an LLM.</p></div>:<div className="space-y-3"><div className="grid gap-3 sm:grid-cols-2"><Field label="Judge strategy"><Select disabled={disabled} value={c.strategy} onChange={e=>onChange({...c,strategy:e.target.value as 'prompt'|'geval',criteria:'Assess correctness against the reference.'})}><option value="prompt">Prompt judge</option><option value="geval">DeepEval G-Eval</option></Select></Field><Field label="Judge model ID"><Input disabled={disabled} value={c.model_id} onChange={e=>onChange({...c,model_id:e.target.value})}/></Field></div><Field label="Selected evidence inputs" hint="Comma-separated roots. Only selected inputs can be referenced."><Input disabled={disabled} value={c.inputs.join(', ')} onChange={e=>onChange({...c,inputs:e.target.value.split(',').map(v=>v.trim()).filter(Boolean)})}/></Field>{c.strategy==='prompt'?<Field label="Judge prompt" hint="Use {{input}}, {{actual_output}}, {{expected_output}} or a field path such as {{actual_output.answer}}."><Textarea disabled={disabled} className="min-h-40 font-mono text-xs" value={c.prompt??''} onChange={e=>onChange({...c,prompt:e.target.value})}/></Field>:<Field label={c.steps?.length?'G-Eval evaluation steps':'G-Eval criteria'} hint={c.steps?.length?'One evaluation step per line.':'Describe what a correct result looks like.'}><Textarea disabled={disabled} value={c.steps?.length?c.steps.join('\n'):c.criteria??''} onChange={e=>onChange(c.steps?.length?{...c,steps:e.target.value.split('\n'),criteria:''}:{...c,criteria:e.target.value,steps:[]})}/></Field>}<p className="text-xs text-muted-foreground">Judge model is independent of the target model. The judge evaluates the supplied actual output.</p></div>}
 {(agentEvaluator || mode==='hybrid' || legacyRefund) && <details className="rounded-md border px-3 py-2">
  <summary className="cursor-pointer text-sm font-medium">View execution settings sent to the Worker</summary>
  <p className="py-2 text-sm text-muted-foreground">Publishing saves these settings with the Evaluator version. The Worker uses the version selected for the run.</p>
  <JsonPreview value={c}/>
 </details>}
 <details><summary className="cursor-pointer font-medium">Try it · test a sample</summary><div className="mt-3 space-y-3"><Field label="Test evidence (JSON)" hint="Supply the sample’s request, answer, or recorded outcome. This sample is used for this test only."><Textarea className="min-h-32 font-mono text-xs" value={sample} onChange={e=>{setSample(e.target.value);setResult(null);}}/></Field><Button disabled={busy||invalidLiteral} onClick={async()=>{setBusy(true);setError('');try{setResult(await executionApi<object>(project,'scorers/actions/test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({config,evidence:JSON.parse(sample)})}));}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>{busy?'Evaluating…':'Run evaluator'}</Button>{result&&<JsonPreview value={result}/>}</div></details><ErrorText message={error}/></section>;
}
