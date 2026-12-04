import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";

const CODE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const { GET: getCompanies, POST: postCompanies } = await import("../../src/app/api/companies/route.ts");
const { GET: getDiagnostics } = await import("../../src/app/api/diagnostics/route.ts");
const { GET: getProjects, POST: postProjects } = await import("../../src/app/api/projects/route.ts");
const { GET: getTraining, POST: postTraining } = await import("../../src/app/api/training/route.ts");

async function withTempRoot(fn) {
  const root = mkdtempSync(path.join(tmpdir(), "career-ops-ops-test-"));
  mkdirSync(path.join(root, "data"), { recursive: true });
  mkdirSync(path.join(root, "config"), { recursive: true });
  const prevRoot = process.env.CAREER_OPS_ROOT;
  const prevCodeRoot = process.env.CAREER_OPS_CODE_ROOT;
  const prevTracker = process.env.CAREER_OPS_TRACKER;
  const prevProfile = process.env.CAREER_OPS_PROFILE;
  process.env.CAREER_OPS_ROOT = root;
  process.env.CAREER_OPS_CODE_ROOT = CODE_ROOT;
  delete process.env.CAREER_OPS_TRACKER;
  delete process.env.CAREER_OPS_PROFILE;
  try {
    await fn(root);
  } finally {
    if (prevRoot === undefined) delete process.env.CAREER_OPS_ROOT;
    else process.env.CAREER_OPS_ROOT = prevRoot;
    if (prevCodeRoot === undefined) delete process.env.CAREER_OPS_CODE_ROOT;
    else process.env.CAREER_OPS_CODE_ROOT = prevCodeRoot;
    if (prevTracker === undefined) delete process.env.CAREER_OPS_TRACKER;
    else process.env.CAREER_OPS_TRACKER = prevTracker;
    if (prevProfile === undefined) delete process.env.CAREER_OPS_PROFILE;
    else process.env.CAREER_OPS_PROFILE = prevProfile;
    rmSync(root, { recursive: true, force: true });
  }
}

function postJson(handler, url, payload) {
  return handler(
    new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    }),
  );
}

test("companies GET aggregates tracker + funding and POST manages blacklist atomically", async () => {
  await withTempRoot(async (root) => {
    writeFileSync(
      path.join(root, "data", "applications.md"),
      `| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|-----|------|-------|--------|-----|--------|-------|
| 1 | 2026-11-01 | Acme AI | Web | ML Engineer | 4.5/5 | Applied | ✅ | [001](../reports/001-acme.md) | ok |
`,
      "utf8",
    );
    writeFileSync(
      path.join(root, "funding.json"),
      JSON.stringify({ "acme ai": { stage: "Series B", total_funding: "$50M" } }),
      "utf8",
    );

    const res = await getCompanies();
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.companies.length, 1);
    assert.equal(data.companies[0].stage, "Series B");
    assert.equal(data.companies[0].isBlacklisted, false);

    assert.equal((await postJson(postCompanies, "http://fixture.invalid/api/companies", { company: "Bad\nCorp", action: "blacklist" })).status, 400);
    const bl = await postJson(postCompanies, "http://fixture.invalid/api/companies", { company: "Acme AI", action: "blacklist" });
    assert.equal(bl.status, 200);
    assert.match(readFileSync(path.join(root, "data", "blacklist.md"), "utf8"), /Acme AI/);

    const ubl = await postJson(postCompanies, "http://fixture.invalid/api/companies", { company: "Acme AI", action: "unblacklist" });
    assert.equal(ubl.status, 200);
    assert.doesNotMatch(readFileSync(path.join(root, "data", "blacklist.md"), "utf8"), /Acme AI/);
  });
});

test("diagnostics GET reports runtime and CAREERS_OPS_PROFILE state", async () => {
  await withTempRoot(async (root) => {
    writeFileSync(path.join(root, "cv.md"), "# CV\n", "utf8");
    const customProfile = path.join(root, "custom-profile.yml");
    writeFileSync(customProfile, "candidate:\n  name: Test\n", "utf8");
    process.env.CAREER_OPS_PROFILE = customProfile;

    const res = await getDiagnostics();
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.root, root);
    const profileCheck = data.checks.find((c) => c.name.includes("Targeting Profile"));
    assert.equal(profileCheck.status, "ok");
  });
});

test("projects GET returns [] when missing (no fabricated seeds) and POST validates URL scheme", async () => {
  await withTempRoot(async (root) => {
    const emptyRes = await getProjects();
    assert.equal(emptyRes.status, 200);
    assert.deepEqual(await emptyRes.json(), { projects: [] });

    const badUrl = await postJson(postProjects, "http://fixture.invalid/api/projects", {
      name: "Proj",
      link: "javascript:alert(1)",
    });
    assert.equal(badUrl.status, 400);

    const okRes = await postJson(postProjects, "http://fixture.invalid/api/projects", {
      name: "Rate Limiter",
      description: "Token bucket middleware",
      skills: "Go, Redis",
      metrics: "Handled 20k RPS",
      link: "https://github.com/example/limiter",
    });
    assert.equal(okRes.status, 200);
    const stored = JSON.parse(readFileSync(path.join(root, "data", "projects.json"), "utf8"));
    assert.equal(stored.length, 1);
    assert.deepEqual(stored[0].skills, ["Go", "Redis"]);
  });
});

test("training GET/POST reads and appends sanitized TSV rows", async () => {
  await withTempRoot(async () => {
    assert.equal((await postJson(postTraining, "http://fixture.invalid/api/training", { platform: "", subject: "Algorithms" })).status, 400);

    const ok = await postJson(postTraining, "http://fixture.invalid/api/training", {
      platform: "CodeSignal\tPro",
      subject: "Backend\nArchitecture",
      score: "600/600",
      status: "Passed",
      notes: "Clean\trun",
    });
    assert.equal(ok.status, 200);

    const listRes = await getTraining();
    assert.equal(listRes.status, 200);
    const data = await listRes.json();
    assert.equal(data.assessments.length, 1);
    assert.equal(data.assessments[0].platform, "CodeSignal Pro");
    assert.equal(data.assessments[0].subject, "Backend Architecture");
    assert.equal(data.assessments[0].notes, "Clean run");
  });
});
