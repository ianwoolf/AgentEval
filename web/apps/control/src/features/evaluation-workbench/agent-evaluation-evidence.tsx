import {agentEvidence} from './agent-sample';
import {isRefundOrderRule} from './evaluator-evidence-fields';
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
  const orderCheck=object(valueAt(envelope,'final_state.order_check'));
  const isOrderCheck=isRefundOrderRule(execution);
  const receiptIds=Array.isArray(orderCheck.pending_refund_ids) ? orderCheck.pending_refund_ids.filter(id=>typeof id==='string') : [];
  return <div className="space-y-2">
    {isOrderCheck && <div className="rounded-md bg-muted/35 p-3 text-sm">
      <p className="font-medium">{orderCheck.verified_before_submission===true
        ? 'Order verified before the refund request'
        : orderCheck.verified_before_submission===false ? 'Order verification was not confirmed before the refund request'
        : 'Order verification evidence is unavailable'}</p>
      {receiptIds.length>0 && <p className="mt-1">Pending refund receipt{receiptIds.length>1?'s':''} · {receiptIds.join(', ')}</p>}
      <p className="mt-1 text-muted-foreground">The refund service checks the tool results and records the outcome. This rule checks that the outcome is true.</p>
    </div>}
    <details className="rounded-md border px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium">Rule inputs</summary>
      <dl className="mt-2 grid gap-2 rounded-md bg-muted/30 p-3 text-xs sm:grid-cols-2">
        <div><dt className="font-medium">Observed value</dt><dd className="break-words font-mono">{asText(valueAt(envelope,actualPath))}</dd><dd className="break-all text-muted-foreground">{actualPath}</dd></div>
        <div><dt className="font-medium">Expected value</dt><dd className="break-words font-mono">{asText(expectedPath ? valueAt(envelope,expectedPath) : execution.literal)}</dd>
          <dd className="break-all text-muted-foreground">{expectedPath ?? text(execution.operator)?.replaceAll('_',' ')}</dd></div>
      </dl>
    </details>
  </div>;
}

const relevanceQuestions: Record<string, {text: string; original: string; weight: number}> = {
  q_0:{text:'Is everything in the answer relevant?',
    original:'Every statement in `actual_output` is relevant to addressing `input`.',weight:2},
  q_1:{text:'Does the answer directly address what the user asked?',
    original:'`actual_output` directly addresses what `input` asks for, rather than a different or broader topic.',weight:1},
  q_2:{text:'How much of the answer is relevant?',
    original:'How much of `actual_output` is relevant to addressing `input`?',weight:1},
};

function RelevanceInputs({sample}: {sample: SampleResult}) {
  const prompt=text(sample.input.message) ?? text(sample.input.prompt) ?? text(sample.input.input) ?? JSON.stringify(sample.input);
  const answer=agentEvidence(sample).actual;
  return <details className="rounded-md border px-3 py-2">
    <summary className="cursor-pointer text-sm font-medium">Read the user request and Agent answer</summary>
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
  const questionRows=Object.entries(combined).map(([id,raw])=>{
    const entry=object(raw);
    const preset=!isHybrid ? relevanceQuestions[id] : undefined;
    const question=object(object(decision.questions)[id] ?? preset);
    const questionText=question.text===preset?.original ? preset?.text : text(question.text);
    const max=Math.max(0,...Object.keys(object(entry.probabilities)).map(Number).filter(Number.isFinite));
    const level=numeric(entry.score);
    const result=numeric(entry.probability) ?? (level!==undefined&&max>0?level/max:undefined);
    return {id, result, weight:numeric(question.weight), label:questionText
      ?? id.replace(/^statement_(\d+)$/,(_,num)=>`Statement ${Number(num)+1}`)};
  });
  const demo=text(decision.decision_provider)?.startsWith('decision-mock-v1/refund-relevance');
  const fallback=text(decision.fallback_reason);
  const weighted=questionRows.flatMap(({result,weight})=>
    result===undefined || weight===undefined ? [] : [{points:result*weight,weight}]);
  const totalWeight=weighted.reduce((sum,row)=>sum+row.weight,0);
  const totalPoints=weighted.reduce((sum,row)=>sum+row.points,0);
  return <div className="space-y-3">
    <div className="space-y-1 rounded-md bg-muted/35 p-3 text-sm">
      <p className="font-medium">{isHybrid?'How well each statement addresses the request':'How well the whole answer addresses the request'}</p>
      <p>{isHybrid
        ? 'An LLM breaks the answer into statements. Each statement is checked for relevance.'
        : 'DeepEval uses three preset questions about the user request and the full Agent answer.'}</p>
      {isHybrid && statementRows.length>0 && <p className="font-medium">{relevant} of {statementRows.length} statements counted as relevant</p>}
      {demo && <p className="text-muted-foreground">Demo scoring uses refund keywords and simulated probabilities.</p>}
      {fallback && <p className="text-muted-foreground">A fallback was recorded for this score.</p>}
    </div>
    <RelevanceInputs sample={sample}/>
    <details className="rounded-md border px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium">{isHybrid?'See each statement and its verdict':'See the questions and how the score is calculated'}</summary>
      <div className="mt-2 space-y-2">
        <p className="text-sm text-muted-foreground">{isHybrid
          ? 'The score is the share of statements marked relevant or borderline.'
          : 'Each question gets a value from 0 to 1. Multiply each value by its weight, add the results, then divide by the total weight.'}</p>
        <p className="text-xs text-muted-foreground">
          {[
            text(decision.decision_provider) && `Decision model ${text(decision.decision_provider)}`,
            text(decision.llm) && `LLM ${text(decision.llm)}`,
            confidence!==undefined && `Decision confidence ${decimal(confidence)}`,
          ].filter(Boolean).join(' · ')}
        </p>
        {fallback && <p className="text-xs text-muted-foreground">Fallback reason · {fallback}</p>}
        {isHybrid && statementRows.length>0 ? <div className="space-y-2">
          <Table><thead><tr><th>Extracted statement</th><th>Verdict</th><th>Relevance probability</th></tr></thead><tbody>
            {statementRows.map((row,index)=><tr key={index}><td className="whitespace-normal">{text(row.text)}</td>
              <td>{row.verdict==='yes'?'Relevant':row.verdict==='no'?'Irrelevant':row.verdict==='borderline'?'Borderline · counted':text(row.verdict)??'—'}</td>
              <td>{decimal(numeric(object(probabilities[`statement_${index}`]).probability))}</td></tr>)}
          </tbody></Table>
        </div> : questionRows.length>0 && <div className="space-y-2">
          {isHybrid && <p className="text-xs text-muted-foreground">This run recorded verdict probabilities. Extracted statement text is available on newer runs.</p>}
          <Table><thead><tr><th>{isHybrid?'Statement':'Question'}</th><th>{isHybrid?'Relevance probability':'Value (0–1)'}</th>{!isHybrid&&<><th>Weight</th><th>Value × weight</th></>}</tr></thead><tbody>
            {questionRows.map(({id,label,result,weight})=><tr key={id}><td className="whitespace-normal">{label}</td>
              <td>{decimal(result)}</td>{!isHybrid&&<><td>{weight??'—'}</td><td>{decimal(result!==undefined&&weight!==undefined ? result*weight : undefined)}</td></>}</tr>)}
          </tbody></Table>
          {!isHybrid && weighted.length===questionRows.length && totalWeight>0 &&
            <p className="text-sm font-medium">Total · {decimal(totalPoints)} ÷ {totalWeight} = {decimal(totalPoints/totalWeight)}</p>}
        </div>}
      </div>
    </details>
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
        <td>{answer.type==='choice' ? '—' : numeric(question.weight) ?? 1}</td></tr>;
    })}
    </tbody></Table>
  </div>;
}

