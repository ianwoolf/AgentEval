/** @vitest-environment jsdom */
import {render,screen,cleanup,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {TargetsPage} from './targets-page';
const mock=vi.hoisted(()=>({api:vi.fn(),pages:vi.fn(),setState:vi.fn()}));
vi.mock('./remote',()=>({executionApi:mock.api,executionPages:mock.pages}));
vi.mock('./provider',()=>({useWorkbench:()=>({setState:mock.setState})}));
vi.mock('@/hooks/use-project',()=>({useCurrentProjectId:()=> 'individual'}));
const target={id:'agent',name:'Refund Agent',version:3,kind:'AGENT',protocol:'http',agent_config:{runtime:'codex',agent_id:'refund',agent_version:'2.0.0',model_id:'glm-dev',prompt_id:'p',prompt_version:'1.0.0',prompt:'Read orders.',files:{},output_schema:null,timeout_seconds:150}};
beforeEach(()=>{mock.api.mockReset();mock.pages.mockResolvedValue([target]);mock.api.mockImplementation(async(_p,path,init)=>path.includes('/debug/conversations')?{items:[],total:0}:path==='agent-runtime-profiles'?{items:[{model_id:'glm-dev',model:'glm-4.7'}]}:path.endsWith('/versions')?{items:[target]}:path.endsWith('/logs')?{logs:''}:init?.method==='POST'?{status:'Starting',version:3}:{status:'Stopped',version:null});});
afterEach(cleanup);
it('starts the pinned Agent without dataset or evaluator settings',async()=>{
 const user=userEvent.setup();render(<TargetsPage/>);
 await user.click(await screen.findByRole('button',{name:/Refund Agent/}));
 await user.click(screen.getByRole('tab',{name:'Runtime & debug'}));
 await waitFor(()=>expect(screen.getByRole('button',{name:'Start agent'})).toHaveProperty('disabled',false));
 await user.click(screen.getByRole('button',{name:'Start agent'}));
 expect(mock.api).toHaveBeenCalledWith('individual','targets/agent/instance',expect.objectContaining({method:'POST',body:'{"version":3}'}));
 expect(screen.queryByLabelText(/Dataset/)).toBeNull();
});
it('shows versioned configuration separately from debug controls',async()=>{
 const user=userEvent.setup();render(<TargetsPage/>);
 await user.click(await screen.findByRole('button',{name:/Refund Agent/}));
 expect(screen.getByLabelText('Agent ID')).toHaveProperty('value','refund');
 expect(screen.getByLabelText('Agent version')).toHaveProperty('value','2.0.0');
 expect(screen.queryByRole('button',{name:'Start agent'})).toBeNull();
 await user.click(screen.getByRole('tab',{name:'Versions'}));
 expect(await screen.findByText(/Target v3 · refund @ 2.0.0/)).toBeTruthy();
});
