// @vitest-environment node

import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { describe, expect, test, vi } from "vitest";

interface Step {
  id?: string;
  if?: string;
  run?: string;
  uses?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
}

interface Job {
  steps: Step[];
  needs?: string | string[];
  if?: string;
}

const { jobs } = parse(await readFile(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8")) as {
  jobs: {
    changes: Job & { outputs: Record<string, string> };
    build: Job;
    test: Job & { strategy: { matrix: { shard: number[] } } };
    deploy: Job;
  };
};

const published = "1".repeat(40);
const before = "2".repeat(40); // The immediately preceding push may have failed or been cancelled.
const head = "3".repeat(40);
const success = { head_sha: published, head_branch: "main", event: "push", conclusion: "success" };

function directory(path: string, digit: string) {
  return { path, type: "tree", mode: "040000", sha: digit.repeat(40) };
}

const data = directory("data", "a");
const updated = directory("data", "b");
const docs = directory("docs", "c");
const src = directory("src", "d");
const manifest = { path: "package.json", type: "blob", mode: "100644", sha: "e".repeat(40) };
const previous = [data, docs, manifest, src];
const current = [updated, docs, manifest, src];

async function classify(options: {
  eventName?: string;
  forced?: boolean;
  before?: string;
  runs?: unknown[];
  tree?: unknown[];
  truncated?: boolean;
  offline?: boolean;
} = {}) {
  const request = vi.fn(async (route: string, params: Record<string, string>) => {
    if (options.offline) throw new Error("offline");
    if (route.endsWith("/actions/workflows/{workflow_id}/runs")) {
      return { data: { workflow_runs: options.runs ?? [success] } };
    }
    if (route.endsWith("/git/trees/{tree_sha}") && !("recursive" in params)) {
      if (params.tree_sha === published) return { data: { truncated: false, tree: previous } };
      if (params.tree_sha === head) return { data: { truncated: options.truncated ?? false, tree: options.tree ?? current } };
    }
    throw new Error("Unexpected API request");
  });
  const context = {
    eventName: options.eventName ?? "push",
    sha: head,
    repo: { owner: "owner", repo: "repo" },
    payload: { before: options.before ?? before, forced: options.forced ?? false },
  };
  const outputs = new Map<string, string>();
  const core = { setOutput: outputs.set.bind(outputs), notice: vi.fn(), warning: vi.fn() };
  const script = jobs.changes.steps.find((step) => step.id === "changes")?.with?.script;
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  await new AsyncFunction("github", "context", "core", script)({ request }, context, core);
  return { dataOnly: outputs.get("data_only"), request };
}

describe("Pages change detection", () => {
  test("compares the current root to the last successful main push even after an intervening push", async () => {
    const { dataOnly, request } = await classify();
    expect(dataOnly).toBe("true");
    expect(request).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      workflow_id: "deploy.yml", branch: "main", event: "push", status: "success", per_page: 1,
    }));
    expect(request.mock.calls.map(([, params]) => params.tree_sha).filter(Boolean).sort()).toEqual([published, head]);
  });

  test("allows accompanying documentation changes", async () => {
    const tree = [updated, directory("docs", "f"), manifest, src];
    expect((await classify({ tree })).dataOnly).toBe("true");
  });

  test.each([
    ["manual dispatch", { eventName: "workflow_dispatch" }],
    ["forced push", { forced: true }],
    ["new branch", { before: "0".repeat(40) }],
    ["unchanged range", { before: head }],
    ["API error", { offline: true }],
    ["no successful run", { runs: [] }],
    ["failed run", { runs: [{ ...success, conclusion: "failure" }] }],
    ["truncated root", { truncated: true }],
    ["missing SHA", { tree: [updated, docs, manifest, { ...src, sha: undefined }] }],
    ["unchanged data", { tree: previous }],
    ["removed data", { tree: [docs, manifest, src] }],
    ["data replaced by a file", { tree: [{ ...manifest, path: "data" }, docs, manifest, src] }],
    ["source edit", { tree: [updated, docs, manifest, directory("src", "f")] }],
    ["addition", { tree: [...current, directory("database", "f")] }],
    ["deletion", { tree: [updated, docs, manifest] }],
    ["rename", { tree: [updated, docs, manifest, { ...src, path: "lib" }] }],
    ["mode change", { tree: [updated, docs, { ...manifest, mode: "100755" }, src] }],
  ])("requires the full suite for %s", async (_reason, options) => {
    expect((await classify(options)).dataOnly).toBe("false");
  });
});

