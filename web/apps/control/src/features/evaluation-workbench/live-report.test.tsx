/** @vitest-environment jsdom */
import { cleanup, render, screen, within } from '@testing-library/react';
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
it('shows group evidence on the same page and supports explicit comparison', async () => {
 setup();
 const original=store.evaluations[0]!;
 function member(id:string, group:string|null, concurrency:number):Evaluation {
  return {...original,id,name:id,snapshot:{...original.snapshot,environment:{...original.snapshot.environment,name:"Environment "+id}},remote:{...original.remote!,id,experiment_id:`exp-${id}`,
   execution_mode:'guardrail',concurrency_group:group,concurrency}};
 }
 store.evaluations=[member('a8','group-a',8),member('a2','group-a',2),member('b2','group-b',2),member('b8','group-b',8),member('single',null,8)];
 const overall={TP:1,FP:0,TN:0,FN:0,processed:1,errors:0,pending:0,precision:1,recall:1,accuracy:1,f1:1,latency:{count:1,p50_ms:1,p95_ms:2}};
 vi.stubGlobal('fetch',vi.fn(async (url:string)=>{
  if(url.includes('/reports/'))return Response.json({overall,dataset_results:[{...overall,dataset_id:'d',dataset_version:1,name:'Dataset',input_source:'published',latency:{count:1,p50_ms:1,p95_ms:1}}],evaluation_config:{id:'cfg',version:8},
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
 await user.selectOptions(chart.getByRole('combobox',{name:'Runs shown in chart and table'}),'a8');
 expect(chart.queryByRole('img',{name:/P95 · Run 1/})).toBeNull();
 expect(chart.getByRole('img',{name:'Dataset · v1 · P95 · Run 2 · 1.0 ms'})).toBeTruthy();
 expect(within(chart.getByRole('table')).getAllByRole('row')).toHaveLength(2);
 await user.click(screen.getByRole('button',{name:'View report for run 1'}));
 expect(await screen.findByRole('region',{name:'Dataset scores'})).toBeTruthy();
 await user.click(screen.getByRole('button',{name:'Back to run group'}));
 expect(screen.queryByRole('region',{name:'Dataset scores'})).toBeNull();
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
 await user.selectOptions(screen.getByLabelText('B · Comparison run'),'b8');
 await user.click(screen.getByRole('button',{name:'Apply comparison'}));
 const summary=within(await screen.findByRole('region',{name:'Summary'}));
 const compared=within(await summary.findByRole('row',{name:/B · Compared report/}));
 const current=within(summary.getByRole('row',{name:/A · Current report/}));
 expect(current.getByRole('cell',{name:'2'})).toBeTruthy();
 expect(current.getByRole('cell',{name:/Environment a2/})).toBeTruthy();
 expect(compared.getByRole('cell',{name:'8'})).toBeTruthy();
 expect(compared.getByRole('cell',{name:/Environment b8/})).toBeTruthy();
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

it('compares datasets and filters sample details within the same evaluation',async()=>{
 setup();
 const remote=store.evaluations[0]!.remote!;
 remote.datasets=[{dataset_id:'a',dataset_version:1,name:'Dataset A',sample_count:1},{dataset_id:'b',dataset_version:2,name:'Dataset B',sample_count:1}];
 const rows=remote.datasets.map((d,i)=>({id:`sample-${i}`,dataset_id:d.dataset_id,dataset_version:d.dataset_version,input:{text:d.name},output:{},reference:{},status:i?'FAIL':'PASS',latencyMs:10,costUsd:0,error:null,scores:[],trace:[]}));
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>url.includes('/reports/')?Response.json({datasets:remote.datasets!.map((d,i)=>({...d,status:'COMPLETED',completed:1,passed:1-i,failed:i,errors:0,pass_rate:1-i,average_latency_ms:10,scores:[{scorer_id:'mock-score',average:1-i,count:1}]}))}):Response.json({items:rows,total:2})));
 render(<ReportsPage evaluationId="eval-live" onSelect={()=>{}}/>);
 expect(screen.queryByRole('tab',{name:'Configuration'})).toBeNull();
 await userEvent.click(screen.getByRole('button',{name:'Configuration'}));
 const configuration=screen.getByRole('dialog',{name:'Configuration'});
 const comparison=await within(configuration).findByRole('region',{name:'Datasets'});
 const scorers=within(configuration).getByRole('region',{name:'Evaluators'});
 expect(within(comparison).getByText('100.0%')).toBeTruthy();
 expect(within(comparison).getByText('0.0%')).toBeTruthy();
 expect(within(scorers).getByText('Average 0.000 (n=1)')).toBeTruthy();
 expect(within(scorers).getAllByText('mock-score',{exact:true})).toHaveLength(1);
 await userEvent.click(within(comparison).getByRole('button',{name:/Dataset B/}));
 expect(screen.queryByRole('dialog',{name:'Configuration'})).toBeNull();
 expect(screen.getByLabelText('Filter samples by dataset')).toHaveProperty('value','b');
 expect(screen.queryByRole('button',{name:/sample-0/})).toBeNull();
 await userEvent.click(screen.getByRole('button',{name:/sample-1/}));
 expect(within(screen.getByRole('dialog')).getByText(/Dataset B/)).toBeTruthy();
});

it('shows Guardrail evidence and aspect filtering in Samples only', async () => {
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
  const fetchMock = vi.fn(async (url:string) => url.includes('/reports/') ? Response.json({
    datasets:[],binding_results:[{binding_id:'a',aspect_name:'Injection',dataset_id:'dataset-a',dataset_version:1,
      scorer_id:'classifier',scorer_version:1,processed:1,pending:0,TP:1,FP:0,TN:0,FN:0,errors:0,f1:1,latency:{p95_ms:12.5},cost:{amount:.001}}],
  }) : Response.json({items:rows,total:2}));
  vi.stubGlobal('fetch', fetchMock);
  render(<ReportsPage evaluationId="eval-live" onSelect={()=>{}}/>);
  await userEvent.click(screen.getByRole('tab',{name:'Samples'}));
  await screen.findByRole('option',{name:'Injection · dataset-a'});
  await userEvent.selectOptions(screen.getByLabelText('Guardrail aspect'),'a');
  const row = await screen.findByRole('row',{name:/sample-a/});
  expect(within(row).getByText('TP')).toBeTruthy();
  expect(within(row).getByText('200')).toBeTruthy();
  expect(within(row).getByText('12.5 ms')).toBeTruthy();
  expect(screen.queryByRole('row',{name:/sample-b/})).toBeNull();
  await userEvent.click(within(row).getByRole('button'));
  expect(within(screen.getByRole('dialog')).getByText('Guardrail request details')).toBeTruthy();
  expect(fetchMock.mock.calls.filter(([url])=>url.includes('/samples?'))).toHaveLength(1);
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Close'}));
  await userEvent.click(screen.getByRole('tab',{name:'Overview'}));
  expect(screen.queryByText(/Aspect breakdown/)).toBeNull();
  expect(screen.queryByRole('row',{name:/sample-a/})).toBeNull();
});
