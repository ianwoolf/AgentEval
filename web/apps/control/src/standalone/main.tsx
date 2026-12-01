import React, {createContext, useContext, useState} from 'react';
import {AdminViewContext} from '@/features/evaluation-workbench/view-mode';
import { createRoot } from 'react-dom/client';
import { createRootRoute, createRoute, createRouter, RouterProvider, Outlet, Link, redirect, useLocation, type LinkComponentProps } from '@tanstack/react-router';
import { WorkbenchProvider, useWorkbench } from '@/features/evaluation-workbench/provider';
import { AgentEvaluationsPage, type AgentSection } from '@/features/evaluation-workbench/agent-evaluations-page';
import { EvalPage } from '@/features/evaluation-workbench/eval-page';
import { DatasetsPage } from '@/features/evaluation-workbench/datasets-page';
import { EvaluationDatasetsPage } from '@/features/evaluation-workbench/evaluation-datasets-page';
import { Tabs } from '@/features/evaluation-workbench/ui';
import { EnvironmentsPage } from '@/features/evaluation-workbench/environments-page';
import { ScorersPage } from '@/features/evaluation-workbench/scorers-page';
import { CleanupAdminPage } from '@/features/evaluation-workbench/cleanup-admin-page';
import { ReportsPage, reportModeOf, type ReportMode } from '@/features/evaluation-workbench/reports-page';
import { evaluationRuntime } from '@/features/evaluation-workbench/runtime';
import '../styles.css';

const guardrailPages = [['datasets', 'Datasets'], ['scorers', 'Evaluators'], ['environments', 'Runner profiles']] as const;
const agentPages = [['datasets', 'Datasets'], ['benchmarks', 'Benchmarks'], ['evaluators', 'Evaluators'], ['target', 'Target']] as const;
const modeContext = createContext<ReportMode>('guardrail');

function agentSearch(search: Record<string, unknown>) {
  const dataset = typeof search.dataset === 'string' && search.dataset ? search.dataset : undefined;
  const tab = agentPages.find(([id])=>id===search.tab)?.[0] ?? (dataset ? 'datasets' : undefined);
  const manage = search.manage===true || search.manage==='true' || tab!==undefined;
  return {...(tab ? {tab} : {}), ...(dataset ? {dataset} : {}), ...(manage ? {manage:true as const} : {})};
}

function openAgentSection(projectId: string, section: AgentSection, manage: boolean) {
  const query = new URLSearchParams();
  const tab = agentPages.find(([,label])=>label===section)?.[0];
  if (tab) query.set('tab',tab);
  if (manage || tab) query.set('manage','true');
  router.history.push(`/${encodeURIComponent(projectId)}/evaluation/agent-evaluations${query.size ? `?${query}` : ''}`);
}

function DataWorkspace({initialTab='Datasets'}:{initialTab?:string}) {
  const [tab,setTab]=useState(initialTab);
  return <div className="space-y-3">
    <Tabs items={['Datasets','Benchmark library']} active={tab} onChange={setTab}/>
    {tab==='Datasets'?<EvaluationDatasetsPage/>:<DatasetsPage benchmarkLabels/>}
  </div>;
}
function Shell(): React.JSX.Element {
  return <WorkbenchProvider><Workspace/></WorkbenchProvider>;
}

