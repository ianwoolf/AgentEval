import {agentEvidence} from './agent-sample';
import type {SampleResult, Score} from './contracts';
import {JsonPreview, Pill, Table} from './ui';

export type EvaluatorBinding = {
  id: string; name: string; aspect: string; version: string|null; dataset_id: string;
  dataset_version?: number; provenance: string; definition: unknown; execution?: unknown; threshold?: number;
};

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value==='object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const rows = (value: unknown) => Array.isArray(value) ? value.map(object) : [];
const text = (value: unknown) => typeof value==='string' ? value : undefined;
const numeric = (value: unknown) => typeof value==='number' && Number.isFinite(value) ? value : undefined;
const decimal = (value: number|undefined) => value===undefined ? '—' : value.toFixed(2);
const valueAt = (root: unknown, path: string) => path.split('.').reduce<unknown>((value,key) => {
  const record=object(value);
  return Object.hasOwn(record,key) ? record[key] : undefined;
},root);
const asText = (value: unknown) => value===undefined ? 'Unavailable' : JSON.stringify(value);

function scoringConfig(binding?: EvaluatorBinding) {
  const definition=object(binding?.definition);
  const snapshot=object(binding?.execution);
  const execution=object(snapshot.execution ?? definition.execution);
  const threshold=numeric(binding?.threshold ?? snapshot.threshold ?? definition.threshold);
  return {execution,threshold,criteria:object(definition.criteria)};
}

export function evaluatorMethod(binding?: EvaluatorBinding, score?: Score) {
  const {execution}=scoringConfig(binding);
  const mode=score?.decision?.mode ?? execution.eval_mode;
  if (mode==='system_one') return 'System One · decision model';
  if (mode==='hybrid') return 'Hybrid · LLM + decision model';
  switch (execution.engine) {
    case 'rule': return 'Deterministic rule';
    case 'decision': return 'Decision questions';
    case 'llm_judge': return 'LLM judge';
    case 'git': return 'Git script';
    default: return score?.decision ? 'Decision model' : undefined;
  }
}

export function EvaluatorConfiguration({binding}: {binding: EvaluatorBinding}) {
  const {execution,threshold,criteria}=scoringConfig(binding);
  const mode=execution.eval_mode;
  const hasConfiguration=Object.keys(execution).length>0 || Object.keys(criteria).length>0;
  return <details className="rounded-md border px-3 py-2">
    <summary className="cursor-pointer text-sm font-medium">{binding.name} {binding.version!=null && `· v${binding.version}`}</summary>
    <div className="mt-2 space-y-2">
      <p className="break-all font-mono text-xs text-muted-foreground">{binding.id}</p>
      <EvaluatorMethod binding={binding}/>
      {mode==='hybrid' && <p className="text-xs">Scores statements extracted from the Agent answer against the user request.</p>}
      {mode==='system_one' && <p className="text-xs">Scores the full Agent answer to the user request through weighted decision questions.</p>}
      {hasConfiguration ? <JsonPreview value={{...(threshold!==undefined && {threshold}), criteria, execution}}/>
        : <p className="text-xs text-muted-foreground">No evaluator configuration was recorded.</p>}
    </div>
  </details>;
}

export function EvaluatorMethod({binding}: {binding: EvaluatorBinding}) {
  const {criteria,threshold}=scoringConfig(binding);
  return <div className="max-w-sm space-y-1 text-xs">
    <p>{evaluatorMethod(binding) ?? 'Method unavailable'}{threshold!==undefined && ` · Pass ≥ ${decimal(threshold)}`}</p>
    {!!criteria.expectation && <p className="text-muted-foreground">{text(criteria.expectation)}</p>}
  </div>;
}

function RuleEvidence({sample, execution}: {sample:SampleResult;execution:Record<string,unknown>}) {
  const actualPath=text(execution.actual);
  if (!actualPath) return null;
  const expectedPath=text(execution.expected_path);
  const envelope={...sample.output,input:sample.input,actual_output:agentEvidence(sample).actual,expected_output:sample.reference};
  return <dl className="grid gap-2 rounded-md bg-muted/30 p-3 text-xs sm:grid-cols-2">
    <div><dt className="font-medium">Observed value</dt><dd className="break-words font-mono">{asText(valueAt(envelope,actualPath))}</dd><dd className="break-all text-muted-foreground">{actualPath}</dd></div>
    <div><dt className="font-medium">Expected value</dt><dd className="break-words font-mono">{asText(expectedPath ? valueAt(envelope,expectedPath) : execution.literal)}</dd>
      <dd className="break-all text-muted-foreground">{expectedPath ?? text(execution.operator)?.replaceAll('_',' ')}</dd></div>
  </dl>;
}

