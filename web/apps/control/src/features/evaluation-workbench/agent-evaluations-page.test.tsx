/** @vitest-environment jsdom */
import {cleanup, render, screen, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {useState} from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {AgentEvaluationsPage, type AgentSection} from './agent-evaluations-page';

const api = vi.hoisted(() => vi.fn());
vi.mock('./remote', () => ({executionApi: api, executionPages: async (_project: string, path: string) => path.endsWith('/target-types')
  ? [{resource:'benchmarks',resource_id:'bank',target_type:'agent'}, {resource:'evaluators',resource_id:'git',target_type:'agent'}] : []}));
vi.mock('@/hooks/use-project', () => ({useCurrentProjectId: () => 'individual'}));
vi.mock('./targets-page', () => ({TargetsPage: () => <p>Target management</p>}));
vi.mock('./provider', () => ({useWorkbench: () => ({state:{evaluations:[]}})}));
afterEach(cleanup);

it('shows the section selected by the workspace without a second tab bar', () => {
  api.mockResolvedValue({items:[], next_offset:null});
  render(<AgentEvaluationsPage section="Target" manage onSectionChange={vi.fn()}/>);
  expect(screen.getByText('Target management')).toBeTruthy();
  expect(screen.queryByRole('tablist')).toBeNull();
});

it('creates a dataset with an explicit Git evaluator pin and launches via Agent v2', async () => {
  const catalog: Record<string, unknown[]> = {
    benchmarks: [{id:'bank', versions:[{name:'Fixture', version:1, cases:3, suggested_evaluators:[{scorer_id:'git',scorer_version:2}]}]}],
    evaluators: [{id:'git', versions:[{name:'Check code', version:1, engine:'git', unavailable:'Publish Git execution with a pinned commit'},
      {name:'Check code', version:2, engine:'git', unavailable:null}]}],
    targets: [{id:'agent', name:'Agent', version:3}],
    environments: [{id:'runner', versions:[{name:'Local', version:1, modelId:'glm'}]}],
  };
  api.mockImplementation(async (_project, path: string, init?: RequestInit) => {
    const group = /^agent-v2\/catalog\/([a-z]+)\?/.exec(path)?.[1];
    if (group) return {items:catalog[group], next_offset:null};
    if (path.endsWith('/runs')) return {id:'eval-new'};
    if (path.startsWith('agent-v2/configurations/'))
      return {target_id:'agent', revision:'1:1', ...JSON.parse(String(init?.body))};
    return {id:path.split('/').at(-1), revision:'1:1', ...JSON.parse(String(init?.body))};
  });
  const user = userEvent.setup();
  function Workspace() {
    const [section,setSection] = useState<AgentSection>('Datasets');
    return <AgentEvaluationsPage section={section} manage onSectionChange={setSection}/>;
  }
  render(<Workspace/>);
  await user.click(await screen.findByRole('button', {name:'New dataset'}));
  const type = screen.getByLabelText('Target type');
  await user.selectOptions(type, 'workflow');
  expect(screen.queryByRole('button',{name:'Add benchmark'})).toBeNull();
  expect(screen.getByText('No published benchmarks match this target type.')).toBeTruthy();
  await user.selectOptions(type, 'agent');
  await user.type(await screen.findByLabelText('Dataset name'), 'Agent suite');
  expect(screen.queryByRole('group',{name:'Available benchmarks'})).toBeNull();
  await user.click(screen.getByRole('button',{name:'Add benchmark'}));
  await user.click(within(screen.getByRole('group',{name:'Available benchmarks'})).getByRole('button',{name:/Fixture.*v1/}));
  expect(screen.queryByRole('group',{name:'Available benchmarks'})).toBeNull();
  expect(screen.getByText('Benchmark default')).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Add evaluator'})).toBeNull();
  await user.click(screen.getByRole('button',{name:'Remove Check code'}));
  expect(screen.queryByLabelText('Choose evaluator version')).toBeNull();
  await user.click(screen.getByRole('button',{name:'Add evaluator'}));
  const options = within(screen.getByLabelText('Choose evaluator version'));
  expect(options.getByRole('option', {name:/v1 · Git script.*pinned commit/})).toHaveProperty('disabled', true);
  await user.selectOptions(screen.getByLabelText('Choose evaluator version'), '["git",2]');
  expect(screen.queryByLabelText('Choose evaluator version')).toBeNull();
  await user.click(screen.getByRole('button', {name:'Save dataset'}));
  expect(await screen.findByText('Dataset saved.')).toBeTruthy();
  const save = api.mock.calls.find(([, path]) => String(path).startsWith('agent-v2/datasets/'));
  expect(JSON.parse(save?.[2].body).benchmarks).toEqual([{dataset_id:'bank',dataset_version:1,evaluators:[{scorer_id:'git',scorer_version:2}]}]);
  expect(JSON.parse(save?.[2].body).target_type).toBe('agent');
  const datasetId = String(save?.[1]).split('/').at(-1);
  await user.click(screen.getByRole('button', {name:'Use in evaluation'}));
  expect(screen.getByRole('dialog', {name:'Trigger evaluation'})).toBeTruthy();
  expect(screen.getByLabelText('Evaluation dataset')).toHaveProperty('value', datasetId);
  await user.selectOptions(screen.getByLabelText('Agent Target'), 'agent');
  await user.selectOptions(screen.getByLabelText('Runner profile'), '["runner",1]');
  await user.click(screen.getByRole('button', {name:'Run evaluation'}));
  expect(await screen.findByRole('link', {name:'Open report'})).toHaveProperty('href', expect.stringContaining('evaluationId=eval-new'));
  expect(screen.getByRole('link', {name:'Open report'})).toHaveProperty('href', expect.stringContaining('manage=true'));
  const run = api.mock.calls.find(([, path]) => String(path).endsWith('/runs'));
  expect(JSON.parse(run?.[2].body)).toMatchObject({target_version:3, dataset_revision:'1:1'});
  await user.click(screen.getByRole('button', {name:'Close dialog'}));
  await user.click(screen.getByRole('button', {name:'Evaluation settings'}));
  expect(screen.getByRole('dialog', {name:'Configure evaluation'})).toBeTruthy();
  await user.selectOptions(screen.getByLabelText('Evaluation dataset'), datasetId!);
  await user.selectOptions(screen.getByLabelText('Runner profile'), '["runner",1]');
  await user.click(screen.getByRole('button', {name:'Save configuration'}));
  expect(await screen.findByText('Evaluation configuration saved.')).toBeTruthy();
  const config = api.mock.calls.find(([, path]) => path==='agent-v2/configurations/agent');
  expect(JSON.parse(config?.[2].body)).toEqual({
    target_type:'agent',dataset_id:datasetId,environment_id:'runner',environment_version:1,
  });
  await user.click(screen.getByRole('button', {name:'Trigger'}));
  expect(screen.getByLabelText('Evaluation dataset')).toHaveProperty('value',datasetId);
  expect(screen.getByLabelText('Runner profile')).toHaveProperty('value','["runner",1]');
});
