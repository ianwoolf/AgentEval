import {useEffect, useState} from 'react';
import {AgentEvaluationEvidence, type EvaluatorBinding} from './agent-evaluation-evidence';
import type {SampleResult, Score} from './contracts';
import {executionApi} from './remote';
import {Button, Field, Modal, Select} from './ui';

const pageSize = 100;

function matchesEvaluator(score: Score, binding: EvaluatorBinding) {
  return score.scorerId===binding.id &&
    (binding.version==null || score.scorerVersion==null || String(score.scorerVersion)===String(binding.version));
}

export function EvaluatorEvidenceDialog({binding, benchmarkName, projectId, samplesPath, onClose, trigger}: {
  binding: EvaluatorBinding;
  benchmarkName: string;
  projectId: string;
  samplesPath: string;
  onClose(): void;
  trigger: HTMLButtonElement;
}) {
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{items:SampleResult[];total:number}>();
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  useEffect(()=>{
    const controller = new AbortController();
    const query = new URLSearchParams({dataset_id:binding.dataset_id, offset:String(page*pageSize), limit:String(pageSize)});
    executionApi<{items:SampleResult[];total:number}>(projectId, `${samplesPath}?${query}`, {signal:controller.signal})
      .then(data=>{if (!controller.signal.aborted) setResult(data);})
      .catch((error: Error)=>{if (!controller.signal.aborted) setError(error.message);});
    return ()=>controller.abort();
  },[binding.dataset_id, page, projectId, retry, samplesPath]);

  const samples = (result?.items??[])
    .filter(sample=>(sample.dataset_id==null || sample.dataset_id===binding.dataset_id) &&
      (binding.dataset_version==null || sample.dataset_version==null || binding.dataset_version===sample.dataset_version))
    .map(sample=>({...sample, scores:sample.scores.filter(score=>matchesEvaluator(score,binding))}));
  const sample = samples.find(item=>item.id===selectedId) ?? samples.find(item=>item.scores.length) ?? samples[0];
  const pageCount = Math.ceil((result?.total??0)/pageSize);

  function changePage(nextPage: number) {
    setSelectedId('');
    setError('');
    setResult(undefined);
    setPage(nextPage);
  }

  return <Modal title={`Evidence · ${binding.name}`}
    description={`${benchmarkName}${binding.dataset_version==null?'':` · Benchmark v${binding.dataset_version}`}${binding.version==null?'':` · Evaluator v${binding.version}`}`}
    onClose={onClose}
    onCloseAutoFocus={event=>{
      if (trigger.isConnected) {
        event.preventDefault();
        trigger.focus({preventScroll:true});
      }
    }}>
    {error ? <p role="alert" className="text-sm text-destructive">{error} <Button variant="outline" onClick={()=>{setError('');setRetry(value=>value+1);}}>Retry</Button></p>
      : !result && <p role="status" className="text-sm">Loading benchmark samples…</p>}
    {result && <div className="flex flex-wrap items-end gap-3">
      {samples.length===1 && pageCount===1 && <p className="text-sm text-muted-foreground">1 sample in this benchmark</p>}
      {(samples.length>1 || (samples.length>0 && pageCount>1)) && <Field label="Sample"><Select value={sample?.id} onChange={event=>setSelectedId(event.target.value)}>
        {samples.map(item=>{
          const score=item.scores[0];
          return <option value={item.id} key={item.id}>{item.caseid??item.id} · {score ? `${score.passed?'PASS':'FAIL'} · ${score.value.toFixed(2)}` : 'No evaluator result'}</option>;
        })}
      </Select></Field>}
      {pageCount>1 && <div className="flex items-center gap-2 text-xs">
        <Button variant="outline" size="sm" disabled={page===0} onClick={()=>changePage(page-1)}>Previous</Button>
        <span>Page {page+1} of {pageCount}</span>
        <Button variant="outline" size="sm" disabled={page+1>=pageCount} onClick={()=>changePage(page+1)}>Next</Button>
      </div>}
    </div>}
    {sample ? <div key={sample.id}>
      <AgentEvaluationEvidence sample={sample} bindings={[binding]}/>
    </div> : result && <p className="text-sm text-muted-foreground">No samples are available on this page.</p>}
  </Modal>;
}
