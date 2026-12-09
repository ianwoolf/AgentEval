import type {SampleResult} from './contracts';
import type {ReactNode} from 'react';
import {JsonPreview} from './ui';

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function objects(value: unknown) {
  return Array.isArray(value) ? value.map(object) : [];
}

function text(value: unknown) {
  return typeof value === 'string' ? value : undefined;
}

function number(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

const count = (value?: number) => value?.toLocaleString() ?? '—';
const duration = (value?: number | null) => value == null ? '—' : `${Math.round(value).toLocaleString()} ms`;
const toolDuration = (value: number) => `${value.toLocaleString(undefined, {maximumFractionDigits: 3})} ms`;

export function agentEvidence(sample: SampleResult) {
  const {output} = sample;
  const actual = output.actual_output ?? (Object.keys(output).length ? output : undefined);
  const trajectory = objects(output.trajectory);
  const requests = trajectory.filter(event => event.event === 'llm.request');
  const tools = objects(output.tools_called);
  const configuration = trajectory.find(event => event.event === 'model.configuration');
  const usage = trajectory.filter(event => event.event === 'turn.completed').map(event => object(event.usage));
  function sum(key: string) {
    const values = usage.map(item => number(item[key])).filter((value): value is number => value !== undefined);
    return values.length ? values.reduce((total, value) => total + value, 0) : undefined;
  }
  return {actual, answer: text(actual) ?? text(object(actual).answer), resultStatus: text(object(actual).status),
    requests, tools, trajectory, model: text(configuration?.requested_model),
    inputTokens: sum('input_tokens'), outputTokens: sum('output_tokens'), cachedTokens: sum('cached_input_tokens'),
    reasoningTokens: sum('reasoning_output_tokens')};
}

function ToolCalls({tools}: {tools: Record<string, unknown>[]}) {
  return <section aria-label="Tool calls" className="space-y-2">
    <h3 className="font-medium">Tool calls{tools.length ? ` (${tools.length})` : ''}</h3>
    {!tools.length && <p className="text-sm text-muted-foreground">No tool calls were recorded for this sample.</p>}
    {tools.map((tool, index) => {
      const name = text(tool.name) ?? text(object(tool.tool).id) ?? 'Tool';
      const command = text(object(tool.arguments).command);
      const exit = number(object(tool.result).exit_code);
      const elapsed = number(tool.duration_ms);
      return <details key={index} className="rounded-lg border p-3">
        <summary className="cursor-pointer text-sm font-medium">{name} · {text(tool.status) ?? 'status unavailable'}{exit !== undefined && ` · exit ${exit}`}{elapsed !== undefined && ` · ${toolDuration(elapsed)}`}</summary>
        {command && <pre className="mt-2 whitespace-pre-wrap break-all text-xs">{command}</pre>}
        {tool.arguments !== undefined && !command && <><p className="mt-2 text-xs font-medium">Arguments</p><JsonPreview value={tool.arguments}/></>}
        {tool.result !== undefined && <><p className="mt-2 text-xs font-medium">Result</p><JsonPreview value={object(tool.result).output ?? tool.result}/></>}
        {text(tool.call_id) && <p className="mt-2 break-all font-mono text-xs text-muted-foreground">Call ID {text(tool.call_id)}</p>}
        {text(tool.span_id) && <p className="break-all font-mono text-xs text-muted-foreground">Trace {text(tool.trace_id)} · Span {text(tool.span_id)}{text(tool.parent_span_id) && ` · Parent ${text(tool.parent_span_id)}`}</p>}
        <p className="mt-1 text-xs text-muted-foreground">{elapsed === undefined ? 'Tool duration unavailable' : 'Measured between receipt of CLI events'}</p>
      </details>;
    })}
  </section>;
}

export function AgentSampleTrace({sample}: {sample: SampleResult}) {
  const {requests, tools, trajectory} = agentEvidence(sample);
  return <div className="space-y-4">
    <section aria-label="LLM requests" className="space-y-2">
      <h3 className="font-medium">LLM requests{requests.length ? ` (${requests.length})` : ''}</h3>
      {!requests.length && <p className="text-sm text-muted-foreground">No model request details were recorded for this sample.</p>}
      {requests.map((request, index) => {
        const input = object(request.request), output = object(request.response);
        const model = text(object(input.body).model);
        return <details key={text(request.span_id) ?? index} className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-medium">LLM request {index + 1}{model && ` · ${model}`} · {number(request.status_code) === undefined ? 'HTTP status unavailable' : `HTTP ${request.status_code}`} · {duration(number(request.duration_ms))}</summary>
          <dl className="my-2 grid gap-1 break-all text-xs text-muted-foreground">
            {number(request.started_at_unix_ms) !== undefined && <div><dt className="inline font-medium">Started </dt><dd className="inline">{new Date(number(request.started_at_unix_ms)!).toISOString()}</dd></div>}
            {(['url','trace_id','span_id','provider_request_id','error'] as const).map(key => text(request[key]) && <div key={key}><dt className="inline font-medium">{key.replaceAll('_',' ')} </dt><dd className="inline">{text(request[key])}</dd></div>)}
          </dl>
          {input.body !== undefined && <details><summary className="cursor-pointer text-sm">Request body{input.truncated === true && ' (truncated)'}</summary><JsonPreview value={input.body}/></details>}
          {output.body !== undefined && <details><summary className="cursor-pointer text-sm">Provider response{output.truncated === true && ' (truncated)'}</summary><JsonPreview value={output.body}/></details>}
        </details>;
      })}
    </section>
    <ToolCalls tools={tools}/>
    {trajectory.length > 0 && <details><summary className="cursor-pointer text-sm font-medium">Raw Agent trajectory</summary><JsonPreview value={trajectory}/></details>}
  </div>;
}

export function AgentSampleDetails({sample, scoring, showTrace = true}: {sample: SampleResult; scoring?: ReactNode; showTrace?: boolean}) {
  const evidence = agentEvidence(sample);
  const answer = evidence.answer;
  const prompt = text(sample.input.prompt) ?? text(sample.input.message) ?? text(sample.input.question);
  const stats = [
    ['Model', evidence.model ?? '—'], ['Agent time', duration(sample.modelLatencyMs)],
    ['Input tokens', count(evidence.inputTokens)], ['Output tokens', count(evidence.outputTokens)],
    ['Cached input', count(evidence.cachedTokens)], ['Reasoning tokens', count(evidence.reasoningTokens)],
    ['Cost', sample.costUsd > 0 ? `${sample.costUsd.toLocaleString(undefined,{maximumSignificantDigits: 6})} USD` : 'Not reported'],
  ];
  return <div className="space-y-5">
    <section className="space-y-2"><h3 className="font-medium">Input</h3>{prompt !== undefined ? <p className="whitespace-pre-wrap break-words text-sm">{prompt}</p> : <JsonPreview value={sample.input}/>}</section>
    <section className="space-y-2 rounded-lg border p-3"><h3 className="font-medium">Answer</h3>
      {answer !== undefined ? <p className="whitespace-pre-wrap break-words text-sm">{answer}</p> : evidence.actual === undefined ? <p className="text-sm text-muted-foreground">No answer was recorded.</p> : <JsonPreview value={evidence.actual}/>}
      {evidence.resultStatus && <p className="text-xs text-muted-foreground">Returned status {evidence.resultStatus}{typeof sample.reference.status === 'string' && ` · Expected ${sample.reference.status}`}</p>}
    </section>
    {scoring}
    <section className="space-y-2"><h3 className="font-medium">Usage</h3>
      <dl className="grid grid-cols-2 gap-3 rounded-lg border p-3 sm:grid-cols-3">{stats.map(([label,value]) => <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-sm font-medium tabular-nums">{value}</dd></div>)}</dl>
    </section>
    {showTrace && <AgentSampleTrace sample={sample}/>}
    <details><summary className="cursor-pointer text-sm font-medium">Raw input, output and reference</summary><JsonPreview value={{input:sample.input, output:sample.output, reference:sample.reference}}/></details>
  </div>;
}
