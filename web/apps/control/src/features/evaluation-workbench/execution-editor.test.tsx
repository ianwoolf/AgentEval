/** @vitest-environment jsdom */
import {cleanup, render, screen} from '@testing-library/react';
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

it('sends the selected refund mode and valid refund evidence through the existing evaluator test action', async () => {
 api.mockResolvedValue({score: 0.9});
 const user = userEvent.setup();
 function Editor() {
  const [execution, setExecution] = useState<ExecutionConfig>(() => defaultExecution('DECISION'));
  return <ExecutionEditor config={{...config, execution}} onChange={setExecution} allowRefund/>;
 }
 render(<Editor/>);
 const mode = screen.getByLabelText('Decision mode');
 for (const eval_mode of ['system_one', 'hybrid']) {
  await user.selectOptions(mode, eval_mode);
  if (eval_mode === 'system_one') await user.click(screen.getByText(/Try it/));
  await user.click(screen.getByRole('button', {name: 'Run evaluator'}));
  const [, path, init] = api.mock.lastCall!;
  expect(path).toBe('scorers/actions/test');
  expect(JSON.parse(init.body)).toMatchObject({
   config: {execution: {engine: 'decision', metric: 'refund_answer_relevancy', eval_mode}},
   evidence: {actual_output: 'Your refund for order 4471 is pending.'},
  });
 }
 await user.selectOptions(mode, 'questions');
 expect(JSON.parse((screen.getByLabelText('Decision configuration (JSON)') as HTMLTextAreaElement).value)).toEqual(config.execution);
});

it('keeps legacy question configuration in the Guardrail editor', () => {
 render(<ExecutionEditor config={config} onChange={vi.fn()}/>);
 expect(screen.queryByLabelText('Decision mode')).toBeNull();
 expect(screen.getByLabelText('Decision configuration (JSON)')).toBeTruthy();
});
