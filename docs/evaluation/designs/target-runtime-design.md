# Target identity and standalone Agent runtime

Target ID identifies a registered executable. A published Target version pins
Agent ID/version, runtime, model reference, prompt ID/version/text, workspace files
and output schema. Configuration changes require a new Agent version. Historical
versions are immutable. Dataset/scorer changes do not publish a Target version.
Running instances pin the version and reject evaluation against stale configuration.
Legacy targets remain explicitly external until a managed configuration is published.

The English Target tab manages identity/configuration/history and standalone
start/status/logs/test input/stop. A dedicated Codex image runs only an Agent server,
without datasets, scorers, collectors, evaluation workers or model proxies. A fresh
Kubernetes Deployment/workspace hosts each start. Images and model credentials
are server-managed; browser requests never supply shell commands or secret values.

Implementation: validate/persist versions; separate evaluation config saves; implement
owned runtime resources and lifecycle; add Target UI; migrate Codex + GLM fixture;
build/deploy images; verify real bare invocation and evaluation integration.

OrbStack remains incompatible with OpenShell Strict sandboxes. The UI explicitly
calls this runtime Kubernetes, not OpenShell. External HTTP/Hermes/A2A endpoints
are inspectable but cannot be started or stopped by this managed Codex launcher.

## Implemented local release

See [runtime details](../../../evaluation-backend/docs/target-runtime.md).
Target `codex-glm-refund-live` v4 pins Agent `codex-refund-agent@2.0.1`, prompt
`codex-refund-prompt@1.1.0`, GLM `glm-4.7`, and Codex CLI `0.153.2`.
The standalone instance is running in Kubernetes; stop/start/debug and three-case
evaluation reuse were verified. External Hermes/A2A lifecycle remains external.
