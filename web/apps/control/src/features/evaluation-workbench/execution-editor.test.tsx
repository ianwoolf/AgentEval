/** @vitest-environment jsdom */
import {cleanup, render, screen, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {useState} from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import type {ScorerConfig} from './contracts';
import {defaultExecution, ExecutionEditor, type ExecutionConfig} from './execution-editor';

const api = vi.hoisted(() => vi.fn());
vi.mock('./remote', () => ({executionApi: api}));
vi.mock('@/hooks/use-project', () => ({useCurrentProjectId: () => 'individual'}));
afterEach(cleanup);

const config: ScorerConfig = {
 kind: 'DECISION', name: 'Refund', description: '', definition: '', threshold: 0.5, notes: '',
 execution: defaultExecution('DECISION'),
};

it('sends the configured Hybrid prompt and mock through the existing evaluator test action', async () => {
 api.mockResolvedValue({score: 0.9});
 const user = userEvent.setup();
 function Editor() {
  const [execution, setExecution] = useState<ExecutionConfig>(() => defaultExecution('DECISION'));
  return <ExecutionEditor config={{...config, execution}} onChange={setExecution} agentEvaluator/>;
 }
 render(<Editor/>);
 const mode = screen.getByLabelText('Decision mode');
 expect(mode).toHaveProperty('value','system_one');
 await user.selectOptions(mode,'hybrid');
 await user.clear(screen.getByLabelText('Question generation prompt'));
 await user.type(screen.getByLabelText('Question generation prompt'),'Extract delivery claims.');
 const mockSettings=screen.getByText('Mock settings');
 expect(mockSettings.parentElement).toHaveProperty('open',false);
 await user.click(mockSettings);
 expect(screen.getByLabelText('Mock evidence field')).toHaveProperty('value','item.evidence');
 await user.clear(screen.getByLabelText('Mock keywords'));
 await user.type(screen.getByLabelText('Mock keywords'),'delivered,shipped');
 await user.click(mockSettings);
 await user.click(screen.getByText(/Try it/));
 await user.click(screen.getByRole('button', {name: 'Run evaluator'}));
 const [, path, init] = api.mock.lastCall!;
 expect(path).toBe('scorers/actions/test');
 const submitted=JSON.parse(init.body);
 expect(submitted.config.execution).toEqual({
  engine:'decision', eval_mode:'hybrid', inputs:['input','actual_output'], model_id:'glm-dev',
  extraction_prompt:'Extract delivery claims.',
  mock:{path:'item.evidence',operator:'contains_any',value:['delivered','shipped']},
 });
 expect(submitted.evidence.actual_output).toBe('The request is complete.');
 await user.selectOptions(mode,'system_one');
 expect(screen.getByLabelText('Question 1 text')).toHaveProperty('value','Did the task complete?');
 await user.selectOptions(mode,'hybrid');
 expect(screen.getByLabelText('Question generation prompt')).toHaveProperty('value','Extract delivery claims.');
});

it('keeps a saved legacy evaluator on its pinned preset until explicitly edited', async () => {
 const onChange=vi.fn();
 const user=userEvent.setup();
 render(<ExecutionEditor config={{...config,execution:{engine:'decision',metric:'refund_answer_relevancy',eval_mode:'system_one'}}}
  onChange={onChange} agentEvaluator/>);
 expect(onChange).not.toHaveBeenCalled();
 await user.click(screen.getByRole('button',{name:'Start editing this mode'}));
 expect(onChange.mock.lastCall?.[0]).toMatchObject({engine:'decision',eval_mode:'system_one',questions:{completed:{type:'noul'}}});
 expect(onChange.mock.lastCall?.[0]).not.toHaveProperty('metric');
});

it('keeps legacy question configuration in the Guardrail editor', () => {
 render(<ExecutionEditor config={config} onChange={vi.fn()}/>);
 expect(screen.queryByLabelText('Decision mode')).toBeNull();
 expect(screen.getByLabelText('Decision configuration (JSON)')).toBeTruthy();
});

it('keeps per-question mock settings collapsed until opened', async () => {
 const user=userEvent.setup();
 const onChange=vi.fn();
 const execution:ExecutionConfig={engine:'decision',eval_mode:'system_one',inputs:['actual_output'],
  questions:{relevance:{type:'noul',instructions:'Was the answer relevant?',
   mock:{path:'actual_output',operator:'contains_any',value:['refund']}}}};
 render(<ExecutionEditor config={{...config,execution}} onChange={onChange} agentEvaluator/>);
 const toggle=screen.getByText('Mock settings');
 expect(toggle.parentElement).toHaveProperty('open',false);
 expect(screen.getByLabelText('Question 1 evidence field')).toBeTruthy();
 await user.click(toggle);
 expect(toggle.parentElement).toHaveProperty('open',true);
 expect(screen.getByLabelText('Question 1 mock check')).toHaveProperty('value','contains_any');
 expect(screen.getByLabelText('Question 1 keywords')).toHaveProperty('value','refund');
 expect(onChange).not.toHaveBeenCalled();
 await user.click(toggle);
 expect(toggle.parentElement).toHaveProperty('open',false);
});

it('edits the evidence, question and weight of a custom decision evaluator', async () => {
 const onChange=vi.fn();
 const user=userEvent.setup();
 render(<ExecutionEditor config={config} onChange={onChange} agentEvaluator/>);
 await user.click(screen.getByRole('checkbox',{name:/Structured outcome/}));
 await user.click(screen.getByRole('button',{name:'Add yes/no question'}));
 await user.type(screen.getByLabelText('Question 2 text'),'Was the order verified first?');
 await user.clear(screen.getByLabelText('Question 2 weight'));
 await user.type(screen.getByLabelText('Question 2 weight'),'2');
 const field=screen.getByLabelText('Question 2 evidence field');
 const choices=within(field);
 expect(choices.queryByRole('option',{name:'tools_called'})).toBeNull();
 await user.selectOptions(field,'final_state.order_check.verified_before_submission');
 expect(onChange.mock.lastCall?.[0]).toMatchObject({
  engine:'decision', inputs:['actual_output','final_state'], questions:{
   question_1:{instructions:'Was the order verified first?',type:'noul',weight:2,
    mock:{path:'final_state.order_check.verified_before_submission',operator:'value'}},
  },
 });
 await user.selectOptions(field,'nested:final_state');
 await user.type(screen.getByLabelText('Question 2 nested field path'),'review.approved');
 expect(onChange.mock.lastCall?.[0].questions.question_1.mock.path).toBe('final_state.review.approved');
});

it('adds a tool-call question with its own evidence and exact tool name', async () => {
 const user=userEvent.setup();
 const onChange=vi.fn();
 render(<ExecutionEditor config={config} onChange={onChange} agentEvaluator/>);
 await user.click(screen.getByRole('button',{name:'Add tool-call question'}));
 expect(screen.getByLabelText('Question 2 evidence field')).toHaveProperty('value','tools_called');
 const question=within(screen.getByRole('group',{name:'Question 2'}));
 await user.click(question.getByText('Mock settings'));
 await user.type(question.getByLabelText('Question 2 tool name'),'query_order');
 expect(onChange.mock.lastCall?.[0]).toMatchObject({
  inputs:['actual_output','tools_called'],questions:{question_1:{
   type:'noul',mock:{path:'tools_called',operator:'tool_called',value:'query_order'},
  }},
 });
});

it('loads the refund order rule and its test evidence', async () => {
 const user=userEvent.setup();
 api.mockResolvedValue({score:1});
 function Editor() {
  const [execution,setExecution]=useState<ExecutionConfig>(()=>defaultExecution('RULE'));
  return <ExecutionEditor config={{...config, kind:'RULE', execution}} onChange={setExecution} agentEvaluator/>;
 }
 render(<Editor/>);
 await user.click(screen.getByRole('button',{name:'Use the refund order verification rule'}));
 expect(screen.getByText('Check that the order was verified before requesting a refund')).toBeTruthy();
 await user.click(screen.getByText(/Try it/));
 await user.click(screen.getByRole('button',{name:'Run evaluator'}));
 const [, , init] = api.mock.lastCall!;
 expect(JSON.parse(init.body)).toMatchObject({
  config:{execution:{engine:'rule',actual:'final_state.order_check.verified_before_submission',operator:'equals',literal:true}},
  evidence:{final_state:{order_check:{verified_before_submission:true}}},
 });
});