const historicalQuestions: Record<string, {text: string; weight: number}> = {
  q_0:{text:'Are all statements relevant to the user’s request?',weight:2},
  q_1:{text:'Does the reply directly answer the user’s request?',weight:1},
  q_2:{text:'How much of the reply is relevant?',weight:1},
};

function RelevanceInputs({sample}: {sample: SampleResult}) {
  const prompt=text(sample.input.message) ?? text(sample.input.prompt) ?? text(sample.input.input) ?? JSON.stringify(sample.input);
  const answer=agentEvidence(sample).actual;
  return <details className="rounded-md border px-3 py-2">
    <summary className="cursor-pointer text-sm font-medium">Case passed to Answer Relevancy</summary>
    <dl className="mt-2 grid gap-3 text-sm sm:grid-cols-2">
      <div><dt className="font-medium">User request</dt><dd className="whitespace-pre-wrap break-words">{prompt}</dd></div>
      <div><dt className="font-medium">Agent answer</dt><dd className="whitespace-pre-wrap break-words">{text(answer)??'Answer text unavailable'}</dd></div>
    </dl>
  </details>;
}

function DecisionEvidence({decision, sample}: {decision: NonNullable<Score['decision']>;sample:SampleResult}) {
  const calls=rows(decision.decisions);
  const probabilities=Object.assign({},...calls.map(call=>object(call.nouls)));
  const statementRows=rows(decision.statements);
  const isHybrid=decision.mode==='hybrid';
  const confidence=numeric(decision.confidence);
  const combined=Object.assign({},...calls.flatMap(call=>[object(call.nouls),object(call.scores)])) as Record<string,unknown>;
  const relevant=statementRows.filter(row=>row.verdict==='yes'||row.verdict==='borderline').length;
  return <div className="space-y-3">
    <div className="space-y-1 rounded-md bg-muted/35 p-3 text-sm">
      <p className="font-medium">{isHybrid?'What gets scored · Each extracted statement':'What gets scored · The full Agent answer'}</p>
      <p>{isHybrid
        ? 'An LLM extracts statements from the answer. The decision step judges whether each statement is relevant to the user request.'
        : 'The decision step receives the user request and full answer together and returns one value per relevance question.'}</p>
      <p className="text-xs text-muted-foreground">{isHybrid
        ? 'Score = (relevant + borderline statements) ÷ all extracted statements.'
        : 'Score = sum of normalized question values × weights ÷ sum of applicable weights.'}</p>
    </div>
    <p className="text-xs text-muted-foreground">
      {[
        text(decision.decision_provider) && `Decision model ${text(decision.decision_provider)}`,
        text(decision.llm) && `LLM ${text(decision.llm)}`,
        confidence!==undefined && `Confidence ${decimal(confidence)}`,
      ].filter(Boolean).join(' · ')}
    </p>
    {text(decision.decision_provider)?.startsWith('decision-mock-v1/refund-relevance') &&
      <p className="text-xs text-muted-foreground">Refund demo mock uses keyword matching on {isHybrid?'each extracted statement':'the full Agent answer'} and returns synthetic probabilities.</p>}
    {text(decision.fallback_reason) && <p className="text-xs text-muted-foreground">Fallback recorded · {text(decision.fallback_reason)}</p>}
    <RelevanceInputs sample={sample}/>
    {isHybrid && statementRows.length>0 ? <div className="space-y-2">
      <p className="text-sm font-medium">{relevant}/{statementRows.length} statements counted as relevant</p>
      <Table><thead><tr><th>Extracted statement</th><th>Verdict</th><th>P(yes)</th></tr></thead><tbody>
        {statementRows.map((row,index)=><tr key={index}><td className="whitespace-normal">{text(row.text)}</td>
          <td>{row.verdict==='yes'?'Relevant':row.verdict==='no'?'Irrelevant':row.verdict==='borderline'?'Borderline · counted':text(row.verdict)??'—'}</td>
          <td>{decimal(numeric(object(probabilities[`statement_${index}`]).probability))}</td></tr>)}
      </tbody></Table>
    </div> : Object.keys(combined).length>0 && <div className="space-y-2">
      {isHybrid && <p className="text-xs text-muted-foreground">This run recorded verdict probabilities. Extracted statement text is available on newer runs.</p>}
      <Table><thead><tr><th>{isHybrid?'Statement':'Decision question'}</th><th>{isHybrid?'P(yes)':'Question result (0–1)'}</th>{!isHybrid&&<><th>Weight</th><th>Weighted points</th></>}</tr></thead><tbody>
        {Object.entries(combined).map(([id,raw])=>{
          const entry=object(raw);
          const question=object(object(decision.questions)[id] ?? (decision.metric==='AnswerRelevancyMetric' ? historicalQuestions[id] : undefined));
          const max=Math.max(0,...Object.keys(object(entry.probabilities)).map(Number).filter(Number.isFinite));
          const level=numeric(entry.score);
          const result=numeric(entry.probability) ?? (level!==undefined&&max>0?level/max:undefined);
          const weight=numeric(question.weight);
          return <tr key={id}><td className="whitespace-normal">{text(question.text) ?? id.replace(/^statement_(\d+)$/,(_,num)=>`Statement ${Number(num)+1}`)}</td>
            <td>{decimal(result)}</td>{!isHybrid&&<><td>{weight??'—'}</td><td>{decimal(result!==undefined&&weight!==undefined ? result*weight : undefined)}</td></>}</tr>;
        })}
      </tbody></Table>
    </div>}
  </div>;
}

