import {useState, type ReactNode} from 'react';
import {X} from 'lucide-react';
import type {DecisionExecution} from './execution-editor';
import {evidenceFields, refundOrderField} from './evaluator-evidence-fields';
import {Button, Field, Input, Select, Textarea} from './ui';

type Question = DecisionExecution['questions'][string];
const nestedFields = ['input.prompt', 'input.question', 'actual_output.answer', 'actual_output.status',
  'actual_output.has_issue', 'expected_output.has_issue', 'final_state.status', refundOrderField];

function QuestionEvidenceField({number, inputs, path, disabled, onChange}: {
  number: number;
  inputs: string[];
  path: string;
  disabled: boolean;
  onChange(path: string): void;
}) {
  const [customRoot,setCustomRoot]=useState('');
  const root = path.split('.')[0] ?? '';
  const available = [...inputs, ...nestedFields.filter(field=>inputs.includes(field.split('.')[0]!))];
  const nested = inputs.includes(root) && (customRoot===root || !available.includes(path));
  const selection = nested ? 'nested:' + root : available.includes(path) ? path : '';
  return <>
    <Field label={`Question ${number} evidence field`} displayLabel="Evidence field">
      <Select title={path} disabled={disabled || !inputs.length} value={selection} onChange={event=>{
        const value=event.target.value;
        const nextRoot=value.startsWith('nested:') ? value.slice('nested:'.length) : '';
        setCustomRoot(nextRoot);
        onChange(nextRoot ? nextRoot + '.' : value);
      }}>
        <option value="" disabled>Select an evidence field</option>
        {available.map(field=><option key={field} value={field}>{field}</option>)}
        {inputs.map(field=><option key={'nested:'+field} value={'nested:'+field}>Custom field inside {field}</option>)}
      </Select>
    </Field>
    {nested && <Field label={`Question ${number} nested field path`} hint={`Enter the path after ${root}.`}>
      <Input disabled={disabled} value={path.slice(root.length+1)}
        onChange={event=>onChange(root + '.' + event.target.value)}/>
    </Field>}
  </>;
}

export function DecisionEvidenceSelector({inputs, disabled, mode='system_one', onChange}: {
  inputs: string[];
  disabled: boolean;
  mode?: 'system_one' | 'hybrid';
  onChange(inputs: string[]): void;
}) {
  return <fieldset className="rounded-md border px-2.5 pb-2 pt-1">
    <legend className="px-1 text-sm font-medium">Sample evidence</legend>
    <p className="mb-1 text-xs text-muted-foreground">{mode==='hybrid'
      ? 'The LLM uses these fields to generate questions. The mock can also read them.'
      : 'The mock receives the selected fields and your questions.'}</p>
    <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 sm:grid-cols-3">
      {evidenceFields.map(([key, label])=><label key={key} title={key} className="flex min-h-7 items-center gap-1.5 text-xs">
        <input type="checkbox" disabled={disabled} className="shrink-0" checked={inputs.includes(key)}
          onChange={event=>onChange(event.target.checked ? [...inputs,key] : inputs.filter(input=>input!==key))}/>
        <span>{label}</span>
      </label>)}
    </div>
  </fieldset>;
}

export function MockSettings({children}: {children: ReactNode}) {
  return <details className="min-w-0 flex-1 text-xs">
    <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">Mock settings</summary>
    <div className="mt-2 space-y-2">{children}</div>
  </details>;
}

export function MockKeywordsField({words, disabled, label, onChange}: {
  words: unknown;
  disabled: boolean;
  label: string;
  onChange(words: string[]): void;
}) {
  const values = Array.isArray(words) ? words.filter((word): word is string=>typeof word==='string') : [];
  return <Field label={label} hint="Enter comma-separated words or phrases. Any match passes the mock check.">
    <Textarea rows={2} disabled={disabled} value={values.join(',')}
      onChange={event=>onChange(event.target.value.split(','))}/>
  </Field>;
}

