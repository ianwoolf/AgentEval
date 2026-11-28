import { getAuthToken } from "@/lib/auth-token";
import type { Evaluation, EvaluationSnapshot } from "./contracts";
import { evaluationRuntime } from './runtime';
export interface RemoteRun {
  concurrency?: number;
  concurrency_group?: string | null;
  serial_index?: number;
  group_index?: number;
  execution_mode?: 'legacy' | 'guardrail';
  feature_modes?: {scoring_enabled:boolean;reflection_enabled:boolean;effective_reflection_mode:'real'|'mock'};
  datasets?: Array<{dataset_id:string;dataset_version:number;name:string;sample_count:number;objective?:string;scorer_ids?:string[];input_source?:'published'|'upload'}>;
  scorer_selection?: 'shared'|'dataset';
  runtime?: 'docker' | 'kubernetes';
  container_name?: string | null;
  id: string; name: string; status: Evaluation["status"]; created_at: string;
  snapshot: EvaluationSnapshot; experiment_id: string; completed: number;
  phase: string; sample_count?: number; report_url?: string; error?: string; model_id: string;
  scorer_ids: string[]; scoring_mode: string;
}
export async function executionResponse(project: string, path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  const runtime = evaluationRuntime();
  const token = runtime.standalone ? null : getAuthToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (runtime.standalone) {
    headers.delete('Authorization');
    headers.set('X-Project-ID', runtime.projectId);
  }
  const base = runtime.standalone ? runtime.apiBase.replace(/\/$/, '') : `/api/v1/projects/${encodeURIComponent(project)}/evaluation-execution`;
  const response = await fetch(`${base}/${path}`, { ...init, headers });
  if (!response.ok) {
    const value = await response.json().catch(() => null);
    throw Object.assign(new Error(typeof value?.detail === "string" ? value.detail : "Evaluation request failed"), {status: response.status});
  }
  return response;
}
export async function executionApi<T>(project: string, path: string, init?: RequestInit): Promise<T> {
  return (await executionResponse(project,path,init)).json() as Promise<T>;
}
export function fromRemote(run: RemoteRun): Evaluation {
  return { id: run.id, name: run.name, createdAt: run.created_at, status: run.status,
    snapshot: run.snapshot, results: [], remote: run };
}
export async function executionPages<T>(project: string, path: string): Promise<T[]> {
  const items: T[] = [];
  for (let offset = 0; offset < 10000; offset += 100) {
    const page = await executionApi<{items: T[]; total: number}>(project, `${path}${path.includes("?") ? "&" : "?"}offset=${offset}&limit=100`);
    items.push(...page.items);
    if (items.length >= page.total || page.items.length < 100) return items;
  }
  throw new Error("Too many records. Narrow the query before loading more than 10,000 records.");
}

export type RunEndpoint = {provider:string;guardrail_id:string};
export type EndpointRegistry = {providers:Array<{id:string;name:string;instances:Array<{id:string;name:string;enabled:boolean;address:string}>}>};

export interface TargetRunConfig {
 concurrency?: number;
 version?:number;
 execution_mode?: 'legacy'|'guardrail';
 guardrail_bindings?: EvaluationBinding[];
 scorer_selection?: 'shared'|'dataset';
 datasets?: Array<{dataset_id:string;dataset_version:number}>;
 benchmarks?: Array<{dataset_id:string;dataset_version:number;name:string}>;
 benchmark_names?: Record<string,string>;
 benchmark_dataset_name?: string | null;
 default_endpoint?: RunEndpoint | null;
 id: string; revision: string; dataset_id: string; dataset_version: number;
 environment_id: string; environment_version: number; model_id: string;
 data_source: "published" | "upload"; scoring_mode: "mock" | "installed"; scorer_ids: string[];
}

export interface EvaluationBinding {
 dataset_id:string; dataset_version:number; scorer_id:string; scorer_version:number;
 aspect_id:string; aspect_name:string; label_mapping:Record<string,'safe'|'unsafe'>;
}