function ConfiguredDecisionEvidence({decision,execution,sample}: {
  decision:NonNullable<Score['decision']>;execution:Record<string,unknown>;sample:SampleResult;
}) {
  const answers=Object.entries(object(decision.answers));
  if (!answers.length) return null;
  const questions=object(execution.questions);
  const inputs=Array.isArray(execution.inputs) ? execution.inputs.filter((key):key is string=>typeof key==='string') : [];
  const envelope={...sample.output,input:sample.input,actual_output:agentEvidence(sample).actual,expected_output:sample.reference};
  return <div className="space-y-2">
    {inputs.length>0 && <details className="rounded-md border px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium">What gets scored · {inputs.join(', ')}</summary>
      <JsonPreview value={Object.fromEntries(inputs.map(input=>[input,valueAt(envelope,input)??null]))}/>
    </details>}
    <Table><thead><tr><th>Decision question</th><th>Answer</th><th>Evidence fields</th><th>Weight</th></tr></thead><tbody>
    {answers.map(([id,raw])=>{
      const answer=object(raw), question=object(questions[id]);
      return <tr key={id}><td className="whitespace-normal">{text(question.instructions)??id}</td>
        <td>{text(answer.choice)??decimal(numeric(answer.noul??answer.score))}</td>
        <td className="whitespace-normal">{Array.isArray(answer.evidence_refs)?answer.evidence_refs.join(', '):'—'}</td>
        <td>{numeric(question.weight)??'—'}</td></tr>;
    })}
    </tbody></Table>
  </div>;
}

export function AgentEvaluationEvidence({sample, bindings}: {sample:SampleResult;bindings:EvaluatorBinding[]}) {
  return <section aria-label="Evaluation evidence" className="space-y-3">
    <h3 className="font-semibold">Evaluation evidence</h3>
    {!sample.scores.length && <p className="text-sm text-muted-foreground">No evaluator result was recorded for this sample.</p>}
    {sample.scores.map(score=>{
      const bound=bindings.filter(item=>item.id===score.scorerId &&
        (!sample.dataset_id || item.dataset_id===sample.dataset_id) &&
        (!sample.dataset_version || item.dataset_version===undefined || item.dataset_version===sample.dataset_version) &&
        (score.scorerVersion===undefined || item.version===String(score.scorerVersion)));
      const binding=bound.length===1?bound[0]:undefined;
      const {execution,threshold,criteria}=scoringConfig(binding);
      const version=score.scorerVersion??binding?.version;
      const decision=score.decision;
      const refund=decision?.metric==='AnswerRelevancyMetric' && (decision.mode==='hybrid'||decision.mode==='system_one');
      return <article key={score.scorerId} className="space-y-3 rounded-lg border p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><h4 className="font-medium">{binding?.name??score.scorerId}{version!=null && ` · v${version}`}</h4>
            <p className="text-xs text-muted-foreground">{evaluatorMethod(binding,score)??'Evaluator'}
              {score.source==='mock'&&' · Mock'}{threshold!==undefined&&` · Pass ≥ ${decimal(threshold)}`}</p></div>
          <div className="flex items-center gap-2"><strong className="tabular-nums">{decimal(score.value)}</strong><Pill tone={score.passed?'good':'neutral'}>{score.passed?'PASS':'FAIL'}</Pill></div>
        </div>
        {text(criteria.expectation) && <p className="text-sm">{text(criteria.expectation)}</p>}
        {execution.engine==='rule' && <RuleEvidence sample={sample} execution={execution}/>}
        {decision && (refund ? <DecisionEvidence decision={decision} sample={sample}/> : <ConfiguredDecisionEvidence decision={decision} execution={execution} sample={sample}/>)}
        {score.reason && <details open={!refund}><summary className="cursor-pointer text-sm font-medium">{decision?.mode==='hybrid'?'LLM-generated explanation':'Evaluator explanation'}</summary>
          <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{score.reason}</p></details>}
        {decision && <details><summary className="cursor-pointer text-xs">Raw decision evidence</summary><JsonPreview value={decision}/></details>}
      </article>;
    })}
  </section>;
}
