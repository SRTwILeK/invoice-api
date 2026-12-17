// A. Connection and identity: reachability, GET /me, GET /capabilities, API version, contract revision and the
// environment as the server reports it. Two requests in total; every other suite reuses them.

import type { RunContext } from "../context.ts";
import { at, fail, judgeNoResponse, judgeSuccess, normalizeVersion, pass, skip, statusText, type SuiteDefinition } from "./common.ts";

/** Identity fields the tools rely on. The contract does not mark them required, so the runner checks them. */
const IDENTITY_FIELDS = ["key.environment", "key.access_model", "key.scopes", "api.version", "api.contract"];

export const connectionSuite: SuiteDefinition = {
  id: "connection",
  title: "Connection and identity",
  description: "Server reachability, GET /me and GET /capabilities with the configured key, their schemas, the API version, the contract revision and the environment the server reports. Network, TLS, authentication and API failures are reported separately.",
  negative: false,
  writes: false,
  plan: () => [
    {
      id: "connection.reachability",
      title: "API server is reachable",
      async run(ctx: RunContext) {
        const { exchange } = await ctx.me();
        const expected = "an HTTP response from the API";
        const early = judgeNoResponse(exchange, expected);
        if (early) return early;
        const res = exchange.result.kind === "response" ? exchange.result.response : undefined;
        if (!res) return fail("network", "No response.", { expected });
        if (res.status >= 300 && res.status < 400) return fail("unexpected-response", "The server answered with a redirect (not followed): check the base URL.", { expected, actual: statusText(res), exchange });
        return pass(`${statusText(res)} in ${res.durationMs} ms`, { expected, exchange, checks: ["TLS and HTTP connection established", `answered ${statusText(res)}`] });
      },
    },
    {
      id: "connection.me",
      title: "GET /me returns the key's identity",
      async run(ctx) {
        const { exchange } = await ctx.me();
        return judgeSuccess(exchange, {
          expected: "HTTP 200 with an identity that matches the contract",
          body: (json) => {
            const missing = IDENTITY_FIELDS.filter((f) => at(json, f) === undefined);
            return {
              problems: missing.length > 0 ? [`Identity fields the tools rely on are missing: ${missing.join(", ")}.`] : [],
              checks: [`identity fields present: ${IDENTITY_FIELDS.join(", ")}`],
            };
          },
        });
      },
    },
    {
      id: "connection.capabilities",
      title: "GET /capabilities returns the key's capabilities",
      async run(ctx) {
        const { exchange } = await ctx.capabilities();
        return judgeSuccess(exchange, { expected: "HTTP 200 with capabilities that match the contract" });
      },
    },
    {
      id: "connection.api-version",
      title: "API version matches the selected contract",
      async run(ctx) {
        const { identity, exchange } = await ctx.requireAuthenticated();
        const contract = normalizeVersion(ctx.registry.contract.apiVersion);
        const server = normalizeVersion(identity.api.version);
        const expected = `API version ${contract ?? "(not stated by the specification)"}`;
        if (server === undefined) return skip("not-verifiable", "GET /me does not report api.version.", { expected, exchange });
        if (contract === undefined) return skip("not-verifiable", "The selected specification states no API version.", { expected, exchange });
        if (server !== contract) return fail("contract-mismatch", `The server reports API ${server}; the selected contract is for ${contract}.`, { expected, actual: `API version ${server}`, exchange });
        return pass(`API version ${server}`, { expected, exchange, checks: [`GET /me api.version = ${identity.api.version ?? ""}`] });
      },
    },
    {
      id: "connection.contract-revision",
      title: "Contract revision matches the selected specification",
      async run(ctx) {
        const { identity, exchange } = await ctx.requireAuthenticated();
        const selected = ctx.registry.contract.revision;
        const server = identity.api.contract;
        const expected = `contract revision ${selected ?? "(not stated)"}`;
        if (server === undefined) return skip("not-verifiable", "GET /me does not report api.contract.", { expected, exchange });
        if (selected === undefined) return skip("not-verifiable", "The selected specification has no revision (info.version).", { expected, exchange });
        if (server !== selected) {
          return fail("contract-mismatch", `The server runs contract revision ${server}; the selected specification is ${selected}. Contract validation in this run uses ${selected}; update the specification (or the server) so both agree.`, { expected, actual: `contract revision ${server}`, exchange });
        }
        return pass(`contract revision ${server}`, { expected, exchange, checks: [`GET /me api.contract = ${server}`, `specification info.version = ${selected}`] });
      },
    },
    {
      id: "connection.environment",
      title: "Server confirms the connection's environment",
      async run(ctx) {
        const { identity, exchange } = await ctx.requireAuthenticated();
        const env = ctx.environment;
        const caps = await ctx.capabilities();
        const capsEnv = caps.capabilities?.environment;
        const expected = `${env.toUpperCase()} in GET /me and GET /capabilities`;
        const problems: string[] = [];
        if (identity.key.environment !== env) problems.push(`GET /me key.environment is ${identity.key.environment ?? "missing"}`);
        if (caps.capabilities && capsEnv !== env) problems.push(`GET /capabilities environment is ${capsEnv ?? "missing"}`);
        const actual = `GET /me: ${identity.key.environment ?? "–"}; GET /capabilities: ${caps.capabilities ? (capsEnv ?? "–") : "not available"}`;
        if (problems.length > 0) return fail("unexpected-response", `The server reports another environment than the connection's (${env.toUpperCase()}): ${problems.join("; ")}.`, { expected, actual, exchange });
        return pass(actual, { expected, exchange, checks: [`GET /me key.environment = ${env}`, caps.capabilities ? `GET /capabilities environment = ${env}` : "GET /capabilities not available: checked GET /me only"] });
      },
    },
  ],
};
