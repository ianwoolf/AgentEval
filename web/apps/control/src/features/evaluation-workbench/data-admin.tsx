import { useEffect, useState } from "react";
import { Button, ErrorText, Field, Select, Table } from "./ui";

type Request = <T>(token: string, path: string, method?: string, body?: unknown) => Promise<T>;
type Resource = "benchmarks" | "evaluators" | "targets";
type TargetType = "guardrail" | "agent" | "workflow";
type Item = { id: string; name: string; target_type?: TargetType; locked?: boolean; revision?: string };
type Plan = {
  dataset_id: string;
  dataset: {
    name: string;
    benchmarks: { dataset_id: string; dataset_version: number; evaluators: { scorer_id: string; scorer_version: number }[] }[];
  };
  defaults: { environment_id: string; environment_version: number };
  blockers: string[];
  completed: boolean;
  preview: string;
};
const labels = { guardrail: "Guardrail", agent: "Agent", workflow: "Workflow" };

export function DataAdmin({ token, request }: { token: string; request: Request }) {
  const [resource, setResource] = useState<Resource>("benchmarks");
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState<Item[]>([]);
  const [edits, setEdits] = useState<Record<string, TargetType>>({});
  const [targetType, setTargetType] = useState<"agent" | "workflow">("agent");
  const [selection, setSelection] = useState("");
  const [plan, setPlan] = useState<Plan>();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setItems([]);
    request<{items: Item[]; total: number}>(token, `data/${resource}?offset=${offset}`)
      .then(page => { if (active) { setItems(page.items); setTotal(page.total); } })
      .catch(err => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [request, token, resource, offset]);

  async function save(item: Item) {
    setBusy(true);
    setError("");
    try {
      const result = await request<Item>(token, `data/types/${resource}/${encodeURIComponent(item.id)}`, "POST",
        { target_type: edits[item.id], revision: item.revision });
      setItems(previous => previous.map(row => row.id === item.id ? { ...row, ...result, id: row.id } : row));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function migrate(apply: boolean) {
    setBusy(true);
    setError("");
    if (!apply) setPlan(undefined);
    try {
      const result = await request<Plan>(token, `data/migration/${encodeURIComponent(selection)}`, "POST",
        { target_type: targetType, ...(apply && plan ? { preview: plan.preview } : {}) });
      setPlan(result);
    } catch (err) {
      setPlan(undefined);
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function changePage(next: number) {
    setOffset(next);
    setSelection("");
    setPlan(undefined);
    setEdits({});
  }

  return <div className="space-y-4">
    <Field label="Data management">
      <Select value={resource} disabled={busy} onChange={event => {
        setResource(event.target.value as Resource);
        changePage(0);
      }}>
        <option value="benchmarks">Benchmark types</option>
        <option value="evaluators">Evaluator types</option>
        <option value="targets">Agent v1 → v2 migration</option>
      </Select>
    </Field>
    <ErrorText message={error}/>
    {loading ? <p>Loading records…</p> : resource === "targets" ? <>
      <p className="text-sm text-muted-foreground">Set the Benchmark and Evaluator types first. Migration creates a v2 Dataset and target defaults from the published versions in the legacy configuration.</p>
      <div className="grid items-end gap-3 sm:grid-cols-3">
        <Field label="Legacy Agent target"><Select disabled={busy} value={selection} onChange={event => {
          setSelection(event.target.value); setPlan(undefined);
        }}>
          <option value="">Select a target</option>
          {items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </Select></Field>
        <Field label="Destination type"><Select disabled={busy} value={targetType} onChange={event => {
          setTargetType(event.target.value as "agent" | "workflow"); setPlan(undefined);
        }}>
          <option value="agent">Agent</option><option value="workflow">Workflow</option>
        </Select></Field>
        <Button variant="outline" disabled={!selection || busy} onClick={() => void migrate(false)}>Preview migration</Button>
      </div>
      {plan && <div className="space-y-3 rounded border p-3">
        <div className="text-sm"><strong>{plan.dataset.name}</strong> · {plan.dataset_id}<br/>
          Runner profile {plan.defaults.environment_id} · v{plan.defaults.environment_version}</div>
        <Table><thead><tr><th>Benchmark</th><th>Evaluators</th></tr></thead><tbody>
          {plan.dataset.benchmarks.map(row => <tr key={row.dataset_id}>
            <td>{row.dataset_id} · v{row.dataset_version}</td>
            <td>{row.evaluators.map(pin => `${pin.scorer_id} · v${pin.scorer_version}`).join(", ") || "No pinned evaluators"}</td>
          </tr>)}
        </tbody></Table>
        {!!plan.blockers.length && <ul className="list-disc pl-5 text-sm text-destructive">
          {plan.blockers.map((message, i) => <li key={i}>{message}</li>)}
        </ul>}
        {plan.completed ? <p role="status">Migration complete.</p> :
          <Button disabled={busy || !!plan.blockers.length} onClick={() => void migrate(true)}>Create v2 Dataset and defaults</Button>}
      </div>}
    </> : <>
      <p className="text-sm text-muted-foreground">Types control where resources can be selected. A type change can affect existing Dataset compatibility.</p>
      <Table><thead><tr><th>Resource</th><th>Target type</th><th>Action</th></tr></thead><tbody>
        {items.map(item => <tr key={item.id}>
          <td>{item.name}<div className="font-mono text-xs text-muted-foreground">{item.id}</div></td>
          <td><Select aria-label={`Type for ${item.name}`} disabled={busy || item.locked}
            value={edits[item.id] ?? item.target_type ?? "guardrail"} onChange={event => {
              const type = event.target.value as TargetType;
              setEdits(previous => ({ ...previous, [item.id]: type }));
            }}>
            {Object.entries(labels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </Select></td>
          <td>{item.locked ? "Direct Guardrail Scan" :
            <Button variant="outline" disabled={busy || !edits[item.id] || edits[item.id] === item.target_type}
              onClick={() => void save(item)}>Save type</Button>}</td>
        </tr>)}
      </tbody></Table>
      {!items.length && <p>No records on this page.</p>}
    </>}
    <div className="flex gap-2">
      <Button variant="outline" disabled={busy || loading || !offset} onClick={() => changePage(offset - 100)}>Previous</Button>
      <Button variant="outline" disabled={busy || loading || offset >= 9900 || offset + 100 >= total}
        onClick={() => changePage(offset + 100)}>Next</Button>
    </div>
  </div>;
}
