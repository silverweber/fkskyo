#!/usr/bin/env tsx
/**
 * Zero-API-key, fresh-checkout Judge Verification Script (`npm run verify:judge`)
 *
 * Executes 6 end-to-end deterministic checks in sequence:
 *  1. TypeScript strict typecheck (`npx tsc --noEmit`)
 *  2. Full unit & integration test suite (`npm test`)
 *  3. Production Vite bundle build (`npm run build`)
 *  4. Offline replay verification of the frozen 40-question LLM-vs-fkskyo benchmark (`npm run bench:llm -- --replay`)
 *  5. Live stdio JSON-RPC 2.0 MCP round-trip (`initialize` -> `tools/list` -> `compile_bitemporal_context` -> `simulate_what_if_supersession`)
 *  6. Native `@relate/relate` (`readOnly: true`) sanity queries on ALL 3 committed `.rl` files in `data/`
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Database } from '@relate/relate';

const require = createRequire(import.meta.url);
const REPO_ROOT = process.cwd();

interface StepResult {
  name: string;
  ok: boolean;
  ms: number;
  detail: string;
}

const results: StepResult[] = [];

function runShellStep(name: string, cmd: string, args: string[]): void {
  const t0 = performance.now();
  process.stdout.write(`\n[verify:judge] ▶ ${name}...\n`);
  const res = spawnSync(cmd, args, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      // Explicitly scrub GEMINI_API_KEY during judge verification to prove 100% zero-API-key execution
      GEMINI_API_KEY: '',
    },
  });
  const ms = Number((performance.now() - t0).toFixed(0));
  if (res.status !== 0) {
    results.push({ name, ok: false, ms, detail: `exited with code ${res.status}` });
    throw new Error(`${name} failed with exit code ${res.status}`);
  }
  results.push({ name, ok: true, ms, detail: 'passed' });
}

async function runMcpRoundTrip(): Promise<void> {
  const name = 'MCP stdio JSON-RPC 2.0 round-trip (zero API keys)';
  const t0 = performance.now();
  process.stdout.write(`\n[verify:judge] ▶ ${name}...\n`);
  const tsxCli = require.resolve('tsx/cli');
  const mcpScript = path.join(REPO_ROOT, 'scripts', 'fkskyo-mcp.ts');

  const requests = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'compile_bitemporal_context',
        arguments: {
          task_query: 'Why did BrowserSyncLag hit RelateWasmEngine?',
          valid_as_of: '2026-12-10',
          known_as_of: '2026-12-10',
          token_budget: 180,
        },
      },
    },
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'simulate_what_if_supersession',
        arguments: {
          source_id: 'RelateWasmEngine',
          predicate: 'GOVERNED_BY',
          target_name: 'ADR0999_JudgeVerifySimulation',
          target_kind: 'Decision',
          valid_from: '2026-12-11',
          valid_as_of: '2026-12-10',
          known_as_of: '2026-12-10',
        },
      },
    },
  ];

  const { code, stdout, stderr } = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
    (resolve, reject) => {
      const child = spawn(process.execPath, [tsxCli, mcpScript, '--scenario', 'real-git-history'], {
        cwd: REPO_ROOT,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, GEMINI_API_KEY: '' },
      });
      let out = '';
      let err = '';
      child.stdout.on('data', (c) => {
        out += c.toString('utf8');
      });
      child.stderr.on('data', (c) => {
        err += c.toString('utf8');
      });
      child.on('error', reject);
      child.on('close', (exitCode) => resolve({ code: exitCode, stdout: out, stderr: err }));
      child.stdin.write(`${requests.map((r) => JSON.stringify(r)).join('\n')}\n`);
      child.stdin.end();
    },
  );

  const ms = Number((performance.now() - t0).toFixed(0));
  if (code !== 0) {
    results.push({ name, ok: false, ms, detail: stderr || `exit ${code}` });
    throw new Error(`MCP round-trip failed (${code}): ${stderr}`);
  }

  const lines = stdout
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { id: number; result?: { tools?: unknown[]; content?: Array<{ text: string }> }; error?: unknown });

  if (lines.length !== 4 || lines.some((l) => Boolean(l.error))) {
    throw new Error(`Unexpected MCP responses: ${stdout}`);
  }

  const toolsCount = lines[1].result?.tools?.length ?? 0;
  const compiledPayload = JSON.parse(lines[2].result?.content?.[0]?.text ?? '{}') as { engine?: string; toonPayload?: string };
  const whatIfPayload = JSON.parse(lines[3].result?.content?.[0]?.text ?? '{}') as {
    engine?: string;
    rolledBackCleanly?: boolean;
  };

  if (toolsCount !== 7) {
    throw new Error(`Expected 7 MCP tools, got ${toolsCount}`);
  }
  if (!compiledPayload.toonPayload || !compiledPayload.engine?.includes('relate')) {
    throw new Error(`Unexpected MCP compile payload: ${JSON.stringify(compiledPayload)}`);
  }
  if (whatIfPayload.engine !== '@relate/relate' || whatIfPayload.rolledBackCleanly !== true) {
    throw new Error(`MCP ACID ROLLBACK simulation failed: ${JSON.stringify(whatIfPayload)}`);
  }

  const detail = `7 tools · engine=${compiledPayload.engine} · ACID rollback verified`;
  process.stdout.write(`[verify:judge] ✓ ${detail} (${ms}ms)\n`);
  results.push({ name, ok: true, ms, detail });
}

function verifyAllCommittedRlStores(): void {
  const name = 'Read-only native @relate/relate sanity check on all 3 data/*.rl stores';
  const t0 = performance.now();
  process.stdout.write(`\n[verify:judge] ▶ ${name}...\n`);

  const stores = [
    {
      relPath: 'data/relate_full_adrs.rl',
      minNodes: 788,
      minEdges: 2700,
      probeCypher: `MATCH (old:ADR {id: 'ADR-0157'})<-[:SUPERSEDES*1..5]-(curr:ADR) WHERE curr.status <> 'superseded' RETURN curr.id AS id LIMIT 5`,
      expectedMatch: 'ADR-0383',
    },
    {
      relPath: 'data/real_repo_history.rl',
      minNodes: 12,
      minEdges: 14,
      probeCypher: `MATCH (n) WHERE n.id = 'rel_adr843' RETURN n.name AS id LIMIT 1`,
      expectedMatch: 'ADR0843_StackSafe10kHop',
    },
    {
      relPath: 'data/fkskyo_enterprise.rl',
      minNodes: 60,
      minEdges: 96,
      probeCypher: `MATCH (n) WHERE n.id = 'ent_pay_rb' RETURN n.name AS id LIMIT 1`,
      expectedMatch: 'ZeroDowntimeFailoverRunbook',
    },
  ];

  const summaries: string[] = [];
  for (const s of stores) {
    const absPath = path.join(REPO_ROOT, s.relPath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`Missing committed Relate store: ${s.relPath}`);
    }
    const db = Database.open(absPath, { readOnly: true });
    const conn = db.connect();
    try {
      const counts = conn
        .query('MATCH (n) WITH count(n) AS nodes OPTIONAL MATCH ()-[r]->() RETURN nodes, count(r) AS edges')
        .single();
      const nodeCount = Number(counts.nodes);
      const edgeCount = Number(counts.edges);
      if (nodeCount < s.minNodes || edgeCount < s.minEdges) {
        throw new Error(`${s.relPath}: expected >= ${s.minNodes}N/${s.minEdges}E, got ${nodeCount}N/${edgeCount}E`);
      }
      const probe = conn.query(s.probeCypher).rows.map((r) => String(r.id));
      if (!probe.includes(s.expectedMatch)) {
        throw new Error(`${s.relPath}: probe did not contain ${s.expectedMatch} (got ${probe.join(', ')})`);
      }
      summaries.push(`${path.basename(s.relPath)} (${nodeCount}N/${edgeCount}E)`);
    } finally {
      conn.close();
      db.close();
    }
  }

  const ms = Number((performance.now() - t0).toFixed(0));
  const detail = summaries.join(' · ');
  process.stdout.write(`[verify:judge] ✓ ${detail} (${ms}ms)\n`);
  results.push({ name, ok: true, ms, detail });
}

async function main() {
  const totalStart = performance.now();
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';

  runShellStep('TypeScript strict typecheck (tsc --noEmit)', npxCmd, ['tsc', '--noEmit']);
  runShellStep('Full unit & integration suite (npm test)', npmCmd, ['test']);
  runShellStep('Production bundle build (npm run build)', npmCmd, ['run', 'build']);
  runShellStep('Offline 40-Q LLM-vs-fkskyo replay verification (--replay)', npmCmd, ['run', 'bench:llm', '--', '--replay']);
  await runMcpRoundTrip();
  verifyAllCommittedRlStores();

  const totalMs = Number((performance.now() - totalStart).toFixed(0));
  console.log('\n================================================================');
  console.log(`fkskyo verify:judge — ALL ${results.length}/${results.length} CHECKS PASSED (${totalMs} ms)`);
  console.log('Zero API keys required.');
  console.log('================================================================');
  for (const r of results) {
    console.log(`  ✓ ${r.name} — ${r.detail} (${r.ms} ms)`);
  }
}

main().catch((err) => {
  console.error('\n[verify:judge] FAILED:', err instanceof Error ? err.message : err);
  process.exit(1);
});