// These gates use only boolean operators and equality on strings shared by Actions and JS.
function condition(expression: string | undefined, needs: object, cancelled = false): boolean {
  if (!expression) throw new Error("Missing workflow condition");
  const body = expression.trim().replace(/^\$\{\{(.*)\}\}$/su, "$1");
  return new Function("needs", "cancelled", `return (${body})`)(needs, () => cancelled);
}

describe("Pages checks and deployment", () => {
  test("builds independently and passes the verified artifact directly to the uploader", async () => {
    const { build } = jobs;
    expect(build.needs).toBeUndefined();
    expect(build.if).toBeUndefined();
    const install = build.steps.findIndex((step) => step.run?.startsWith("npm ci"));
    const site = build.steps.findIndex((step) => step.id === "site");
    expect(install).toBeGreaterThanOrEqual(0);
    expect(install).toBeLessThan(site);
    expect(build.steps[install].if).toBeUndefined();
    expect(build.steps[site].if).toBeUndefined();
    expect(build.steps[site].env?.SOURCE_COMMIT_SHA).toBe("${{ github.sha }}");
    expect(build.steps[site].run).toBe("node --import tsx scripts/build-pages-artifact.ts");
    expect(build.steps[site + 1].uses).toMatch(/^actions\/upload-pages-artifact@/u);
    expect(build.steps[site + 1].with?.path).toBe("${{ steps.site.outputs.artifact_root }}");
    const builder = await readFile(new URL("../scripts/build-pages-artifact.ts", import.meta.url), "utf8");
    expect(builder).toMatch(/await captureCheckoutSource\(.*await buildSite\(.*await verifyCheckoutSource\(.*await appendFile\(/su);
  });

  test("only a positive classification bypasses all shards and the single typecheck", () => {
    expect(jobs.changes.outputs.data_only).toBe("${{ steps.changes.outputs.data_only }}");
    expect(jobs.test.needs).toBe("changes");
    for (const data_only of ["true", "false", ""]) {
      expect(condition(jobs.test.if, { changes: { outputs: { data_only } } })).toBe(data_only !== "true");
    }
    const { steps, strategy } = jobs.test;
    const shards = strategy.matrix.shard;
    expect(shards).toEqual(Array.from({ length: shards.length }, (_, i) => i + 1));
    expect(shards.length).toBeGreaterThan(1);
    const tests = steps.find((step) => step.run?.startsWith("npm test"));
    expect(tests?.run).toBe("npm test -- --shard=${{ matrix.shard }}/" + shards.length);
    expect(tests?.if).toBeUndefined();
    expect(steps.filter((step) => step.run === "npx tsc -b")).toMatchObject([{ if: "matrix.shard == 1" }]);
  });

  test.each([
    ["false", "success", "success", "success", false, true],
    ["true", "success", "success", "skipped", false, true],
    ["false", "success", "success", "skipped", false, false],
    ["", "success", "success", "skipped", false, false],
    ["true", "success", "failure", "skipped", false, false],
    ["true", "failure", "success", "skipped", false, false],
    ["false", "success", "success", "failure", false, false],
    ["false", "success", "success", "cancelled", false, false],
    ["true", "success", "success", "skipped", true, false],
  ])("deployment with data_only=%s, changes=%s, build=%s, tests=%s, cancelled=%s", (data_only, changes, build, tests, cancelled, allowed) => {
    expect(jobs.deploy.needs).toEqual(expect.arrayContaining(["build", "changes", "test"]));
    const needs = {
      changes: { result: changes, outputs: { data_only } },
      build: { result: build },
      test: { result: tests },
    };
    expect(condition(jobs.deploy.if, needs, cancelled)).toBe(allowed);
  });
});
