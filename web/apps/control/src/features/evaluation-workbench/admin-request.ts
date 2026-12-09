import { evaluationRuntime } from "./runtime";

export async function adminRequest<T>(token: string, path: string, method = "GET", body?: unknown): Promise<T> {
  const { apiBase, projectId } = evaluationRuntime();
  const response = await fetch(apiBase.replace(/\/$/, "") + "/admin/" + path, {
    method,
    cache: "no-store",
    headers: { ...(token ? {Authorization: "Bearer " + token} : {}), "X-Project-ID": projectId, ...(body === undefined ? {} : {"Content-Type": "application/json"}) },
    ...(body === undefined ? {} : {body: JSON.stringify(body)}),
  });
  const data = response.status === 204 ? undefined : await response.json().catch(() => undefined);
  if (!response.ok) {
    const details = data?.detail;
    const message = Array.isArray(details) ? details.map(issue =>
      `${issue.loc.slice(2).join(".")}: ${issue.msg}`).join(" · ") : details;
    throw Object.assign(new Error(typeof message === "string" ? message : "Management request failed."), {status:response.status});
  }
  return data;
}