export function DecisionQuestionsEditor({execution, disabled, onChange}: {
  execution: DecisionExecution;
  disabled: boolean;
  onChange(value: DecisionExecution): void;
}) {
  const questions = Object.entries(execution.questions);
  function updateQuestion(id: string, question: Question) {
    onChange({...execution, questions: {...execution.questions, [id]: question}});
  }
  function addQuestion(toolCall = false) {
    const id = Array.from({length: 32}, (_, index) => `question_${index+1}`)
      .find(id => !Object.hasOwn(execution.questions, id));
    if (!id) return;
    const root = toolCall ? 'tools_called' : execution.inputs[0] ?? 'final_state';
    const inputs = execution.inputs.includes(root) ? execution.inputs : [...execution.inputs,root];
    onChange({...execution, inputs, questions: {...execution.questions, [id]: {
      type: 'noul', instructions: toolCall ? 'Was the specified tool called?' : '', weight: 1,
      mock: toolCall ? {path:root,operator:'tool_called',value:''} : {path:root,operator:'value'},
    }}});
  }

  function removeQuestion(id: string) {
    const remaining={...execution.questions};
    delete remaining[id];
    onChange({...execution, questions: remaining});
  }
  return <div className="space-y-2">
    <DecisionEvidenceSelector inputs={execution.inputs} disabled={disabled} onChange={inputs=>onChange({...execution,inputs})}/>
    <div className="flex flex-wrap items-center justify-between gap-1.5">
      <h4 className="text-sm font-semibold">Questions ({questions.length})</h4>
      <div className="flex flex-wrap gap-1.5">
        <Button type="button" variant="outline" size="xs" disabled={disabled || questions.length>=32}
          onClick={()=>addQuestion()}>Add yes/no question</Button>
        <Button type="button" variant="outline" size="xs" disabled={disabled || questions.length>=32}
          onClick={()=>addQuestion(true)}>Add tool-call question</Button>
      </div>
    </div>
    {questions.map(([id, question], index)=>{
      const number=index+1;
      const weight=question.weight ?? 1;
      const condition=question.mock;
      const comparison=condition.compare_path ?? JSON.stringify(condition.value);
      return <fieldset key={id} className="space-y-1.5 rounded-md border px-2.5 pb-2 pt-1 [&_input:not([type=checkbox])]:h-8 [&_select]:h-8 [&_label]:gap-1">
        <legend className="px-1 text-xs font-medium">Question {number}</legend>
        <div className={`grid items-start gap-2 ${question.type==='choice'
          ? "sm:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]"
          : "sm:grid-cols-[minmax(0,1.7fr)_4rem_minmax(0,1fr)]"}`}>
          <Field label={`Question ${number} text`} displayLabel="Question">
            <Input disabled={disabled} value={question.instructions}
              onChange={event=>updateQuestion(id,{...question,instructions:event.target.value})}/>
          </Field>
          {question.type!=='choice' && <Field label={`Question ${number} weight`} displayLabel="Weight">
            <Input type="number" min={0} max={1000} step="any" disabled={disabled}
              value={Number.isFinite(weight) ? weight : ''}
              onChange={event=>updateQuestion(id,{...question,weight:event.target.valueAsNumber})}/>
          </Field>}
          <div className="min-w-0 space-y-1">
            <QuestionEvidenceField number={number} inputs={execution.inputs} path={condition.path} disabled={disabled}
              onChange={path=>updateQuestion(id,{...question,mock:{...condition,path}})}/>
          </div>
        </div>
        <div className="flex items-start justify-between gap-2">
        <MockSettings>
          {condition.operator==='tool_called' ? <Field label={`Question ${number} tool name`}
            hint="The mock looks for this exact tool name in the recorded calls.">
            <Input disabled={disabled} value={typeof condition.value==='string' ? condition.value : ''}
              onChange={event=>updateQuestion(id,{...question,mock:{...condition,value:event.target.value}})}/>
          </Field> : <>
            {question.type==='noul' && (!condition.operator || ['value','contains_any'].includes(condition.operator)) &&
                <Field label={`Question ${number} mock check`}>
                  <Select disabled={disabled} value={condition.operator ?? 'value'} onChange={event=>updateQuestion(id,{
                    ...question,mock:event.target.value==='contains_any' ? {path:condition.path,operator:'contains_any',value:[]}
                      : {path:condition.path,operator:'value'}
                  })}>
                    <option value="value">Read a true/false field</option>
                    <option value="contains_any">Look for any keyword in a text field</option>
                  </Select>
                </Field>}
            {condition.operator==='contains_any' ? <MockKeywordsField words={condition.value} disabled={disabled}
              label={`Question ${number} keywords`} onChange={value=>updateQuestion(id,{...question,mock:{...condition,value}})}/>
            : <p className="break-words text-xs text-muted-foreground">
              {condition.operator && condition.operator!=='value'
                ? `Mock checks whether the field ${condition.operator.replaceAll('_',' ')} ${comparison ?? 'the configured value'}.`
                : question.type==='noul' ? 'Mock reads a true or false value from this field.'
                : 'Mock reads a configured rating or category from this field.'}
            </p>}
          </>}
        </MockSettings>
        {questions.length>1 && <Button type="button" variant="ghost" size="icon-xs" disabled={disabled}
          aria-label={`Remove question ${number}`} onClick={()=>removeQuestion(id)}><X size={13}/></Button>}
        </div>
      </fieldset>;
    })}
  </div>;
}
