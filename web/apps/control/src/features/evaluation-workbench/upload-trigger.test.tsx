/** @vitest-environment jsdom */
import { cleanup,render,screen,waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach,it,expect,vi } from 'vitest';
import { createFixtures } from './domain';
import { TriggerTargetDialog } from './trigger-target';
vi.mock('@/hooks/use-project',()=>({useCurrentProjectId:()=> 'individual'}));
vi.mock('./provider',()=>({useWorkbench:()=>{const state=createFixtures(); Object.assign(state.environments[0]!.versions[0]!, {cpuMillicores:750,memoryMiB:768}); return {state,setState:()=>{}};}}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
function network(valid=true,dataSource='upload',useDefault=false){
 const bodies: Record<string,unknown>[]=[];
 vi.stubGlobal('fetch',vi.fn(async (url:string,init?:RequestInit)=>{
  if(url.endsWith('/config')) return Response.json({id:'guardrail-privacy',revision:'1:1',data_source:dataSource,dataset_id:'ds-guardrail',dataset_version:1,environment_id:'env-isolated',environment_version:1,model_id:'glm-dev',
   ...(useDefault?{execution_mode:'guardrail',default_endpoint:{provider:'f5',guardrail_id:'mock'}}:{})});
  if(url.endsWith('/guardrail-instances')) return Response.json({providers:useDefault?[{id:'f5',name:'F5',instances:[{id:'mock',name:'Mock endpoint',enabled:true,address:'https://mock.example'}]}]:[]});
  if(url.includes('/benchmark-upload?')) return valid ? Response.json({items:[{id:'upload-workbook',row_count:2,dataset_id:'ds-guardrail',dataset_version:1}]}) : Response.json({detail:'Missing tabs: Guardrail'},{status:422});
  if(url.includes('/versions/1')) return Response.json(createFixtures().datasets[0]!.versions[0]);
  if(url.endsWith('/runs')){bodies.push(JSON.parse(init!.body as string));return Response.json({id:'eval-new',name:'Uploaded',status:'RUNNING',created_at:'2026-10-24T00:00:00Z',snapshot:JSON.parse(init!.body as string).snapshot});}
  throw Error('Unexpected request');
 }));return bodies;
}
it('uses a validated workbook and lets the server resolve the configured endpoint',async()=>{
 const bodies=network(true,'published',true),user=userEvent.setup();
 render(<TriggerTargetDialog targetId="guardrail-privacy" onClose={()=>{}} />);
 const review=await screen.findByRole('button',{name:'Review datasets'});
 await waitFor(()=>expect(review).toHaveProperty('disabled',false));
 await user.click(review);
 await user.click(screen.getByText('Upload Excel',{exact:true}));
 await user.upload(screen.getByLabelText('Upload benchmark workbook (.xlsx)'),new File(['xlsx'],'benchmarks.xlsx'));
 await screen.findByText('Workbook validated');
 await user.click(screen.getByRole('button',{name:'Run evaluation'}));
 await waitFor(()=>expect(bodies).toHaveLength(1));
 expect(bodies[0]).not.toHaveProperty('provider');
 expect(bodies[0]).not.toHaveProperty('guardrail_id');
 expect(bodies[0]?.datasets).toEqual([{dataset_id:'ds-guardrail',dataset_version:1,upload_id:'upload-workbook'}]);
});
it('requires validated upload and submits only its reference without sample rows or policy',async()=>{
 const bodies=network(),user=userEvent.setup();render(<TriggerTargetDialog targetId="guardrail-privacy" onClose={()=>{}} />);
 await screen.findByLabelText('Case concurrency');
 await user.click(screen.getByRole('button',{name:'Review datasets'}));
 await user.click(screen.getByText('Upload Excel',{exact:true}));
 const start=screen.getByRole('button',{name:'Run evaluation'});
 expect((start as HTMLButtonElement).disabled).toBe(true);
 await user.upload(screen.getByLabelText('Upload benchmark workbook (.xlsx)'),new File(['xlsx'],'cases.xlsx'));
 await screen.findByText('Workbook validated');
 await user.click(screen.getByRole('button',{name:'Back'}));
 await user.click(screen.getByRole('button',{name:'Review datasets'}));
 expect(screen.getByText('Workbook validated')).toBeTruthy();
 await user.click(screen.getByRole('button',{name:'Run evaluation'}));
 await waitFor(()=>expect(bodies).toHaveLength(1));
 expect(bodies[0]!.datasets).toEqual([{dataset_id:'ds-guardrail',dataset_version:1,upload_id:'upload-workbook'}]);
 expect(bodies[0]).not.toHaveProperty('snapshot');
 expect(bodies[0]).not.toHaveProperty('content_policy');
 expect(bodies[0]).not.toHaveProperty("resources");
 expect(bodies[0]!.config_revision).toBe('1:1');
});
it('validation errors block execution and remain visible',async()=>{
 const bodies=network(false),user=userEvent.setup();render(<TriggerTargetDialog targetId="guardrail-privacy" onClose={()=>{}} />);
 await screen.findByLabelText('Case concurrency');
 await user.click(screen.getByRole('button',{name:'Review datasets'}));
 await user.click(screen.getByText('Upload Excel',{exact:true}));
 await user.upload(screen.getByLabelText('Upload benchmark workbook (.xlsx)'),new File(['bad'],'cases.xlsx'));
 expect((await screen.findByRole('alert')).textContent).toContain('Missing tabs: Guardrail');
 expect((screen.getByRole('button',{name:'Run evaluation'}) as HTMLButtonElement).disabled).toBe(true);
 expect(bodies).toHaveLength(0);
});

it('keeps published rows available and shows only one workbook input',async()=>{
 network(true,'published');
 const user=userEvent.setup();
 render(<TriggerTargetDialog targetId="guardrail-privacy" onClose={()=>{}} />);
 await screen.findByLabelText('Case concurrency');
 await user.click(screen.getByRole('button',{name:'Review datasets'}));
 expect(screen.getByRole('button',{name:'Run evaluation'})).toHaveProperty('disabled',false);
 expect(screen.getByText(/Required: messages/)).toBeTruthy();
 expect(screen.queryByRole('button',{name:/Upload CSV or Excel/})).toBeNull();
 await user.click(screen.getByText('Upload Excel',{exact:true}));
 expect(screen.getAllByLabelText('Upload benchmark workbook (.xlsx)')).toHaveLength(1);
});
