/** @vitest-environment jsdom */
import {render,screen,cleanup,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {AgentDebugChat} from './agent-debug-chat';
const api=vi.hoisted(()=>vi.fn());
vi.mock('./remote',()=>({executionApi:api}));
const summary={id:'chat-test',name:'Refund conversation',created_at:'2026-11-30',target_version:3};
const turn={id:'turn1',trace_id:'trace123',message:'ORD-101',answer:'Pending',status:'completed',created_at:'2026-11-30',deadline:'2026-11-30'};
const chat={id:summary.id,name:summary.name,data:{target_version:3,turns:[turn]}};
beforeEach(()=>{api.mockReset();api.mockImplementation(async(_p,path,init)=>{
 if(path.endsWith('/turns/turn1'))return {data:{trace_id:'trace123',result:{tools_called:[{name:'shell'}]},telemetry:{requests:[{status_code:200,duration_ms:42,request:{body:{model:'glm'}},response:{body:'done'}}],events:[]}}};
 if(path.endsWith('/messages'))return {...chat,data:{...chat.data,turns:[turn,{...turn,id:'turn2',message:JSON.parse(init.body).message,answer:'Still pending'}]}};
 if(path.endsWith('/chat-test'))return chat;
 return {items:[summary],total:1};
});});
afterEach(cleanup);
it('reloads server history, continues a chat and inspects real request evidence',async()=>{
 const user=userEvent.setup();render(<AgentDebugChat project="p" targetId="agent" version={3} ready/>);
 expect(await screen.findByText('Pending')).toBeTruthy();
 await user.type(screen.getByRole('textbox',{name:'Message'}),'What does that mean?');
 await user.click(screen.getByRole('button',{name:'Send message'}));
 expect(await screen.findByText('Still pending')).toBeTruthy();
 expect(api).toHaveBeenCalledWith('p','targets/agent/debug/conversations/chat-test/messages',expect.objectContaining({body:'{"message":"What does that mean?"}'}));
 await user.click(screen.getAllByRole('button',{name:'Inspect trace'})[0]!);
 expect(await screen.findByText('LLM request 1 · HTTP 200 · 42 ms')).toBeTruthy();
 expect(screen.getByText('Tool calls (1)')).toBeTruthy();
});
it('keeps old version history readable but blocks sending',async()=>{
 const user=userEvent.setup();render(<AgentDebugChat project="p" targetId="agent" version={4} ready/>);
 expect(await screen.findByText('Pending')).toBeTruthy();
 await user.type(screen.getByRole('textbox',{name:'Message'}),'hello');
 expect(screen.getByRole('button',{name:'Send message'})).toHaveProperty('disabled',true);
 await user.click(screen.getByRole('button',{name:'New chat'}));
 await waitFor(()=>expect(screen.queryByText('Pending')).toBeNull());
});
