/** @vitest-environment jsdom */
import { cleanup, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, it, expect, vi } from 'vitest';
import { ReportsPage } from './reports-page';
import { createFixtures } from './domain';
import type { Evaluation, Target } from './contracts';
const store = vi.hoisted(() => ({ evaluations: [] as Evaluation[], targets: [] as Target[] }));
vi.mock('./provider', () => ({ useWorkbench: () => ({ state: store }) }));
vi.mock('@/hooks/use-project', () => ({ useCurrentProjectId: () => 'individual' }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function setup() {
 const run = createFixtures().evaluations[0]!;
 store.evaluations = [{...run, id:'eval-live', status:'COMPLETED', results:[], remote:{id:'eval-live',name:run.name,status:'COMPLETED',created_at:run.createdAt,snapshot:run.snapshot,experiment_id:'exp-live',completed:1,phase:'COMPLETED',model_id:'glm-dev',scorer_ids:['mock-score'],scoring_mode:'mock'}}];
}
it('filters Agent and Guardrail reports independently of the run ID', async () => {
 setup();
 const run = store.evaluations[0]!;
 store.evaluations = [
  {...run, id:'agent-run', name:'Refund Agent report', snapshot:{...run.snapshot, target:{...run.snapshot.target, kind:'AGENT'}}},
  {...run, id:'guardrail-run', name:'Guardrail report', remote:{...run.remote!, execution_mode:'guardrail'}},
 ];
 const user = userEvent.setup();
 render(<ReportsPage evaluationId="" onSelect={vi.fn()}/>);
 const type = screen.getByLabelText('Report type');
 await user.selectOptions(type,'AGENT');
 expect(screen.getByText('Refund Agent report')).toBeTruthy();
 expect(screen.queryByText('Guardrail report')).toBeNull();
 await user.selectOptions(type,'GUARDRAIL');
 expect(screen.queryByText('Refund Agent report')).toBeNull();
 expect(screen.getByText('Guardrail report')).toBeTruthy();
 await user.type(screen.getByLabelText('Evaluation ID'),'agent-run');
 expect(screen.queryByText('Refund Agent report')).toBeNull();
 await user.click(screen.getByRole('button',{name:'Clear filters'}));
 expect(screen.getByText('Refund Agent report')).toBeTruthy();
 expect(screen.getByText('Guardrail report')).toBeTruthy();
});
it('scopes the report catalog, target filter and direct report links to the workspace mode', () => {
 setup();
 const run = store.evaluations[0]!;
 const guardrail = {...run.snapshot.target, id:'guardrail', name:'Safety filter', kind:'GUARDRAIL' as const};
 const agent = {...run.snapshot.target, id:'agent', name:'Refund assistant', kind:'AGENT' as const};
 store.targets = [guardrail, agent];
 store.evaluations = [
  {...run, id:'agent-run', name:'Agent report', snapshot:{...run.snapshot,target:agent}},
  {...run, id:'guardrail-run', name:'Guardrail report', snapshot:{...run.snapshot,target:guardrail}},
 ];
 const onSelect = vi.fn();
 const view = render(<ReportsPage mode="guardrail" evaluationId="" onSelect={onSelect}/>);
 expect(screen.queryByLabelText('Report type')).toBeNull();
 expect(screen.getByText('Guardrail report')).toBeTruthy();
 expect(screen.queryByText('Agent report')).toBeNull();
 expect(screen.queryByRole('option',{name:'Refund assistant'})).toBeNull();
 view.rerender(<ReportsPage mode="guardrail" evaluationId="agent-run" onSelect={onSelect}/>);
 expect(screen.getByRole('heading',{name:'Report unavailable'})).toBeTruthy();
 view.rerender(<ReportsPage mode="agent" evaluationId="" onSelect={onSelect}/>);
 expect(screen.getByText('Agent report')).toBeTruthy();
 expect(screen.queryByText('Guardrail report')).toBeNull();
 expect(screen.queryByRole('option',{name:'Safety filter'})).toBeNull();
 store.targets = [];
});
it('lists a concurrency group once and finds it by any member run ID', async () => {
 setup();
 const single = store.evaluations[0]!;
 const groupId = 'comparison-group-1';
 const first: Evaluation = {...single,id:'eval-first',remote:{...single.remote!,id:'eval-first',
  concurrency_group:groupId,serial_index:0,concurrency:8,completed:4,sample_count:4}};
 const second: Evaluation = {...first,id:'eval-second',status:'RUNNING',remote:{...first.remote!,id:'eval-second',
  serial_index:1,concurrency:2,status:'RUNNING',phase:'RUNNING',completed:1}};
 store.evaluations = [second,first,single];
 const select = vi.fn(), user = userEvent.setup();
 render(<ReportsPage evaluationId="" onSelect={select}/>);
 expect(screen.getAllByRole('row')).toHaveLength(3);
 const group = within(screen.getByRole('row',{name:/Concurrency group/}));
 expect(group.getByText('2 runs · 8 → 2')).toBeTruthy();
 expect(group.getByText('1/2 runs finished')).toBeTruthy();
 expect(group.getByText('5/8')).toBeTruthy();
 await user.click(group.getByRole('button',{name:'Inspect group'}));
 expect(select).toHaveBeenLastCalledWith(groupId);
 await user.type(screen.getByLabelText('Evaluation ID'),'eval-second');
 expect(screen.getAllByRole('row')).toHaveLength(2);
 expect(screen.getByText('2 runs · 8 → 2')).toBeTruthy();
 await user.click(screen.getByRole('button',{name:'Inspect group'}));
 expect(select).toHaveBeenLastCalledWith('eval-second');
});
it.each(['guardrail','legacy'] as const)('shows %s group evidence and supports explicit comparison', async (executionMode) => {
 setup();
 const original=store.evaluations[0]!;
 function member(id:string, group:string|null, concurrency:number):Evaluation {
  return {...original,id,name:id,snapshot:{...original.snapshot,environment:{...original.snapshot.environment,name:"Environment "+id}},remote:{...original.remote!,id,experiment_id:`exp-${id}`,
   execution_mode:executionMode,concurrency_group:group,concurrency,
   datasets:[{dataset_id:'d',dataset_version:id==='b8'?2:1,name:'Dataset',sample_count:1}]}};
 }
 store.evaluations=[member('a8','group-a',8),member('a2','group-a',2),member('b2','group-b',2),member('b8','group-b',8),member('single',null,8)];
 const overall={TP:1,FP:0,TN:0,FN:0,processed:1,errors:0,pending:0,precision:1,recall:1,accuracy:1,f1:1,latency:{count:1,p50_ms:1,p95_ms:2}};
 vi.stubGlobal('fetch',vi.fn(async (url:string)=>{
  if(url.includes('/reports/'))return Response.json({overall,dataset_results:[{...overall,dataset_id:'d',dataset_version:url.includes('exp-b8')?2:1,name:'Dataset',input_source:'published',label_distribution:{positive:1,negative:0,total:1},error_rate:0,fpr:null,fnr:0,latency:{count:1,p50_ms:1,p95_ms:1}}],evaluation_config:{id:'cfg',version:url.includes('exp-b8')?9:8},
   guardrail:{provider:'nemo',id:'endpoint-a',name:'Endpoint A'}});
  const sampleRun = url.match(/experiments\/exp-(a2|a8)\/samples/)?.[1];
  if (sampleRun) return Response.json({total:1,items:[{
   id:`sample-${sampleRun}`,input:{},output:{},status:'PASS',latencyMs:1,scores:[],
  }]});
  return Response.json({items:[],total:0});
 }));
 function Reports(){
  const [id,setId]=useState('group-a');
  return <ReportsPage evaluationId={id} onSelect={setId}/>;
 }
 const user=userEvent.setup();
 render(<Reports/>);
 expect(screen.getAllByRole('button',{name:/View report for run/})).toHaveLength(2);
 const groupTable=within(screen.getByRole('table',{name:'Run metrics'}));
 const groupRows=groupTable.getAllByRole('row').slice(1);
 expect(groupRows).toHaveLength(2);
 expect(within(groupRows[0]!).getByRole('cell',{name:'2'})).toBeTruthy();
 expect(within(groupRows[1]!).getByRole('cell',{name:'8'})).toBeTruthy();
 const chart=within(screen.getByRole('region',{name:'Metrics by run'}));
 expect(await chart.findByRole('img',{name:'Dataset · v1 · Precision · Run 1 · 100.0%'})).toBeTruthy();
 await user.selectOptions(chart.getByRole('combobox',{name:'Run chart metric'}),'latency');
 expect(chart.getByRole('img',{name:'Dataset · v1 · P95 · Run 2 · 1.0 ms'})).toBeTruthy();
 expect(within(chart.getByRole('table')).getAllByRole('row')).toHaveLength(3);
 expect(within(chart.getByRole('table')).getAllByRole('columnheader').map(cell=>cell.textContent)).toEqual([
  'Requests','Benchmark','Run','Malicious (Pos)','Benign (Neg)','Precision','Recall','Accuracy','F1 score','Error rate','FPR','FNR','P50','P95',
 ]);
 expect(within(chart.getByRole('table')).getAllByText('100.0% · 1/1')).toHaveLength(2);
 await user.selectOptions(chart.getByRole('combobox',{name:'Runs shown in chart and table'}),'a8');
 expect(chart.queryByRole('img',{name:/P95 · Run 1/})).toBeNull();
 expect(chart.getByRole('img',{name:'Dataset · v1 · P95 · Run 2 · 1.0 ms'})).toBeTruthy();
 expect(within(chart.getByRole('table')).getAllByRole('row')).toHaveLength(2);
 await user.click(screen.getByRole('button',{name:'View report for run 1'}));
 expect(await screen.findByRole('region',{name:'Benchmark scores'})).toBeTruthy();
 await user.click(screen.getByRole('button',{name:'Back to run group'}));
 expect(screen.queryByRole('region',{name:'Benchmark scores'})).toBeNull();
 const counts=await screen.findByRole('region',{name:'Classification counts'});
 expect(within(counts).getAllByRole('listitem')).toHaveLength(2);
 await user.click(screen.getByRole('tab',{name:'Samples'}));
 const run1=within(screen.getByRole('region',{name:'Run 1 samples'}));
 const run2=within(screen.getByRole('region',{name:'Run 2 samples'}));
 expect(await run1.findByRole('row',{name:/sample-a2/})).toBeTruthy();
 expect(await run2.findByRole('row',{name:/sample-a8/})).toBeTruthy();
 expect(screen.queryByRole('button',{name:'Back to run group'})).toBeNull();
 await user.click(screen.getByRole('button',{name:'Compare',exact:true}));
 await user.selectOptions(screen.getByLabelText('A · Current evaluation run'),'a2');
 await user.click(screen.getByRole('button',{name:'B · Comparison run'}));
 const option=within(screen.getByRole('listbox',{name:'Comparison runs'})).getByRole('option',{name:/Concurrency 8.*Different benchmark version/});
 expect(option.className).toContain('hover:bg-muted');
 await user.click(option);
 expect(screen.getByText(/Benchmark versions differ/)).toBeTruthy();
 await user.click(screen.getByRole('button',{name:'Apply comparison'}));
 const summary=within(await screen.findByRole('region',{name:'Summary'}));
 const compared=within(await summary.findByRole('row',{name:/B · Compared report/}));
 const current=within(summary.getByRole('row',{name:/A · Current report/}));
 expect(current.getByRole('cell',{name:'2'})).toBeTruthy();
 expect(current.getByRole('cell',{name:/Environment a2/})).toBeTruthy();
 expect(compared.getByRole('cell',{name:'8'})).toBeTruthy();
 expect(compared.getByRole('cell',{name:/Environment b8/})).toBeTruthy();
 const benchmarks=within(screen.getByRole('region',{name:'Benchmark scores'}));
 expect(benchmarks.getByText('B · Dataset · v2')).toBeTruthy();
 expect(benchmarks.getAllByRole('img',{name:'Benchmark score comparison'})).toHaveLength(1);
 await user.click(screen.getByRole('button',{name:'Back to run group'}));
 expect(screen.getByRole('region',{name:'Summary'})).toBeTruthy();
});
it('loads persisted samples with duration, score and expandable full input/response', async () => {
 setup();
 vi.stubGlobal('fetch', vi.fn(async (url: string) => {
  if(url.includes('/reports/')) return Response.json({datasets:[],bindings:[],aspects:[]});
  if (!url.includes('/experiments/exp-live/samples?')) throw Error('Wrong sample endpoint');
  return Response.json({total:1,items:[{id:'sample-00000000',input:{messages:[{role:'user',content:'Inspect this private input'}]},output:{has_issue:true,explanation:'Actual model response'},reference:{has_issue:true},status:'PASS',latencyMs:1234.56,costUsd:0,error:null,trace:[],scores:[{scorerId:'mock-score',value:1,passed:true,reason:'Fixed test score'}]}]});
 }));
 render(<ReportsPage evaluationId="eval-live" onSelect={() => {}} />);
 await userEvent.click(screen.getByRole('tab',{name:'Samples'}));
 const row = await screen.findByRole('row', {name:/sample-00000000/});
 expect(within(row).getByText('1235 ms')).toBeTruthy();
 expect(within(row).getByText(/mock-score: 1/)).toBeTruthy();
 await userEvent.click(within(row).getByRole('button'));
 const dialog = screen.getByRole('dialog');
 expect(within(dialog).getByText(/Inspect this private input/)).toBeTruthy();
 expect(within(dialog).getByText(/Actual model response/)).toBeTruthy();
 expect(within(dialog).getByText('Fixed test score')).toBeTruthy();
});
it('shows an explicit sample-load error instead of silently hiding results', async () => {
 setup(); vi.stubGlobal('fetch', vi.fn(async () => Response.json({detail:'Storage offline'},{status:503})));
 render(<ReportsPage evaluationId="eval-live" onSelect={() => {}} />);
 expect((await screen.findByRole('alert')).textContent).toContain('Storage offline');
});

it('reads Agent answers, token usage and model/tool trace details from saved sample evidence', async () => {
 setup();
 const run = store.evaluations[0]!;
 run.snapshot = {...run.snapshot, target:{...run.snapshot.target, kind:'AGENT'}};
 const sample = {id:'sample-refund',status:'PASS',latencyMs:900,modelLatencyMs:800,costUsd:0,scores:[],trace:[],
  input:{message:'Check my refund'},reference:{status:'pending'},output:{actual_output:{answer:'Refund pending',status:'pending'},
   tools_called:[{name:'codex.command_execution',status:'completed',arguments:{command:'cat orders.json'},result:{exit_code:0,output:'fixture result'}}],
   trajectory:[{event:'turn.completed',usage:{input_tokens:127,output_tokens:23}},
    {event:'llm.request',status_code:200,duration_ms:500,span_id:'abc',request:{body:{model:'glm-4.7'},truncated:false},response:{body:'provider SSE',truncated:true}}]}};
 vi.stubGlobal('fetch',vi.fn(async (url:string)=>url.includes('/samples?') ? Response.json({items:[sample],total:1}) : Response.json({items:[],datasets:[]})));
 const user = userEvent.setup();
 render(<ReportsPage evaluationId="eval-live" onSelect={vi.fn()}/>);
 expect(screen.getByRole('region',{name:'Evaluation overview'})).toBeTruthy();
 expect(screen.getByRole('region',{name:'Sample results'})).toBeTruthy();
 expect(screen.queryByRole('tab',{name:'Samples'})).toBeNull();
 expect(screen.queryByRole('tab',{name:'Traces'})).toBeNull();
 const row = await screen.findByRole('row',{name:/sample-refund/});
 expect(within(row).getByText('Refund pending')).toBeTruthy();
 expect(within(row).getByText('127 / 23')).toBeTruthy();
 const detailButton = within(row).getByRole('button',{name:'View sample sample-refund'});
 await user.click(within(row).getByText('Refund pending'));
 const dialog = within(screen.getByRole('dialog'));
 expect(screen.getByRole('dialog').getAttribute('data-slot')).toBe('dialog-content');
 expect(dialog.getByText('Refund pending')).toBeTruthy();
 const trace = dialog.getByText('Execution trace').parentElement as HTMLDetailsElement;
 expect(trace.open).toBe(false);
 await user.click(dialog.getByText('Execution trace'));
 expect(trace.open).toBe(true);
 expect(dialog.getByText('Not reported')).toBeTruthy();
 expect(dialog.getByText('cat orders.json')).toBeTruthy();
 expect(dialog.getByText('LLM request 1 · glm-4.7 · HTTP 200 · 500 ms')).toBeTruthy();
 expect(dialog.getByText('Provider response (truncated)')).toBeTruthy();
 expect(dialog.getByText('codex.command_execution · completed · exit 0')).toBeTruthy();
 await user.keyboard('{Escape}');
 await waitFor(()=>expect(document.activeElement).toBe(detailButton));
 await user.keyboard('{Enter}');
 expect(screen.getByRole('dialog')).toBeTruthy();
});

it('explains refund scores using run thresholds, rule evidence, decision questions and hybrid statements',async()=>{
 setup();
 const run=store.evaluations[0]!;
 run.snapshot={...run.snapshot,target:{...run.snapshot.target,kind:'AGENT'}};
 run.remote!.datasets=[{dataset_id:'refund',dataset_version:1,name:'Refund benchmark',sample_count:1}];
 const bindings=[
  {id:'order',name:'Order verification',version:'1',dataset_id:'refund',threshold:1,definition:{execution:{engine:'rule',operator:'equals',actual:'final_state.order_check.verified_before_submission',literal:true}}},
  {id:'model',name:'Relevancy · Hybrid',version:'1',dataset_id:'refund',threshold:.5,definition:{execution:{engine:'decision',eval_mode:'hybrid'}}},
  {id:'system-one',name:'Relevancy · System One',version:'2',dataset_id:'refund',threshold:.8,definition:{execution:{engine:'decision',eval_mode:'system_one'}}},
  {id:'another-version',name:'Other benchmark version',version:'1',dataset_id:'refund',dataset_version:2},
 ];
 const sample={id:'refund-evidence',dataset_id:'refund',status:'PASS',latencyMs:1,costUsd:0,trace:[],input:{prompt:'Where is my refund?'},reference:{},
  output:{actual_output:'The refund is pending.',final_state:{order_check:{verified_before_submission:true,pending_refund_ids:['RF-4471']}}},
  scores:[{scorerId:'order',scorerVersion:'1',value:1,passed:true,reason:'equals: matched'},{scorerId:'model',scorerVersion:'1',value:.5,passed:true,reason:'Generated summary',
   decision:{metric:'AnswerRelevancyMetric',mode:'hybrid',confidence:.8,decisions:[{nouls:{statement_0:{probability:.9},statement_1:{probability:.1}}}],
    statements:[{text:'The refund is pending.',verdict:'yes'},{text:'The sky is blue.',verdict:'no'}]}},
   {scorerId:'system-one',scorerVersion:'2',value:.9,passed:true,reason:'Weighted relevance questions',
    decision:{metric:'AnswerRelevancyMetric',mode:'system_one',questions:{q_0:{text:'Is the whole answer relevant?',weight:2}},
     decisions:[{nouls:{q_0:{probability:.9}}}]}}]};
 const skippedSample={...sample,id:'refund-unscored',scores:[]};
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>url.includes('/samples?')
  ? Response.json({items:[sample,skippedSample],total:2}) : Response.json({datasets:[],bindings})));
 const user=userEvent.setup();
 render(<ReportsPage evaluationId="eval-live" onSelect={vi.fn()}/>);
 expect(await screen.findByText('Deterministic rule · Pass ≥ 1.00')).toBeTruthy();
 await user.click(screen.getByRole('button',{name:'Dataset details'}));
 const datasetDialog=within(screen.getByRole('dialog',{name:'Dataset details'}));
 const benchmark=within(datasetDialog.getByRole('region',{name:'Refund benchmark'}));
 expect(benchmark.getByText('v1')).toBeTruthy();
 expect(benchmark.queryByText(/Other benchmark version/)).toBeNull();
 await user.click(benchmark.getByText('Relevancy · System One · v2'));
 expect(benchmark.getByText('System One · decision model · Pass ≥ 0.80')).toBeTruthy();
 await user.click(benchmark.getByRole('button',{name:'Show benchmark samples'}));
 expect(screen.queryByRole('dialog',{name:'Dataset details'})).toBeNull();
 expect(screen.getByLabelText('Filter samples by benchmark')).toHaveProperty('value','refund');
 await user.click(within(await screen.findByRole('row',{name:/refund-evidence/})).getByRole('button'));
 const evidence=within(screen.getByRole('region',{name:'Evaluation evidence'}));
 expect(evidence.getByText('Order verified before the refund request')).toBeTruthy();
 expect(evidence.getByText('Pending refund receipt · RF-4471')).toBeTruthy();
 expect(evidence.getByText('Rule inputs').parentElement).toHaveProperty('open',false);
 expect(evidence.getByText('1 of 2 statements counted as relevant')).toBeTruthy();
 const statements=evidence.getByText('See each statement and its verdict');
 expect(statements.parentElement).toHaveProperty('open',false);
 await user.click(statements);
 expect(evidence.getByText('The sky is blue.')).toBeTruthy();
 expect(evidence.getByText('Irrelevant')).toBeTruthy();
 expect(evidence.getByText('0.10')).toBeTruthy();
 expect(evidence.getByText('How well each statement addresses the request')).toBeTruthy();
 expect(evidence.getByText('How well the whole answer addresses the request')).toBeTruthy();
 await user.click(evidence.getByText('See the questions and how the score is calculated'));
 expect(evidence.getByText('Is the whole answer relevant?')).toBeTruthy();
 expect(evidence.getByText('1.80')).toBeTruthy();
 expect(evidence.getByText('Total · 1.80 ÷ 2 = 0.90')).toBeTruthy();
 const caseInputs=evidence.getAllByText('Read the user request and Agent answer').at(-1)!;
 await user.click(caseInputs);
 expect(within(caseInputs.parentElement!).getByText('Where is my refund?')).toBeTruthy();
 expect(within(caseInputs.parentElement!).getByText('The refund is pending.')).toBeTruthy();
 await user.keyboard('{Escape}');
 const viewHybrid=screen.getByRole('button',{name:'View evidence for Relevancy · Hybrid · Refund benchmark'});
 await user.click(viewHybrid);
 const hybridDialog=within(screen.getByRole('dialog',{name:'Evidence · Relevancy · Hybrid'}));
 expect(await hybridDialog.findByRole('combobox',{name:'Sample'})).toHaveProperty('value','refund-evidence');
 expect(hybridDialog.getByRole('option',{name:'refund-evidence · PASS · 0.50'})).toBeTruthy();
 expect(hybridDialog.getByText('How well each statement addresses the request')).toBeTruthy();
 expect(hybridDialog.queryByText('Is the whole answer relevant?')).toBeNull();
 expect(hybridDialog.queryByText('Order verified before the refund request')).toBeNull();
 await user.selectOptions(hybridDialog.getByRole('combobox',{name:'Sample'}),'refund-unscored');
 expect(hybridDialog.getByText('No evaluator result was recorded for this sample.')).toBeTruthy();
 await user.keyboard('{Escape}');
 await waitFor(()=>expect(document.activeElement).toBe(viewHybrid));
 await user.click(screen.getByRole('button',{name:'View evidence for Relevancy · System One · Refund benchmark'}));
 const systemOneDialog=within(screen.getByRole('dialog',{name:'Evidence · Relevancy · System One'}));
 await user.click(await systemOneDialog.findByText('See the questions and how the score is calculated'));
 expect(systemOneDialog.getByText('Is the whole answer relevant?')).toBeTruthy();
 expect(systemOneDialog.queryByText('The sky is blue.')).toBeNull();
});