function Workspace(): React.JSX.Element {
  const projectId = evaluationRuntime().projectId;
  const [guardrailAdmin,setGuardrailAdmin]=useState(false);
  const {state} = useWorkbench();
  const location=useLocation();
  const onReports = location.pathname.endsWith('/reports');
  const search = new URLSearchParams(location.searchStr);
  const reportId = onReports ? search.get('evaluationId') : null;
  const linkedRun = reportId
    ? state.evaluations.find(run=>run.id===reportId || run.remote?.concurrency_group===reportId)
    : undefined;
  const requestedMode = search.get('mode');
  const mode: ReportMode = location.pathname.endsWith('/agent-evaluations') ? 'agent'
    : onReports && (requestedMode === 'agent' || requestedMode === 'guardrail') ? requestedMode
    : linkedRun ? reportModeOf(linkedRun) : 'guardrail';
  const agent = agentSearch(Object.fromEntries(search));
  const agentAdmin = mode==='agent' && (onReports ? search.get('manage')==='true' : agent.manage===true);
  const admin = mode==='agent' ? agentAdmin : guardrailAdmin;
  const manageSearch = agentAdmin ? {manage:true as const} : {};
  const evaluationPath = (selected: ReportMode) => selected === 'agent' ? '/$projectId/evaluation/agent-evaluations' : '/$projectId/evaluation/catalog';
  const navClass = "rounded-md px-3 py-2 text-sm";
  const activeProps = {className:'bg-primary/10 text-primary'};
  return <modeContext.Provider value={mode}><AdminViewContext value={admin}><div className="min-h-screen bg-background text-foreground">
    <header className="border-b px-5 py-2"><div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2">
      <div className="flex flex-col items-start gap-1">
        <StandaloneLink to={evaluationPath(mode)} params={{projectId}} search={manageSearch} className="text-xl font-semibold">AgentEval</StandaloneLink>
        <nav aria-label="Evaluation mode" className="inline-flex rounded-md border p-0.5">
          {(['guardrail','agent'] as const).map(selected=><StandaloneLink key={selected}
            to={onReports ? '/$projectId/evaluation/reports' : evaluationPath(selected)} params={{projectId}}
            search={onReports ? {mode:selected,evaluationId:'',...(selected==='agent' ? manageSearch : {})}
              : selected==='agent' ? manageSearch : {}}
            activeOptions={{exact:true,includeSearch:true}}
            aria-current={selected===mode ? 'true' : undefined}
            data-selected={selected===mode}
            className="rounded px-2 py-0.5 text-xs data-[selected=true]:bg-primary/10 data-[selected=true]:font-medium data-[selected=true]:text-primary">
            {selected==='guardrail'?'Guardrail':'Agent'}
          </StandaloneLink>)}
        </nav>
      </div>
      <nav aria-label="Evaluation navigation" className="flex flex-wrap gap-2">
        <StandaloneLink to={evaluationPath(mode)} params={{projectId}} search={manageSearch}
          className={navClass} activeOptions={{exact:true,includeSearch:mode==='agent'}}
          activeProps={activeProps}>Evaluation</StandaloneLink>
        {mode==='guardrail' && admin && guardrailPages.map(([page,label])=>
          <Link key={page} to={`/$projectId/evaluation/${page}`} params={{projectId}} className={navClass} activeProps={activeProps}>{label}</Link>)}
        {agentAdmin && agentPages.map(([tab,label])=>
          <StandaloneLink key={tab} to="/$projectId/evaluation/agent-evaluations" params={{projectId}} search={{tab,manage:true}}
            activeOptions={{exact:true,includeSearch:true}} activeProps={activeProps}
            aria-current={!onReports && agent.tab===tab ? 'page' : undefined}
            className={`${navClass}${!onReports && agent.tab===tab ? ' bg-primary/10 text-primary' : ''}`}>{label}</StandaloneLink>)}
        <StandaloneLink to="/$projectId/evaluation/reports" params={{projectId}} search={{mode,evaluationId:'',...manageSearch}}
          className={navClass} activeOptions={{includeSearch:false}} activeProps={activeProps}>Reports</StandaloneLink>
      </nav>
      <button className="ml-auto rounded border px-3 py-1.5 text-sm" onClick={()=>{
        if (mode==='agent') openAgentSection(projectId,'Evaluation',!agentAdmin);
        else {setGuardrailAdmin(!guardrailAdmin);void router.navigate({to:'/$projectId/evaluation/catalog',params:{projectId}});}
      }}>{admin?'Switch to operator':'Manage workspace'}</button>
    </div></header><main id="main-content" className="mx-auto max-w-7xl p-4">{admin||!['datasets','benchmarks','scorers','environments'].some(page=>location.pathname.endsWith('/'+page))?<Outlet/>:<EvalPage/>}</main>
  </div></AdminViewContext></modeContext.Provider>;
}
const root = createRootRoute({component: Shell, notFoundComponent: () => <p>Page not found.</p>});
const home = createRoute({getParentRoute:()=>root,path:'/',beforeLoad:()=>{throw redirect({to:'/$projectId/evaluation/catalog',params:{projectId:evaluationRuntime().projectId}});}});
const catalog = createRoute({getParentRoute:()=>root,path:'$projectId/evaluation/catalog',component:EvalPage});
const targets = createRoute({getParentRoute:()=>root,path:'$projectId/evaluation/targets',beforeLoad:({params})=>{
  throw redirect({href:`/${encodeURIComponent(params.projectId)}/evaluation/agent-evaluations?tab=target`, replace:true});
}});
const agentEvaluations = createRoute({getParentRoute:()=>root,path:'$projectId/evaluation/agent-evaluations',
  validateSearch: agentSearch,
  component:AgentRoute});

