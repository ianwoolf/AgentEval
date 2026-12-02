/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { AgentRegistryAdmin } from "./agent-registry-admin";

afterEach(cleanup);

it("imports endpoint and profile defaults, then saves address and credential references together", async () => {
  const profile = { image: "codex:1", model: "glm", base_url: "https://provider.test/v1", secret: "provider-token" };
  const original = {
    revision: "bootstrap:1", source: "environment",
    registry: { targets: { hermes: "http://old.test/invoke" }, target_secrets: {}, runtime_profiles: { glm: profile } },
  };
  const request = vi.fn(async (_token: string, _path: string, method?: string, body?: unknown) =>
    method === "PUT" ? { ...(body as object), revision: "1:1", source: "es" } : original);
  render(<AgentRegistryAdmin token="test" request={async <T,>(...args: Parameters<typeof request>) => await request(...args) as T} />);
  const user = userEvent.setup();
  const url = await screen.findByLabelText("Endpoint URL");
  await user.clear(url);
  await user.type(url, "https://hermes.test/invoke");
  await user.type(screen.getByLabelText("Access Secret name", { exact: true }), "hermes-token");
  await user.click(screen.getByRole("button", { name: "Save to Elasticsearch" }));
  await screen.findByText("Agent configuration saved to Elasticsearch.");
  expect(request).toHaveBeenLastCalledWith("test", "agent-registry", "PUT", {
    revision: "bootstrap:1",
    registry: { targets: { hermes: "https://hermes.test/invoke" }, target_secrets: { hermes: "hermes-token" }, runtime_profiles: { glm: profile } },
  });
});
