import { useEffect, useState, type FormEvent } from "react";
import { evaluationRuntime } from "./runtime";
import { Button, ErrorText, Field, Input } from "./ui";

type Endpoint = { id: string; url: string; secret: string };
type Profile = {
  image: string;
  model: string;
  base_url: string;
  secret: string;
  access_secret?: string;
  cli_version?: string;
};
type ProfileRow = Profile & { id: string };
type Registry = {
  targets: Record<string, string>;
  target_secrets: Record<string, string>;
  runtime_profiles: Record<string, Profile>;
};
type RegistryResponse = { registry: Registry; revision: string; source: "environment" | "es" };
type Request = <T>(token: string, path: string, method?: string, body?: unknown) => Promise<T>;

const profileFields: { key: keyof ProfileRow; label: string; optional?: boolean; placeholder?: string }[] = [
  { key: "id", label: "Model ID" },
  { key: "model", label: "Provider model" },
  { key: "image", label: "Container image" },
  { key: "base_url", label: "Provider base URL", placeholder: "https://provider.example/v1" },
  { key: "secret", label: "Provider Secret name" },
  { key: "access_secret", label: "Agent access Secret name", optional: true, placeholder: "codex-agent-token" },
  { key: "cli_version", label: "Codex CLI version", optional: true },
];

export function AgentRegistryAdmin({ token, request }: { token: string; request: Request }) {
  const [saved, setSaved] = useState<RegistryResponse | null>(null);
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function apply(value: RegistryResponse) {
    const { targets, target_secrets, runtime_profiles } = value.registry;
    const ids = new Set([...Object.keys(targets), ...Object.keys(target_secrets)]);
    setEndpoints(Array.from(ids, id => ({ id, url: targets[id] ?? "", secret: target_secrets[id] ?? "" })));
    setProfiles(Object.entries(runtime_profiles).map(([id, profile]) => ({ id, ...profile })));
    setSaved(value);
  }

  async function refresh() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      apply(await request<RegistryResponse>(token, "agent-registry"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { void refresh(); }, [token, request]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!saved || busy) return;
    setNotice("");
    setError("");
    const endpointIds = endpoints.map(row => row.id.trim());
    const modelIds = profiles.map(row => row.id.trim());
    if (new Set(endpointIds).size !== endpointIds.length || new Set(modelIds).size !== modelIds.length) {
      setError("Target IDs and model IDs must be unique within their sections.");
      return;
    }
    if (endpoints.some(row => !row.url.trim() && !row.secret.trim())) {
      setError("Enter an endpoint URL or Secret name for each target, or remove the empty row.");
      return;
    }

    const registry: Registry = {
      targets: Object.fromEntries(endpoints.filter(row => row.url.trim()).map(row => [row.id.trim(), row.url.trim()])),
      target_secrets: Object.fromEntries(endpoints.filter(row => row.secret.trim()).map(row => [row.id.trim(), row.secret.trim()])),
      runtime_profiles: Object.fromEntries(profiles.map(({ id, image, model, base_url, secret, access_secret, cli_version }) => [
        id.trim(),
        {
          image: image.trim(), model: model.trim(), base_url: base_url.trim(), secret: secret.trim(),
          ...(access_secret?.trim() ? { access_secret: access_secret.trim() } : {}),
          ...(cli_version?.trim() ? { cli_version: cli_version.trim() } : {}),
        },
      ])),
    };
    setBusy(true);
    try {
      apply(await request<RegistryResponse>(token, "agent-registry", "PUT", { revision: saved.revision, registry }));
      setNotice("Agent configuration saved to Elasticsearch.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <form onSubmit={save} className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 className="font-semibold">Agent configuration</h2>
        <p className="text-sm text-muted-foreground">
          Project {evaluationRuntime().projectId}
          {saved && (saved.source === "es" ? " · Elasticsearch" : " · Deployment defaults")}
        </p>
      </div>
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void refresh()}>Reload</Button>
        <Button type="submit" size="sm" disabled={busy || !saved}>{saved?.source === "environment" ? "Save to Elasticsearch" : "Save configuration"}</Button>
      </div>
    </div>
    <ErrorText message={error} />
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {saved?.source === "environment" && <p className="text-sm text-muted-foreground">Save to import these settings for this project.</p>}
    {saved && <fieldset disabled={busy} className="min-w-0 space-y-4">
      <section aria-label="External agents" className="space-y-2 rounded-md border p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">External agents</h3>
            <p className="text-xs text-muted-foreground">Connect an HTTP, Hermes, or A2A target by its existing Target ID. Secret names refer to Kubernetes Secrets with a token key.</p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => setEndpoints([...endpoints, { id: "", url: "", secret: "" }])}>Add endpoint</Button>
        </div>
        {endpoints.map((row, index) => <div key={index} className="grid items-end gap-2 rounded-md border p-2 sm:grid-cols-[1fr_2fr_1fr_auto]">
          {([["id", "Target ID"], ["url", "Endpoint URL"], ["secret", "Access Secret name"]] as const).map(([key, label]) =>
            <Field key={key} label={label}>
              <Input value={row[key]} required={key === "id"} type={key === "url" ? "url" : "text"}
                onChange={e => setEndpoints(endpoints.map((item, i) => i === index ? { ...item, [key]: e.target.value } : item))} />
            </Field>)}
          <Button type="button" variant="ghost" aria-label={`Remove endpoint ${row.id || index + 1}`}
            onClick={() => setEndpoints(endpoints.filter((_, i) => i !== index))}>Remove</Button>
        </div>)}
      </section>
      <section aria-label="Managed runtime profiles" className="space-y-2 rounded-md border p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Managed Agent profiles</h3>
            <p className="text-xs text-muted-foreground">Publish a new Agent version to adopt an updated profile. Managed Codex runs in Kubernetes.</p>
          </div>
          <Button type="button" variant="outline" size="sm"
            onClick={() => setProfiles([...profiles, { id: "", model: "", image: "", base_url: "", secret: "" }])}>Add profile</Button>
        </div>
        {profiles.map((row, index) => <div key={index} className="grid items-end gap-2 rounded-md border p-2 sm:grid-cols-2 lg:grid-cols-4">
          {profileFields.map(({ key, label, optional, placeholder }) => <Field key={key} label={label}>
            <Input value={row[key] ?? ""} placeholder={placeholder} required={!optional} type={key === "base_url" ? "url" : "text"}
              onChange={e => setProfiles(profiles.map((item, i) => i === index ? { ...item, [key]: e.target.value } : item))} />
          </Field>)}
          <Button type="button" variant="ghost" aria-label={`Remove profile ${row.id || index + 1}`}
            onClick={() => setProfiles(profiles.filter((_, i) => i !== index))}>Remove</Button>
        </div>)}
      </section>
    </fieldset>}
  </form>;
}