function AgentRoute(): React.JSX.Element {
  const {tab,dataset,manage} = agentEvaluations.useSearch();
  const {projectId} = agentEvaluations.useParams();
  const section = agentPages.find(([id])=>id===tab)?.[1] ?? 'Evaluation';
  return <AgentEvaluationsPage section={section} manage={manage===true} {...(dataset ? {datasetId:dataset} : {})}
    onSectionChange={next=>openAgentSection(projectId,next,manage===true)}/>;
}
const datasets = createRoute({getParentRoute:()=>root,path:'$projectId/evaluation/datasets',component:()=> <DataWorkspace/>});
const benchmarks = createRoute({getParentRoute:()=>root,path:'$projectId/evaluation/benchmarks',component:()=> <DataWorkspace initialTab="Benchmark library"/>});
const environments = createRoute({getParentRoute:()=>root,path:'$projectId/evaluation/environments',component:EnvironmentsPage});
const scorers = createRoute({getParentRoute:()=>root,path:'$projectId/evaluation/scorers',component:ScorersPage});
const reports = createRoute({getParentRoute:()=>root,path:'$projectId/evaluation/reports',
  validateSearch:(search:Record<string,unknown>)=>({
    evaluationId:typeof search.evaluationId==='string'?search.evaluationId:'',
    mode:search.mode==='agent'||search.mode==='guardrail'?search.mode:undefined,
    ...(search.manage===true ? {manage:true as const} : {}),
  }),
  component:ReportsRoute});

function ReportsRoute(): React.JSX.Element {
  const {evaluationId,manage}=reports.useSearch();
  const {projectId}=reports.useParams();
  const mode=useContext(modeContext);
  return <ReportsPage key={mode} mode={mode} evaluationId={evaluationId} onSelect={id=>{
    const query = new URLSearchParams({mode,evaluationId:id});
    if (mode==='agent' && manage) query.set('manage','true');
    router.history.push(`/${encodeURIComponent(projectId)}/evaluation/reports?${query}`);
  }}/>;
}
const cleanupAdmin = createRoute({getParentRoute:()=>root,path:'$projectId/evaluation/admin/cleanup',component:CleanupAdminPage});
const router = createRouter({routeTree:root.addChildren([home,catalog,targets,agentEvaluations,datasets,benchmarks,environments,scorers,reports,cleanupAdmin])});
const StandaloneLink: <const TTo extends string>(props: LinkComponentProps<'a', typeof router, string, TTo>) => React.ReactElement = Link;

async function start() {
  const response = await fetch('/evaluation-config.json', {cache:'no-store'});
  if (!response.ok) throw new Error('Cannot load evaluation UI configuration.');
  const config = await response.json();
  if (typeof config.projectId !== 'string' || !config.projectId || typeof config.apiBase !== 'string' || !config.apiBase) throw new Error('Invalid evaluation UI configuration.');
  window.__EVALUATION_CONFIG__={standalone:true,projectId:config.projectId,apiBase:config.apiBase};
  createRoot(document.getElementById('root')!).render(<RouterProvider router={router}/>);
}
start().catch(error=>{document.getElementById('root')!.textContent=(error as Error).message;});