function GeneratedDecisionEvidence({items}: {items: Record<string, unknown>[]}) {
  const passed=items.filter(item=>item.value===1).length;
  return <div className="space-y-2">
    <p className="rounded-md bg-muted/35 p-3 text-sm">{passed} of {items.length} generated questions passed the mock check.</p>
    <details className="rounded-md border px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium">See the generated questions and evidence</summary>
      <Table><thead><tr><th>Question</th><th>Extracted evidence</th><th>Mock result</th></tr></thead>
        <tbody>{items.map((item,index)=><tr key={index}>
          <td className="whitespace-normal">{text(item.question)}</td>
          <td className="whitespace-normal">{text(item.evidence)}</td>
          <td>{item.value===1?'Passed':'Failed'}</td>
        </tr>)}</tbody>
      </Table>
    </details>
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
      const generated=decision?.mode==='hybrid' ? rows(decision.items) : [];
      const refund=decision?.metric==='AnswerRelevancyMetric' && (decision.mode==='hybrid'||decision.mode==='system_one');
      return <article key={score.scorerId} className="space-y-3 rounded-lg border p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><h4 className="font-medium">{binding?.name??score.scorerId}{version!=null && ` · v${version}`}</h4>
            <p className="text-xs text-muted-foreground">{evaluatorMethod(binding,score)??'Evaluator'}
              {score.source==='mock'&&' · Mock'}{threshold!==undefined&&` · Pass ≥ ${decimal(threshold)}`}</p></div>
          <div className="flex items-center gap-2"><strong className="tabular-nums">{decimal(score.value)} / 1</strong><Pill tone={score.passed?'good':'neutral'}>{score.passed?'Passed':'Failed'}</Pill></div>
        </div>
        {text(criteria.expectation) && <p className="text-sm">{text(criteria.expectation)}</p>}
        {execution.engine==='rule' && <RuleEvidence sample={sample} execution={execution}/>}
        {generated.length>0 ? <GeneratedDecisionEvidence items={generated}/>
          : decision && (refund ? <DecisionEvidence decision={decision} sample={sample}/>
            : <ConfiguredDecisionEvidence decision={decision} execution={execution} sample={sample}/>)}
        {score.reason && <details open={!refund}><summary className="cursor-pointer text-sm font-medium">{decision?.mode==='hybrid'?'LLM-generated explanation':'Evaluator explanation'}</summary>
          <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{score.reason}</p></details>}
        {decision && <details><summary className="cursor-pointer text-xs">Technical details (JSON)</summary><JsonPreview value={decision}/></details>}
      </article>;
    })}
  </section>;
}