it('compares datasets and filters sample details within the same evaluation',async()=>{
 setup();
 const remote=store.evaluations[0]!.remote!;
 remote.datasets=[{dataset_id:'a',dataset_version:1,name:'Dataset A',sample_count:1},{dataset_id:'b',dataset_version:2,name:'Dataset B',sample_count:1}];
 const rows=remote.datasets.map((d,i)=>({id:`sample-${i}`,dataset_id:d.dataset_id,dataset_version:d.dataset_version,input:{text:d.name},output:{},reference:{},status:i?'FAIL':'PASS',latencyMs:10,costUsd:0,error:null,scores:[],trace:[]}));
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>url.includes('/reports/')?Response.json({datasets:remote.datasets!.map((d,i)=>({...d,status:'COMPLETED',completed:1,passed:1-i,failed:i,errors:0,pass_rate:1-i,average_latency_ms:10,scores:[{scorer_id:'mock-score',average:1-i,count:1}]}))}):Response.json({items:rows.filter(row=>{const dataset=new URL(url,'http://test').searchParams.get('dataset_id');return !dataset||row.dataset_id===dataset;}),total:new URL(url,'http://test').searchParams.has('dataset_id')?1:2})));
 render(<ReportsPage evaluationId="eval-live" onSelect={()=>{}}/>);
 expect(screen.queryByRole('tab',{name:'Configuration'})).toBeNull();
 await userEvent.click(screen.getByRole('button',{name:'Configuration'}));
 const configuration=screen.getByRole('dialog',{name:'Configuration'});
 const comparison=await within(configuration).findByRole('region',{name:'Benchmarks'});
 const scorers=within(configuration).getByRole('region',{name:'Evaluators'});
 expect(within(comparison).getByText('100.0%')).toBeTruthy();
 expect(within(comparison).getByText('0.0%')).toBeTruthy();
 expect(within(scorers).getByText('Average 0.000 (n=1)')).toBeTruthy();
 expect(within(scorers).getAllByText('mock-score',{exact:true})).toHaveLength(1);
 await userEvent.click(within(comparison).getByRole('button',{name:/Dataset B/}));
 expect(screen.queryByRole('dialog',{name:'Configuration'})).toBeNull();
 expect(screen.getByLabelText('Filter samples by benchmark')).toHaveProperty('value','b');
 await screen.findByRole('button',{name:/sample-1/});
 expect(screen.queryByRole('button',{name:/sample-0/})).toBeNull();
 await userEvent.click(screen.getByRole('button',{name:/sample-1/}));
 expect(within(screen.getByRole('dialog')).getByText(/Dataset B/)).toBeTruthy();
});

