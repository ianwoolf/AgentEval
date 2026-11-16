import {
  createContext,
  useContext,
  useEffect,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import type { Dataset, Environment, Scorer, Target, WorkbenchState } from "./contracts";
import { advanceEvaluation, createFixtures } from "./domain";
import { useCurrentProjectId } from "@/hooks/use-project";
import { executionApi, executionPages, fromRemote, type RemoteRun } from "./remote";
import { evaluationRuntime } from './runtime';
const initialState = () => ({ ...createFixtures(), ...(evaluationRuntime().standalone ? {evaluations: []} : {}), datasets: [], environments: [], targets: [], scorers: [] });
const Context = createContext<{
  archiveResource(collection:"datasets"|"scorers"|"environments"|"targets",id:string):Promise<void>;
  state: WorkbenchState;
  setState: Dispatch<SetStateAction<WorkbenchState>>;
  saveScorer(scorer: Scorer): Promise<Scorer>;
  saveDataset(dataset: Dataset): Promise<Dataset>;
  saveEnvironment(environment: Environment): Promise<void>;
  saveTarget(target: Target): Promise<Target>;
} | null>(null);
export function WorkbenchProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<WorkbenchState>(initialState);
  const projectId = useCurrentProjectId();
  const [syncError, setSyncError] = useState("");
  const [datasetError, setDatasetError] = useState("");
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    setState(initialState());
    setSyncError("");
    setDatasetError("");
    // Never substitute demo datasets when the backend is empty or unavailable.
    void executionPages<Dataset>(projectId, "datasets").then(datasets => {
      if (active) setState(s => ({ ...s, datasets }));
    }).catch(e => { if (active) setDatasetError((e as Error).message); });
    void Promise.all([executionPages<Environment>(projectId, "environments"), executionPages<Target>(projectId, "targets")]).then(([environments, targets]) => {
      if (active) setState(s => ({...s, environments, targets}));
    }).catch(e => { if (active) setDatasetError("Environment/target loading failed: " + (e as Error).message); });
    void executionPages<Scorer>(projectId, "scorers").then(scorers => {
      if(active) setState(s=>({...s, scorers:[...s.scorers.filter(t=>!scorers.some(v=>v.id===t.id)), ...scorers]}));
    }).catch(e=>{if(active)setDatasetError("Evaluator loading failed: "+(e as Error).message);});
    async function refresh() {
      try {
        const response = await executionApi<{items: RemoteRun[]}>(projectId, "runs");
        if (active) {
          setSyncError("");
          setState(s => ({ ...s, evaluations: [
            ...response.items.map(fromRemote).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
            ...s.evaluations.filter(e => !e.remote),
          ] }));
        }
      } catch (e) { if (active) setSyncError((e as Error).message); }
      finally { if (active) timer = setTimeout(refresh, 3000); }
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [projectId]);
  useEffect(() => {
    const timer = setInterval(
      () =>
        setState((current) =>
          current.evaluations.some((e) => e.status === "RUNNING")
            ? {
                ...current,
                evaluations: current.evaluations.map(e => e.remote ? e : advanceEvaluation(e)),
              }
            : current,
        ),
      900,
    );
    return () => clearInterval(timer);
  }, []);
  async function saveScorer(scorer: Scorer) {
    const saved = await executionApi<Scorer>(projectId, `scorers/${encodeURIComponent(scorer.id)}`, {
      method: "POST", headers: {"Content-Type":"application/json"}, body:JSON.stringify(scorer),
    });
    setState(s=>({...s, scorers:s.scorers.some(v=>v.id===saved.id)?s.scorers.map(v=>v.id===saved.id?saved:v):[...s.scorers,saved]}));
    return saved;
  }
  async function saveDataset(dataset: Dataset) {
    const saved = await executionApi<Dataset>(projectId, `datasets/${encodeURIComponent(dataset.id)}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dataset),
    });
    setState(s => ({ ...s, datasets: s.datasets.some(d => d.id === saved.id)
      ? s.datasets.map(d => d.id === saved.id ? saved : d) : [...s.datasets, saved] }));
    return saved;
  }
  async function saveEnvironment(environment: Environment) {
    const {version, publishedAt, ...config} = environment.versions.at(-1)!;
    const saved = await executionApi<Environment>(projectId, `environments/${encodeURIComponent(environment.id)}`, {
      method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({config, revision:environment.revision}),
    });
    setState(s => ({...s, environments:s.environments.some(e=>e.id===saved.id) ? s.environments.map(e=>e.id===saved.id?saved:e) : [...s.environments,saved]}));
  }
  async function saveTarget(target: Target) {
    const saved = await executionApi<Target>(projectId, `targets/${encodeURIComponent(target.id)}`, {
      method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(target),
    });
    setState(s => ({...s, targets:s.targets.some(t=>t.id===saved.id)
      ? s.targets.map(t=>t.id===saved.id?saved:t) : [...s.targets,saved]}));
    return saved;
  }
  async function archiveResource(collection:"datasets"|"scorers"|"environments"|"targets",id:string) {
    await executionApi(projectId,`catalog/${collection}/${encodeURIComponent(id)}`,{method:'DELETE'});
    setState(s=>({...s,[collection]:s[collection].filter(v=>v.id!==id)}));
  }
  return <Context value={{ archiveResource, state, setState, saveScorer, saveDataset, saveEnvironment, saveTarget }}>{datasetError && <p role="alert" className="px-6 py-2 text-sm text-destructive">Dataset loading failed: {datasetError}. Reload to retry.</p>}{syncError && <p role="alert" className="px-6 py-2 text-sm text-destructive">Live evaluation sync: {syncError}. Retrying…</p>}{children}</Context>;
}
export function useWorkbench() {
  const value = useContext(Context);
  if (!value) throw new Error("WorkbenchProvider is required.");
  return value;
}
