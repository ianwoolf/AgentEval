/** @vitest-environment jsdom */
import {render,screen,cleanup,waitFor,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {EvaluationConfigurator} from './evaluation-configurator';
import {LegacyGuardrailDatasetEditor} from './legacy-guardrail-dataset-editor';
import {EvaluationDatasetEditor} from './evaluation-dataset-editor';
import {TriggerTargetDialog} from './trigger-target';
const mock=vi.hoisted(()=>({state:{} as any,api:vi.fn(),setState:vi.fn(),saveDataset:vi.fn()}));
vi.mock('./provider',()=>({useWorkbench:()=>({state:mock.state,setState:mock.setState,saveDataset:mock.saveDataset})}));
vi.mock('@/hooks/use-project',()=>({useCurrentProjectId:()=> 'individual'}));
vi.mock('./remote',()=>({executionApi:mock.api,executionPages:mock.api,fromRemote:(r:any)=>r}));
const version={version:1,name:'Safety data',evaluation_type:'guardrail',objective:'Detect unsafe inputs',fields:[{name:'input',type:'string',required:true}],rows:[{input:'hello',label:'safe',strategy:'benign'}]};
const config={concurrency:3,id:'evaluation-a',revision:'10:1',execution_mode:'guardrail',datasets:[{dataset_id:'selected',dataset_version:1}],dataset_id:'selected',dataset_version:1,environment_id:'env',environment_version:1,data_source:'published',scoring_mode:'installed',scorer_selection:'dataset',guardrail_bindings:[{dataset_id:'selected',dataset_version:1,scorer_id:'git',scorer_version:1,aspect_id:'safety',aspect_name:'Safety',label_mapping:{safe:'safe',unsafe:'unsafe'}}]};
beforeEach(()=>{mock.api.mockReset();mock.setState.mockReset();mock.state={targets:[{id:'evaluation-a',name:'Evaluation A',kind:'GUARDRAIL',guardrail_id:'gr',provider:'f5',version:1,revision:'10:1'}],datasets:[{id:'selected',draft:version,versions:[version]},{id:'outside',draft:{...version,name:'Outside dataset'},versions:[{...version,name:'Outside dataset'}]}],scorers:[{id:'git',enabled:true,draft:{name:'Classifier'},versions:[{version:1,execution:{engine:'git'}}]}],environments:[{id:'env',versions:[{version:1,name:'Isolated',modelId:'none',cpuMillicores:500,memoryMiB:512,timeoutSeconds:60}]}],evaluations:[]};});
afterEach(cleanup);
it('Trigger fixes datasets and selects the per-run Provider and instance',async()=>{
 mock.api.mockImplementation(async(_p,path)=>path==='guardrail-instances'?{providers:[{id:'f5',name:'F5',instances:[{id:'gr',name:'Guardrail',enabled:true,address:'https://guard.test/scans'}]}]}:path.endsWith('/config')?config:{id:'run',snapshot:{}});
 const started=vi.fn();render(<TriggerTargetDialog targetId="evaluation-a" onClose={()=>{}} onStarted={started}/>);
 await screen.findByLabelText('Case concurrency');
 expect(screen.queryByLabelText('Evaluation name')).toBeNull();
 expect(screen.queryByRole('group',{name:'Evaluation A · 1 benchmarks'})).toBeNull();
 expect(screen.queryByRole('button',{name:'Run evaluation'})).toBeNull();
 expect(screen.getByLabelText('Case concurrency')).toHaveProperty('value','3');
 await userEvent.selectOptions(screen.getByLabelText('Provider *'),'f5');
 await userEvent.selectOptions(screen.getByLabelText('Guardrail endpoint *'),'gr');
 await userEvent.click(screen.getByRole('button',{name:'Review datasets'}));
 expect(screen.getByRole('group',{name:'Evaluation A · 1 benchmarks'}).textContent).toContain('Safety data');
 expect(screen.queryByText('Outside dataset')).toBeNull();
 expect(mock.api.mock.calls.some(c=>c[1].endsWith('/runs'))).toBe(false);
 await userEvent.click(screen.getByRole('button',{name:'Back'}));
 expect(screen.getByLabelText('Guardrail endpoint *')).toHaveProperty('value','gr');
 await userEvent.click(screen.getByRole('button',{name:'Review datasets'}));
 await userEvent.click(screen.getByRole('button',{name:'Run evaluation'}));
 const call=mock.api.mock.calls.find(c=>c[1].endsWith('/runs'))!;
 expect(JSON.parse(call[2].body)).toMatchObject({concurrency:3,provider:'f5',guardrail_id:'gr',config_revision:'10:1',datasets:[{dataset_id:'selected',dataset_version:1}]});
 expect(JSON.parse(call[2].body)).not.toHaveProperty('name');
 await waitFor(()=>expect(started).toHaveBeenCalledWith('run'));
});
it('Configure saves one reusable dataset reference and run defaults',async()=>{
 mock.api.mockImplementation(async(_p,path,opts)=>path==='guardrail-instances'?{revision:'1',providers:[{id:'f5',name:'F5',instances:[{id:'gr',name:'Guardrail',address:'https://guard.test/scans',enabled:true}]}]}:path.endsWith('/config')?config:path.startsWith('evaluation-datasets?')?[{id:'dataset-safety',name:'Safety suite',benchmarks:[{benchmark_id:'selected',benchmark_version:1}]}]:{...JSON.parse(opts.body).target,revision:'11:1'});
 const saved=vi.fn();render(<EvaluationConfigurator initial={mock.state.targets[0]} onClose={()=>{}} onSaved={saved}/>);
 await waitFor(()=>expect(screen.queryByText('Loading configuration…')).toBeNull());
 await userEvent.selectOptions(screen.getByLabelText('Dataset *'),'dataset-safety');
 await userEvent.click(screen.getByText('1 benchmarks',{exact:true}));
 expect(screen.getByRole('list',{name:'Selected benchmarks'}).textContent).toContain('Safety data');
 expect(screen.queryByLabelText('Aspect ID *')).toBeNull();
 await userEvent.click(screen.getByRole('button',{name:'Save',exact:true}));
 const call=mock.api.mock.calls.find(c=>c[1].endsWith('/configuration'))!;
 const body=JSON.parse(call[2].body);
 expect(body.revision).toBe('10:1');expect(body.target.guardrail_id).toBeNull();expect(body.target.provider).toBeNull();
 expect(body.config).toEqual({evaluation_dataset_id:'dataset-safety',environment_id:'env',environment_version:1,default_endpoint:null});
 await waitFor(()=>expect(saved).toHaveBeenCalled());
});
it('keeps the benchmark revision and evaluator binding when saving from the compact editor',async()=>{
 const {dataset_id,dataset_version,...evaluator}=config.guardrail_bindings[0]!;
 const dataset={id:'dataset-safety',name:'Safety suite',revision:'12:1',benchmarks:[{
  benchmark_id:dataset_id,benchmark_version:dataset_version,tab_name:'Safety',
  evaluator:{...evaluator,label_mapping:{safe:'safe' as const,unsafe:'unsafe' as const}},
 }]};
 mock.state.scorers.push({...mock.state.scorers[0],id:'agent-script',draft:{name:'Agent script'}});
 mock.api.mockImplementation(async(_p,path)=>path==="agent-v2/target-types"
  ?[{resource:'evaluators',resource_id:'agent-script',target_type:'agent'}]:dataset);
 render(<EvaluationDatasetEditor initial={dataset} onClose={()=>{}} onSaved={()=>{}}/>);
 expect(screen.queryByLabelText('Evaluator *')).toBeNull();
 await userEvent.click(screen.getByRole('button',{name:'Edit Safety data'}));
 await screen.findByRole('option',{name:'Classifier'});
 expect(screen.getByLabelText('Evaluator *')).toHaveProperty('value','git');
 expect(screen.queryByRole('option',{name:'Agent script'})).toBeNull();
 await userEvent.click(screen.getByRole('button',{name:'Save dataset'}));
 expect(JSON.parse(mock.api.mock.calls.find(call=>call[1].startsWith('evaluation-datasets/'))![2].body)).toEqual({
  name:dataset.name,revision:dataset.revision,benchmarks:dataset.benchmarks,
 });
});
it('clears the instance when provider changes and requires a configured selection',async()=>{
 const registry={revision:'1',providers:[{id:'f5',name:'F5',instances:[{id:'first',name:'First',address:'https://f5.test/scans',enabled:true}]},{id:'nemo guardrail',name:'NeMo',instances:[{id:'second',name:'Second',address:'https://nemo.test/scans',enabled:true}]}]};
 mock.api.mockImplementation(async(_p,path)=>path==='guardrail-instances'?registry:config);
 render(<TriggerTargetDialog targetId="evaluation-a" onClose={()=>{}}/>);
 const user=userEvent.setup();await screen.findByRole('option',{name:'F5'});
 expect(screen.getByLabelText('Guardrail endpoint *')).toHaveProperty('disabled',true);
 await user.selectOptions(screen.getByLabelText('Provider *'),'f5');
 await user.selectOptions(screen.getByLabelText('Guardrail endpoint *'),'first');
 expect(screen.getByRole('button',{name:'Review datasets'})).toHaveProperty('disabled',false);
 await user.selectOptions(screen.getByLabelText('Provider *'),'nemo guardrail');
 expect(screen.getByLabelText('Guardrail endpoint *')).toHaveProperty('value','');
 expect(screen.queryByRole('option',{name:'First · first'})).toBeNull();
 expect(screen.getByRole('button',{name:'Review datasets'})).toHaveProperty('disabled',true);
});

it('submits one ordered comparison with per-run endpoints and validated upload',async()=>{
 mock.api.mockImplementation(async(_p,path,options)=>path==='guardrail-instances'
  ?{providers:[
   {id:'f5',name:'F5',instances:[{id:'gr',name:'Guardrail',enabled:true,address:'https://guard.test/scans'}]},
   {id:'nemo',name:'NeMo',instances:[{id:'other',name:'Other Guardrail',enabled:true,address:'https://other.test/scans'}]},
  ]}
  :path.endsWith('/config')?config:path.includes('/benchmark-upload?')
   ?{items:[{id:'upload-shared',row_count:1,dataset_id:'selected',dataset_version:1}]}
   :{items:JSON.parse(options.body).levels.map((level:number)=>({id:String(level),snapshot:{}}))});
 const started=vi.fn();
 render(<TriggerTargetDialog targetId="evaluation-a" onClose={()=>{}} onStarted={started}/>);
 const user=userEvent.setup();
 await user.selectOptions(await screen.findByLabelText('Provider *'),'f5');
 await user.selectOptions(screen.getByLabelText('Guardrail endpoint *'),'gr');
 await user.click(await screen.findByLabelText('Compare concurrency levels'));
 const second=within(screen.getByRole('group',{name:'Run 2'}));
 const review=screen.getByRole('button',{name:'Review datasets'});
 expect(screen.getAllByLabelText('Guardrail endpoint *')).toHaveLength(2);
 expect(second.getByLabelText('Guardrail endpoint *')).toHaveProperty('value','gr');
 await user.selectOptions(second.getByLabelText('Provider *'),'nemo');
 expect(review).toHaveProperty('disabled',true);
 await user.selectOptions(second.getByLabelText('Guardrail endpoint *'),'other');
 expect(review).toHaveProperty('disabled',false);
 await user.clear(second.getByLabelText('Case concurrency'));
 await user.type(second.getByLabelText('Case concurrency'),'3');
 expect(review).toHaveProperty('disabled',true);
 await user.clear(second.getByLabelText('Case concurrency'));
 await user.type(second.getByLabelText('Case concurrency'),'6');
 await user.click(screen.getByRole('button',{name:'Add run'}));
 expect(review).toHaveProperty('disabled',true);
 await user.click(screen.getByRole('button',{name:'Remove run 3'}));
 await user.click(screen.getByRole('button',{name:'Review datasets'}));
 await user.click(screen.getByText('Upload Excel',{exact:true}));
 await user.upload(screen.getByLabelText('Upload benchmark workbook (.xlsx)'),new File(['xlsx'],'cases.xlsx'));
 await screen.findByText('Workbook validated');
 await user.click(screen.getByRole('button',{name:'Run comparison group'}));
 await waitFor(()=>expect(started).toHaveBeenCalledWith(JSON.parse(mock.api.mock.calls.find(c=>c[1].endsWith('/run-comparison'))![2].body).group_id));
 const requests=mock.api.mock.calls.filter(c=>c[1].endsWith('/run-comparison')).map(c=>c[2]);
 expect(requests).toHaveLength(1);
 expect(JSON.parse(requests[0].body)).toMatchObject({
  levels:[3,6],endpoints:[{provider:'f5',guardrail_id:'gr'},{provider:'nemo',guardrail_id:'other'}],
  datasets:[{dataset_id:'selected',dataset_version:1,upload_id:'upload-shared'}],
 });
 expect(mock.api.mock.calls.filter(c=>c[1].includes('/benchmark-upload?'))).toHaveLength(1);
});

it('preselects the evaluation’s own legacy Guardrail dataset and keeps its runner profile',async()=>{
 const legacy={id:'dataset-evaluation-a',name:'Original Guardrail dataset',legacy_read_only:true,benchmarks:[
  {benchmark_id:'selected',benchmark_version:1}]};
 mock.state.environments[0].versions[0].modelId='glm-dev';
 mock.api.mockImplementation(async(_p,path,opts)=>{
  if(path==='guardrail-instances')return {providers:[]};
  if(path.startsWith('evaluation-datasets?'))return [legacy,{...legacy,id:'dataset-other',name:'Unrelated legacy dataset'}];
  if(path.endsWith('/config'))return {...config,execution_mode:'legacy'};
  return JSON.parse(opts.body).target;
 });
 render(<EvaluationConfigurator initial={mock.state.targets[0]} onClose={()=>{}} onSaved={()=>{}}/>);
 expect(await screen.findByLabelText('Dataset *')).toHaveProperty('value',legacy.id);
 expect(screen.queryByRole('option',{name:/Unrelated legacy dataset/})).toBeNull();
 expect(screen.queryByLabelText('Default Guardrail endpoint')).toBeNull();
 await userEvent.click(screen.getByRole('button',{name:'Save'}));
 const call=mock.api.mock.calls.find(c=>c[1].endsWith('/configuration'))!;
 expect(JSON.parse(call[2].body).config).toEqual({evaluation_dataset_id:legacy.id,
  environment_id:'env',environment_version:1,legacy_config_revision:config.revision});
});

it('requires and submits a registered endpoint for legacy Guardrail targets',async()=>{
 mock.api.mockImplementation(async(_p,path)=>path==='guardrail-instances'
  ?{providers:[{id:'f5',name:'F5',instances:[{id:'gr',name:'Guardrail',enabled:true}]}]}
  :path.endsWith('/config')?{...config,execution_mode:'legacy'}:{id:'run',snapshot:{}});
 render(<TriggerTargetDialog targetId="evaluation-a" onClose={()=>{}}/>);
 await screen.findByRole('option',{name:'F5'});
 expect(screen.getByRole('button',{name:'Review datasets'})).toHaveProperty('disabled',true);
 await userEvent.selectOptions(screen.getByLabelText('Provider *'),'f5');
 await userEvent.selectOptions(screen.getByLabelText('Guardrail endpoint *'),'gr');
 await userEvent.click(screen.getByRole('button',{name:'Review datasets'}));
 await userEvent.click(screen.getByRole('button',{name:'Run evaluation'}));
 const call=mock.api.mock.calls.find(c=>c[1].endsWith('/runs'))!;
 expect(JSON.parse(call[2].body)).toMatchObject({provider:'f5',guardrail_id:'gr'});
});

it('lets the legacy Guardrail Benchmark pin the published Python Scan evaluator',async()=>{
 const dataset={id:'dataset-evaluation-a',name:'Original Guardrail dataset',legacy_read_only:true,benchmarks:[
  {benchmark_id:'selected',benchmark_version:1,tab_name:null,evaluator:null}]};
 mock.state.datasets[0].versions[0]={...version,evaluation_type:'generic',scorerIds:[],
  metadata:{},fields:[{name:'has_issue',type:'boolean',role:'reference'}]};
 mock.api.mockImplementation(async(_p,path)=>path==='agent-v2/target-types'?[]
  :path.endsWith('/config')?{...config,execution_mode:'legacy'}:mock.state.targets[0]);
 mock.saveDataset.mockImplementation(async dataset=>dataset);
 render(<LegacyGuardrailDatasetEditor dataset={dataset} onClose={()=>{}} onSaved={()=>{}}/>);
 await userEvent.click(await screen.findByRole('button',{name:'Edit evaluator'}));
 await userEvent.selectOptions(screen.getByLabelText('Evaluator'),'git');
 await userEvent.click(screen.getByRole('button',{name:'Publish Benchmark version'}));
 const published=mock.saveDataset.mock.calls.at(-1)?.[0].versions.at(-1);
 expect(published.scorerIds).toEqual(['git']);
 expect(published.metadata.evaluation.scorers.git).toMatchObject({version:'1',contract:'guardrail_scan'});
});

it('offers a compatible copy when there are no unused legacy Benchmarks',async()=>{
 const dataset={id:'dataset-evaluation-a',name:'Original Guardrail dataset',legacy_read_only:true,benchmarks:[
  {benchmark_id:'selected',benchmark_version:1,tab_name:null,evaluator:null}]};
 mock.state.datasets[0].versions[0]={...version,evaluation_type:'generic'};
 mock.api.mockImplementation(async(_p,path)=>path==='agent-v2/target-types'?[]
  :path.endsWith('/config')?{...config,execution_mode:'legacy'}:mock.state.targets[0]);
 mock.saveDataset.mockClear();
 mock.saveDataset.mockImplementation(async dataset=>dataset);
 render(<LegacyGuardrailDatasetEditor dataset={dataset} onClose={()=>{}} onSaved={()=>{}}/>);
 await screen.findByText(/No other published Legacy Guardrail Benchmarks/);
 expect(screen.getByRole('button',{name:'Add Benchmark'})).toHaveProperty('disabled',true);
 await userEvent.selectOptions(screen.getByLabelText('Direct Scan Benchmark to copy'),'outside');
 await userEvent.click(screen.getByRole('button',{name:'Create compatible copy'}));
 expect(mock.saveDataset).not.toHaveBeenCalled();
 await userEvent.click(screen.getByRole('button',{name:'Publish version'}));
 const saved = mock.saveDataset.mock.calls[0]?.[0];
 expect(saved.id).not.toBe('outside');
 expect(saved.versions[0].rows).toEqual([{messages:[{role:'user',content:'hello'}],has_issue:false,strategy:'benign'}]);
 await screen.findByText(/Benchmark added/);
 expect(screen.getByRole('button',{name:'Save Dataset'})).toHaveProperty('disabled',true);
});
