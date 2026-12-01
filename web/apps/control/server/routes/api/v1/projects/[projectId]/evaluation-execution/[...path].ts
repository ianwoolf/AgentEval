import { readBoundedBody } from "../../../../../../evaluation/request-body";
import { defineHandler } from "nitro";
import { ProjectService } from "../../../../../../projects/project-service";

/** Browser credentials terminate here; backend credentials never reach the client. */
export default defineHandler(async (event) => {
  const request = event.req;
  const url = new URL(request.url);
  if (!["GET", "POST", "PATCH", "DELETE"].includes(request.method)) return new Response("Method not allowed", { status: 405 });
  if (request.method !== "GET" && request.headers.get("origin") !== url.origin) {
    return new Response("Invalid origin", { status: 403 });
  }
  let projectId: string;
  try { ({ projectId } = await new ProjectService().resolve(request)); }
  catch { return Response.json({ detail: "Authentication or project access denied" }, { status: 403 }); }
  const path = event.context.params?.path ?? "";
  const readPath = /^(uploads|config|evaluation-datasets(?:\/[A-Za-z0-9_.-]+\/export)?|guardrail-instances|targets(?:\/[A-Za-z0-9_.-]+\/(?:config|runs))?|environments(?:\/[A-Za-z0-9_.-]+(?:\/versions\/[1-9][0-9]*)?)?|runs(?:\/eval-[a-z0-9-]+)?|datasets(?:\/[A-Za-z0-9_.-]+(?:\/versions\/[1-9][0-9]*)?)?|experiments\/[A-Za-z0-9_.-]+(?:\/samples)?|traces|scores)$/;
  const writePath = /^targets\/[A-Za-z0-9_.-]+\/(?:config|configuration|runs|run-comparison|benchmark-upload)$|^environments\/[A-Za-z0-9_.-]+$|^evaluation-datasets\/[A-Za-z0-9_.-]+$|^uploads$|^datasets\/[A-Za-z0-9_.-]+$|^runs$/;
  const managedRead = /^(?:agent-runtime-profiles|targets\/[A-Za-z0-9_.-]+(?:\/versions|\/instance(?:\/logs)?|\/debug\/conversations(?:\/chat-[a-f0-9]{32}(?:\/turns\/[a-f0-9]{32})?)?)?)$/;
  const managedWrite = /^targets\/[A-Za-z0-9_.-]+(?:\/instance(?:\/invoke)?|\/debug\/conversations(?:\/chat-[a-f0-9]{32}\/messages)?)?$/;
  const agentRead = /^agent-v2\/(?:configurations|datasets|target-types|catalog\/(?:targets|benchmarks|evaluators|environments))$/;
  const agentWrite = /^agent-v2\/(?:configurations\/[A-Za-z0-9_.-]+|datasets\/[A-Za-z0-9_.-]+(?:\/runs)?|target-types\/(?:benchmarks|evaluators)\/[A-Za-z0-9_.-]+)$/;
  const allowed = request.method === 'DELETE' ? /^targets\/[A-Za-z0-9_.-]+\/instance$/.test(path)
    : request.method === 'GET' ? readPath.test(path) || managedRead.test(path) || agentRead.test(path)
    : writePath.test(path) || (request.method === 'POST' && (managedWrite.test(path) || agentWrite.test(path)));
  if (!allowed) return new Response("Not found", { status: 404 });
  if (request.method === "PATCH" && !/^environments\/[A-Za-z0-9_.-]+$/.test(path)) return new Response("Method not allowed", {status:405});
  const token = process.env.EVAL_TRIGGER_TOKEN;
  if (!token) return Response.json({ detail: "Evaluation backend is not configured" }, { status: 503 });
  try {
    let body: ArrayBuffer | undefined;
    const binaryUpload = path === "uploads" || path.endsWith("/benchmark-upload");
    if (request.method !== "GET") {
      try { body = await readBoundedBody(request, binaryUpload || path.startsWith("datasets/") ? 8_000_000 : 40000); }
      catch { return Response.json({detail: "Request too large"}, {status: 413}); }
    }
    const query = new URLSearchParams();
    for (const key of ["offset", "limit", "evaluation_id", "dataset_id", "dataset_version", "target_id", "config_revision"]) {
      const value = url.searchParams.get(key);
      if (value !== null) query.set(key, value);
    }
    if (path === "evaluation-datasets" && url.searchParams.get("include_legacy") === "true") {
      query.set("include_legacy", "true");
    }
    const response = await fetch(`${process.env.EVAL_EXECUTION_API_URL ?? "http://127.0.0.1:18001"}/api/v1/evaluations/${path}${query.size ? `?${query}` : ""}`, {
      method: request.method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": binaryUpload ? "application/octet-stream" : "application/json", "X-Project-ID": projectId,
        ...(path === "uploads" ? {"X-Upload-Filename": request.headers.get("x-upload-filename") ?? ""} : {}),
        "Idempotency-Key": request.headers.get("idempotency-key") ?? "" },
      ...(body === undefined ? {} : {body}), signal: AbortSignal.timeout(path.endsWith('/messages') || path.endsWith('/invoke') ? 330000 : 30000),
    });
    if (request.method === "GET" && path.endsWith("/export") && response.ok) {
      return new Response(response.body, { headers: {
        "Content-Type": response.headers.get("content-type") ?? "application/octet-stream",
        "Content-Disposition": response.headers.get("content-disposition") ?? "attachment",
        "Cache-Control": "no-store",
      }});
    }
    return new Response(await response.text(), { status: response.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  } catch { return Response.json({ detail: "Evaluation backend is unavailable" }, { status: 502 }); }
});
