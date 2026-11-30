import {beforeEach,afterEach,it,expect,vi} from 'vitest';
const mocks=vi.hoisted(()=>({resolve:vi.fn(),fetch:vi.fn()}));
vi.mock('nitro',()=>({defineHandler:(fn:unknown)=>fn}));
vi.mock('../projects/project-service',()=>({ProjectService:class {resolve=mocks.resolve;}}));
import handler from '../routes/api/v1/projects/[projectId]/evaluation-execution/[...path]';
const chat='chat-'+'a'.repeat(32);
const invoke=handler as unknown as (event:{req:Request;context:{params:{path:string}}})=>Promise<Response>;
function request(path:string,method='GET',origin='http://localhost'){
 return invoke({req:new Request('http://localhost/api/proxy'+(path.includes('?')?'?offset=100':''),{
  method,headers:{Origin:origin,'Content-Type':'application/json'},
  ...(method==='POST'?{body:'{"message":"hello"}'}:{})}),context:{params:{path:path.split('?')[0]!}}});
}
beforeEach(()=>{vi.stubEnv('EVAL_TRIGGER_TOKEN','backend-secret');mocks.resolve.mockResolvedValue({projectId:'p'});mocks.fetch.mockReset();mocks.fetch.mockImplementation(async()=>Response.json({items:[]}));vi.stubGlobal('fetch',mocks.fetch);});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
it('forwards chat history and trace reads with server project credentials',async()=>{
 for(const path of ['targets/agent/debug/conversations?offset=100',`targets/agent/debug/conversations/${chat}`,`targets/agent/debug/conversations/${chat}/turns/${'b'.repeat(32)}`]){
  expect((await request(path)).status).toBe(200);
 }
 expect(mocks.fetch.mock.calls[0]?.[0]).toContain('?offset=100');
 expect(mocks.fetch.mock.calls[0]?.[1].headers).toMatchObject({'X-Project-ID':'p',Authorization:'Bearer backend-secret'});
});
it('allows chat creation and long running sends through the proxy',async()=>{
 const timeout=vi.spyOn(AbortSignal,'timeout');
 expect((await request('targets/agent/debug/conversations','POST')).status).toBe(200);
 expect((await request(`targets/agent/debug/conversations/${chat}/messages`,'POST')).status).toBe(200);
 expect(timeout).toHaveBeenLastCalledWith(330000);timeout.mockRestore();
});
it('allows owned instance deletion but rejects arbitrary destructive paths',async()=>{
 expect((await request('targets/agent/instance','DELETE')).status).toBe(200);
 expect((await request('targets/agent','DELETE')).status).toBe(404);
 expect((await request(`targets/agent/debug/conversations/${chat}`,'DELETE')).status).toBe(404);
});
it('rejects foreign origins and failed project authorization',async()=>{
 expect((await request('targets/agent/debug/conversations','POST','https://foreign.test')).status).toBe(403);
 mocks.resolve.mockRejectedValueOnce(new Error('forbidden'));
 expect((await request('targets/agent/debug/conversations')).status).toBe(403);
 expect(mocks.fetch).not.toHaveBeenCalled();
});