it('filters Guardrail columns with multi-select and keeps full sample evidence', async () => {
  setup();
  store.evaluations[0]!.remote!.execution_mode = 'guardrail';
  const rows = [
    {id:'sample-a', strategy:'injection', outcome:'TP', binding:'a'},
    {id:'sample-b', strategy:'normal', outcome:'TN', binding:'b'},
  ].map(row => ({
    id:row.id,input:{text:row.id},output:{},reference:{},status:'PASS',error:null,latencyMs:20,costUsd:0,scores:[],trace:[],
    guardrail_result:{request_id:row.id,binding_ids:[row.binding],strategy:row.strategy,status:'COMPLETED',http_status:200,
      guardrail_latency_ms:12.5,scorer_latency_ms:7.5,cost:{amount:.001},
      classifications:[{binding_id:row.binding,outcome:row.outcome,reason:'test'}]},
  }));
  const fetchMock = vi.fn(async (url:string) => {
   if(url.includes('/reports/'))return Response.json({datasets:[]});
   if(url.includes('/filter-options'))return Response.json({items:['TP','TN'],next_cursor:null});
   const params=new URL(url,'http://test').searchParams;
   const filters=JSON.parse(params.get('columns')??'{}');
   const selected=rows.filter(row=>(!filters.outcome||filters.outcome.includes(row.guardrail_result.classifications[0]!.outcome))
    &&(!filters.input||JSON.stringify(row.input).includes(filters.input[0])));
   return Response.json({items:selected,total:selected.length});
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<ReportsPage evaluationId="eval-live" onSelect={()=>{}}/>);
  await userEvent.click(screen.getByRole('tab',{name:'Samples'}));
  expect(screen.queryByLabelText('Guardrail aspect')).toBeNull();
  expect(screen.queryByLabelText('Classification')).toBeNull();
  expect(screen.queryByLabelText('Strategy')).toBeNull();
  await userEvent.click(await screen.findByRole('button',{name:'Outcome filter'}));
  await userEvent.click(await screen.findByRole('checkbox',{name:'TP'}));
  await userEvent.click(screen.getByRole('checkbox',{name:'TN'}));
  await userEvent.click(screen.getByRole('button',{name:'Apply',exact:true}));
  await screen.findByRole('row',{name:/sample-b/});
  const requested=fetchMock.mock.calls.filter(([url])=>url.includes('columns=')).at(-1)![0];
  expect(JSON.parse(new URL(requested,'http://test').searchParams.get('columns')!).outcome).toEqual(['TP','TN']);
  await userEvent.click(screen.getByRole('button',{name:'Input filter'}));
  await userEvent.type(screen.getByRole('textbox',{name:'Search input',exact:true}),'sample-a');
  await userEvent.click(screen.getByRole('button',{name:'Apply',exact:true}));
  const row = await screen.findByRole('row',{name:/sample-a/});
  expect(within(row).getByText('TP')).toBeTruthy();
  expect(within(row).getByText('200')).toBeTruthy();
  expect(within(row).getByText('12.5 ms')).toBeTruthy();
  expect(screen.queryByRole('row',{name:/sample-b/})).toBeNull();
  await userEvent.click(within(row).getByRole('button'));
  expect(within(screen.getByRole('dialog')).getByText('Guardrail request details')).toBeTruthy();
  expect(fetchMock.mock.calls.some(([url])=>url.includes('columns='))).toBe(true);
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Close'}));
  await userEvent.click(screen.getByRole('button',{name:'Input filter'}));
  await userEvent.clear(screen.getByRole('textbox',{name:'Search input',exact:true}));
  await userEvent.type(screen.getByRole('textbox',{name:'Search input',exact:true}),'no-match');
  await userEvent.click(screen.getByRole('button',{name:'Apply',exact:true}));
  await screen.findByText('No samples match the current filters.');
  expect(screen.getByRole('button',{name:'Input filter'})).toBeTruthy();
  await userEvent.click(screen.getByRole('tab',{name:'Overview'}));
  expect(screen.queryByText(/Aspect breakdown/)).toBeNull();
  expect(screen.queryByRole('row',{name:/sample-a/})).toBeNull();
});


it('fetches only the requested samples page and resets pagination when filters change',async()=>{
 setup();
 const run=store.evaluations[0]!;
 run.remote!.datasets=[{dataset_id:'d',dataset_version:1,name:'Dataset D',sample_count:1000}];
 const fetchMock=vi.fn(async(url:string)=>{
  if(url.includes('/reports/')) return Response.json({datasets:[],bindings:[]});
  const params=new URL(url,'http://test').searchParams;
  const offset=Number(params.get('offset'));
  return Response.json({total:params.has('dataset_id')?1:1000,items:[{
   id:`sample-${offset}`,dataset_id:'d',input:{},output:{},status:'PASS',
   latencyMs:1,scores:[],trace:[],
  }]});
 });
 vi.stubGlobal('fetch',fetchMock);
 const user=userEvent.setup();
 render(<ReportsPage evaluationId="eval-live" onSelect={()=>{}}/>);
 await user.click(screen.getByRole('tab',{name:'Samples'}));
 await screen.findByRole('row',{name:/sample-0/});
 expect(fetchMock.mock.calls.filter(([url])=>url.includes('/samples?'))).toHaveLength(1);
 await user.click(screen.getByRole('button',{name:'Next',exact:true}));
 await screen.findByRole('row',{name:/sample-100/});
 expect(fetchMock.mock.calls.some(([url])=>url.includes('offset=100&limit=100'))).toBe(true);
 expect(screen.queryByRole('button',{name:'Duration filter'})).toBeNull();
 expect(screen.queryByRole('button',{name:'Scores filter'})).toBeNull();
 await user.click(screen.getByRole('button',{name:'Sort by Duration'}));
 await waitFor(()=>expect(fetchMock.mock.calls.at(-1)?.[0]).toContain('offset=0&limit=100&sort_by=duration&sort_order=asc'));
 await user.click(screen.getByRole('button',{name:'Sort by Duration'}));
 await waitFor(()=>expect(fetchMock.mock.calls.at(-1)?.[0]).toContain('sort_order=desc'));
 await user.click(screen.getByRole('button',{name:'Sort by Duration'}));
 await waitFor(()=>expect(fetchMock.mock.calls.at(-1)?.[0]).not.toContain('sort_by='));
 await user.selectOptions(screen.getByLabelText('Filter samples by benchmark'),'d');
 await screen.findByRole('row',{name:/sample-0/});
 expect(fetchMock.mock.calls.at(-1)?.[0]).toContain('offset=0&limit=100&dataset_id=d');
 expect(screen.queryByText('Page 2 of 10')).toBeNull();
});
