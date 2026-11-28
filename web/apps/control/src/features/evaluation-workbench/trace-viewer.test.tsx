/** @vitest-environment jsdom */
import {cleanup,render,screen,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach,it,expect,vi} from 'vitest';
import {TraceViewer} from './trace-viewer';
vi.mock('@/hooks/use-project',()=>({useCurrentProjectId:()=> 'individual'}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('shows a real span tree and reveals Guardrail request/response and cost',async()=>{
 const base={traceId:'trace1',startTimeUnixNano:'1000000000',endTimeUnixNano:'1100000000'};
 const items=[{id:'root',sample_id:'sample-1',data:{span:{...base,spanId:'root',name:'evaluation.request'}}},{id:'child',data:{span:{...base,spanId:'child',parentSpanId:'root',name:'guardrail.scan',attributes:[{key:'evaluation.input',value:{stringValue:'{"input":"Example request"}'}},{key:'evaluation.output',value:{stringValue:'{"outcome":"blocked"}'}},{key:'evaluation.cost.amount',value:{doubleValue:.001}},{key:'evaluation.cost.source',value:{stringValue:'mock'}}]}}}];
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>Response.json(url.includes('/traces/groups')?{items:[{trace_id:'trace1',sample_id:'sample-1',span_count:2}],next_cursor:null}:{items})));
 render(<TraceViewer evaluationId="exp-1" running={false}/>);
 await userEvent.click(await screen.findByRole('button',{name:'guardrail.scan',exact:true}));
 expect(screen.getAllByText(/Example request/).length).toBeGreaterThan(0);
 expect(screen.getAllByText(/blocked/).length).toBeGreaterThan(0);
 expect(screen.getByText('0.001 USD (mock)')).toBeTruthy();
 await userEvent.click(screen.getByRole('button',{name:'Collapse evaluation.request'}));
 expect(screen.queryByRole('button',{name:'guardrail.scan',exact:true})).toBeNull();
});
it('does not invent spans from legacy sample summaries',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({items:[],next_cursor:null})));
 render(<TraceViewer evaluationId="exp-old" running={false}/>);
 expect(await screen.findByText(/No OpenTelemetry spans were recorded/)).toBeTruthy();
});
it('searches trace groups without downloading every span',async()=>{
 const fetcher=vi.fn(async(url:string)=>Response.json(url.includes('/traces/groups')?{items:[{trace_id:'trace-2',sample_id:'sample-2',span_count:1}],next_cursor:null}:{items:[{id:'span',data:{span:{traceId:'trace-2',spanId:'span',name:'evaluation.request',startTimeUnixNano:'1000000000',endTimeUnixNano:'1100000000'}}}]}));
 vi.stubGlobal('fetch',fetcher);
 render(<TraceViewer evaluationId="exp-2" running={false}/>);
 await screen.findByRole('button',{name:'evaluation.request',exact:true});
 expect(screen.queryByText('sample-2')).toBeNull();
 await userEvent.click(screen.getByRole('textbox',{name:'Search request traces'}));
 await screen.findByText('sample-2');
 await userEvent.type(screen.getByRole('textbox',{name:'Search request traces'}),'sample-2');
 await waitFor(()=>expect(fetcher.mock.calls.some(([url])=>url.includes('search=sample-2'))).toBe(true));
 await userEvent.click(await screen.findByText('sample-2'));
 expect(screen.queryByText('sample-2')).toBeNull();
 expect(screen.queryByText(/spans ·/)).toBeNull();
 expect(fetcher.mock.calls.every(([url])=>!url.includes('offset='))).toBe(true);
});
