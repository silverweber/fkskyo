import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENTERPRISE_SCENARIO_PRESET } from '../data/enterpriseScenario';
import { SCENARIO_PRESETS, type EntityKind } from '../data/fkskyoScenarios';
import { compileAgentContext, ingestFactEpisode, scoreOkapiBM25 } from './fkskyoEngine';
import { ingestGitOrAdrHistory, SAMPLE_GIT_ADR_LOG } from './gitAdrImporter';
import {
  buildSeedCypherForWasm,
  initRelateWasmSync,
  queryActiveEdgeIdsFromRelate,
  queryCounterfactualDiff,
  queryShortestCausalPath,
  syncGraphToRelate,
} from './relateWasm';
import { runRelateScaleTierBenchmark } from './scaleBenchmark';
import { runSeededStressBenchmark } from './stressBenchmark';
import {
  appendFactToRlFile,
  getFullRelateAdrLineage,
  loadGraphFromRlFile,
  saveGraphToRlFile,
  searchFullRelateAdrs,
} from './relateNativeStore';
import { createMcpRuntime, handleMcpJsonRpc } from '../../scripts/fkskyo-mcp';

const require = createRequire(import.meta.url);
const wasmBytes = fs.readFileSync(require.resolve('@relate/relate-wasm/relate_bg.wasm'));
initRelateWasmSync(wasmBytes);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

test('Okapi BM25 weights rare discriminative terms higher than frequent boilerplate terms', () => {
  const docs = [
    { id: 'd1', text: 'service policy service policy service policy' },
    { id: 'd2', text: 'service QueueDrainRunbook mitigation' },
    { id: 'd3', text: 'service policy cache' },
    { id: 'd4', text: 'service policy ledger' },
  ];
  const scores = scoreOkapiBM25('service QueueDrainRunbook', docs);
  assert.ok((scores.get('d2') ?? 0) > (scores.get('d1') ?? 0));
  assert.ok((scores.get('d2') ?? 0) > (scores.get('d3') ?? 0));
});

test('Relate WASM active edge IDs directly drive compileAgentContext with engineSource=relate-wasm', async () => {
  const sc = ENTERPRISE_SCENARIO_PRESET;
  const sync = await syncGraphToRelate(sc.nodes, sc.edges);
  assert.equal(sync.ok, true);
  assert.equal(sync.nodesCreated, 60);
  assert.equal(sync.relationshipsCreated, 96);

  const active = await queryActiveEdgeIdsFromRelate('2026-12-08', '2026-12-08');
  assert.ok(active && active.edgeIds.length === 84, `Expected 84 active edges on 60N/96E mesh, got ${active?.edgeIds.length}`);

  const compiled = compileAgentContext({
    nodes: sc.nodes,
    edges: sc.edges,
    taskQuery: sc.agentTask,
    fallbackSeedIds: sc.seedNodeIds,
    validAsOf: '2026-12-08',
    knownAsOf: '2026-12-08',
    tokenBudget: 160,
    wasmActiveEdges: active.edges,
  });

  assert.equal(compiled.engineSource, 'relate-wasm');
  assert.equal(compiled.activeEdgeCount, 84);
  assert.ok(compiled.packedFacts.every((f) => f.edge.temporalState === 'active'));

  const pathRes = await queryShortestCausalPath('ent_pay_inc', 'ent_pay_rb', '2026-12-08', '2026-12-08');
  assert.ok(pathRes !== null && pathRes.nodeIds[0] === 'ent_pay_inc' && pathRes.nodeIds[pathRes.nodeIds.length - 1] === 'ent_pay_rb');

  // Directed SHORTEST 1 must NOT walk backward from target runbook to incident
  const reversePath = await queryShortestCausalPath('ent_pay_rb', 'ent_pay_inc', '2026-12-08', '2026-12-08');
  assert.equal(reversePath, null);

  const diff = await queryCounterfactualDiff('2026-12-05', '2026-12-05', '2026-12-08');
  assert.ok(diff.retracted.some((e) => e.rel === 'SHIELDS'));
  assert.ok(diff.discovered.some((e) => e.rel === 'SATURATES'));
});

test('120-scenario seeded stress benchmark has genuine PRNG seed variance and 100% clean pass / 0% stale on fkskyo', () => {
  const report = runSeededStressBenchmark([7, 11, 202], 40);
  assert.equal(report.totalScenarios, 120);
  assert.equal(report.fkskyoCleanRatePct, 100);
  assert.equal(report.fkskyoStaleRatePct, 0);
  assert.ok(report.bm25StaleRatePct >= 50, `Expected BM25 stale leak rate >= 50%, got ${report.bm25StaleRatePct}%`);
  assert.ok(report.bm25BridgeRatePct > 0 && report.bm25BridgeRatePct < 60, `Expected realistic partial BM25 bridge recall, got ${report.bm25BridgeRatePct}%`);
  assert.ok(report.avgToonSavingsPct >= 10, `Expected apples-to-apples real o200k_base BPE TOON savings >= 10% vs compact JSON, got ${report.avgToonSavingsPct}%`);

  // Confirm genuine PRNG variation across distinct seeds (not hardcoded identical modulo ratios)
  const uniqueBm25Signatures = new Set(
    report.rows.map((r) => `${r.bm25CleanPass}-${r.bm25StaleLeaks}-${r.bm25BridgeRecall}`),
  );
  assert.ok(uniqueBm25Signatures.size >= 2, `Expected variance across seeds, got ${Array.from(uniqueBm25Signatures)}`);
});

test('Cypher identifier hardening rejects invalid targetKind/predicates and safely aliases hyphenated IDs', async () => {
  const inc = SCENARIO_PRESETS.find((s) => s.id === 'incident-triage')!;
  const badKind = ingestFactEpisode(inc.nodes, inc.edges, {
    sourceId: 'svc1',
    predicate: 'USES_CACHE',
    targetName: 'InjectedNode',
    targetKind: 'Policy) MERGE (x:Hacked' as EntityKind,
    validFrom: '2026-12-08',
    author: 'AuditBot',
    evidence: 'Attempted Cypher label injection',
  });
  assert.equal(badKind.ok, false);

  // Hyphenated IDs in imported snapshots must alias safely and sync cleanly to Relate WASM
  const hyphenNodes = [
    { id: 'svc-1', label: 'Service' as const, name: 'HyphenService', summary: 'Test', keywords: [], x: 0, y: 0 },
    { id: 'pol-1', label: 'Policy' as const, name: 'HyphenPolicy', summary: 'Test', keywords: [], x: 100, y: 0 },
  ];
  const hyphenEdges = [
    {
      id: 'edge-1',
      source: 'svc-1',
      target: 'pol-1',
      predicate: 'USES_POLICY',
      validFrom: '2026-12-08',
      validUntil: null,
      ingestedAt: '2026-12-08',
      author: 'AuditBot',
      evidence: 'Hyphenated ID test',
    },
  ];
  const cypher = buildSeedCypherForWasm(hyphenNodes, hyphenEdges);
  assert.match(cypher, /MERGE \(n_0:Service \{id: 'svc-1'\}\)/);
  const synced = await syncGraphToRelate(hyphenNodes, hyphenEdges);
  assert.equal(synced.ok, true);
  assert.equal(synced.nodesCreated, 2);
  assert.equal(synced.relationshipsCreated, 1);

  assert.throws(() =>
    buildSeedCypherForWasm(
      [{ ...hyphenNodes[0], label: 'Bad Label' as EntityKind }],
      [],
    ),
  );
});

test('real fkskyo MCP JSON-RPC 2.0 server initializes, lists 7 tools, and executes live Relate WASM calls', async () => {
  const state = createMcpRuntime('enterprise-mesh');

  const init = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize' }, state);
  assert.equal((init?.result as { serverInfo?: { name?: string } })?.serverInfo?.name, 'fkskyo-relate-mcp');

  const list = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, state);
  const tools = (list?.result as { tools?: unknown[] })?.tools ?? [];
  assert.equal(tools.length, 7);

  const compiledCall = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'compile_bitemporal_context',
        arguments: {
          task_query: 'Why did RegionFailoverAlert degrade PaymentOrchestrator?',
          valid_as_of: '2026-12-08',
          known_as_of: '2026-12-08',
          token_budget: 160,
        },
      },
    },
    state,
  );
  const payload = JSON.parse(
    ((compiledCall?.result as { content?: { text: string }[] })?.content?.[0]?.text) ?? '{}',
  );
  assert.equal(payload.engine, '@relate/relate-wasm');
  assert.ok(String(payload.toonPayload).includes('PaymentOrchestrator'));

  const ingestCall = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'ingest_fact_with_supersession',
        arguments: {
          source_id: 'ent_pay_svc',
          predicate: 'USES_POLICY',
          target_name: 'QuantumSafeKMSV4',
          target_kind: 'Policy',
          valid_from: '2026-12-09',
          evidence: 'Emergency HSM signer rotation to QuantumSafeKMSV4.',
        },
      },
    },
    state,
  );
  const ingestResult = JSON.parse(
    ((ingestCall?.result as { content?: { text: string }[] })?.content?.[0]?.text) ?? '{}',
  );
  assert.equal(ingestResult.ok, true);
  assert.ok(Array.isArray(ingestResult.supersededEdgeIds) && ingestResult.supersededEdgeIds.length >= 1);

  // Verify agents can pass human-readable entity names (from TOON output) instead of internal IDs
  const namedShortest = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 41,
      method: 'tools/call',
      params: {
        name: 'shortest_causal_path',
        arguments: {
          src_id: 'RegionFailoverAlert',
          dst_id: 'ZeroDowntimeFailoverRunbook',
          valid_as_of: '2026-12-08',
          known_as_of: '2026-12-08',
        },
      },
    },
    state,
  );
  const namedPath = JSON.parse(
    ((namedShortest?.result as { content?: { text: string }[] })?.content?.[0]?.text) ?? 'null',
  );
  assert.ok(namedPath && namedPath.nodeIds[0] === 'ent_pay_inc' && namedPath.nodeIds[namedPath.nodeIds.length - 1] === 'ent_pay_rb');

  const namedIngest = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 42,
      method: 'tools/call',
      params: {
        name: 'ingest_fact_with_supersession',
        arguments: {
          source_id: 'PaymentOrchestrator',
          predicate: 'MONITORED_BY',
          target_name: 'HSMHealthProbe',
          target_kind: 'Service',
          valid_from: '2026-12-09',
          evidence: 'Added live HSM health probe via entity name lookup.',
        },
      },
    },
    state,
  );
  const namedIngestResult = JSON.parse(
    ((namedIngest?.result as { content?: { text: string }[] })?.content?.[0]?.text) ?? '{}',
  );
  assert.equal(namedIngestResult.ok, true);

  // Guard against NaN tokenBudget silently breaking exact-ceiling packer
  const nanBudgetCompiled = compileAgentContext({
    nodes: ENTERPRISE_SCENARIO_PRESET.nodes,
    edges: ENTERPRISE_SCENARIO_PRESET.edges,
    taskQuery: ENTERPRISE_SCENARIO_PRESET.agentTask,
    fallbackSeedIds: ENTERPRISE_SCENARIO_PRESET.seedNodeIds,
    validAsOf: '2026-12-08',
    knownAsOf: '2026-12-08',
    tokenBudget: Number.NaN,
  });
  assert.equal(nanBudgetCompiled.tokenBudget, 120);
  assert.equal(nanBudgetCompiled.budgetExceededByMinimumFact, false);

  // MCP strictly returns JSON-RPC -32602 on non-numeric token_budget
  const badBudgetCall = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 43,
      method: 'tools/call',
      params: {
        name: 'compile_bitemporal_context',
        arguments: { task_query: 'PaymentOrchestrator', token_budget: 'bad' },
      },
    },
    state,
  );
  assert.equal((badBudgetCall?.error as { code?: number })?.code, -32602);

  // Verify live MCP Tool #5: prove_minimal_causal_witness (iterative deletion-minimization)
  const witnessCall = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 44,
      method: 'tools/call',
      params: {
        name: 'prove_minimal_causal_witness',
        arguments: {
          src_id: 'RegionFailoverAlert',
          dst_id: 'ZeroDowntimeFailoverRunbook',
          valid_as_of: '2026-12-08',
          known_as_of: '2026-12-08',
        },
      },
    },
    state,
  );
  const witnessProof = JSON.parse(
    ((witnessCall?.result as { content?: { text: string }[] })?.content?.[0]?.text) ?? 'null',
  );
  assert.ok(witnessProof && witnessProof.isDeletionMinimal === true);
  assert.ok(witnessProof.witnessEdgeIds.length >= 2);
  assert.ok(witnessProof.reductionRatioPct > 90);

  // Verify live MCP Tool #6: import_git_adr_history
  const gitImportCall = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 45,
      method: 'tools/call',
      params: {
        name: 'import_git_adr_history',
        arguments: {
          raw_text: SAMPLE_GIT_ADR_LOG,
          default_date: '2026-12-08',
        },
      },
    },
    state,
  );
  const gitImportResult = JSON.parse(
    ((gitImportCall?.result as { content?: { text: string }[] })?.content?.[0]?.text) ?? '{}',
  );
  assert.equal(gitImportResult.ok, true);
  assert.equal(gitImportResult.adrsParsed, 2);
  assert.equal(gitImportResult.commitsParsed, 2);
  assert.ok(gitImportResult.supersededCount >= 2);
});

test('subprocess stdio MCP server runs from external CWD and preserves strict FIFO response ordering', async () => {
  const tsxCli = require.resolve('tsx/cli');
  const mcpScript = path.join(repoRoot, 'scripts', 'fkskyo-mcp.ts');

  const requests = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'compile_bitemporal_context',
        arguments: { task_query: 'RegionFailoverAlert PaymentOrchestrator', valid_as_of: '2026-12-08', known_as_of: '2026-12-08', token_budget: 160 },
      },
    },
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'shortest_causal_path',
        arguments: { src_id: 'ent_pay_inc', dst_id: 'ent_pay_rb', valid_as_of: '2026-12-08', known_as_of: '2026-12-08' },
      },
    },
    {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'counterfactual_truth_flip_diff',
        arguments: { valid_as_of: '2026-12-05', earlier_known: '2026-12-05', later_known: '2026-12-08' },
      },
    },
    {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'ingest_fact_with_supersession',
        arguments: {
          source_id: 'ent_pay_svc',
          predicate: 'USES_POLICY',
          target_name: 'SubprocessPolicyV5',
          target_kind: 'Policy',
          valid_from: '2026-12-09',
          evidence: 'Subprocess stdio serialization test.',
        },
      },
    },
  ];

  const { code, stdout, stderr } = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
    (resolve, reject) => {
      const child = spawn(process.execPath, [tsxCli, mcpScript], {
        cwd: os.tmpdir(), // Deliberately launch from outside repo root to verify CWD-safe WASM loading
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let out = '';
      let err = '';
      child.stdout.on('data', (chunk) => {
        out += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk) => {
        err += chunk.toString('utf8');
      });
      child.on('error', reject);
      child.on('close', (exitCode) => resolve({ code: exitCode, stdout: out, stderr: err }));
      child.stdin.write(`${requests.map((r) => JSON.stringify(r)).join('\n')}\n`);
      child.stdin.end();
    },
  );

  assert.equal(code, 0, `MCP subprocess exited ${code}: ${stderr}`);
  const lines = stdout
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { id: number; result?: unknown; error?: unknown });

  assert.deepEqual(
    lines.map((l) => l.id),
    [1, 2, 3, 4, 5, 6],
    `Expected strict FIFO response ordering [1..6], got ${lines.map((l) => l.id)}`,
  );
  assert.ok(lines.every((l) => !l.error), `Unexpected JSON-RPC error: ${JSON.stringify(lines)}`);
});

test('live Relate WASM connected multi-path scale benchmark (2,000N / 6,000E) blocks stale shortcuts and proves iterative Deletion-Minimal Witness', () => {
  const result = runRelateScaleTierBenchmark({
    tierName: 'Unit Scale Verification',
    targetNodes: 2000,
    edgesPerBgNode: 3,
    queryIterations: 4,
  });

  assert.equal(result.nodeCount, 2000);
  assert.ok(result.edgeCount >= 5950, `Expected ~6,000 live edges, got ${result.edgeCount}`);
  assert.equal(result.compiledStaleLeaks, 0);
  assert.equal(result.compiledBridgeRecovered, true);
  assert.ok(result.compiledToonTokens <= 240, `Expected exact-ceiling real BPE TOON <= 240, got ${result.compiledToonTokens}`);
  assert.equal(result.minimalWitness.crossClusterEdgesConnected, 32);
  assert.equal(result.minimalWitness.staleShortcutsBlocked, 1);
  assert.ok(result.minimalWitness.candidateDagEdges >= 6, `Expected multi-path candidate DAG >= 6 edges, got ${result.minimalWitness.candidateDagEdges}`);
  assert.ok(result.minimalWitness.redundantEdgesPruned >= 3, `Expected iterative pruning >= 3 redundant edges, got ${result.minimalWitness.redundantEdgesPruned}`);
  assert.equal(result.minimalWitness.isDeletionMinimal, true);
  assert.equal(result.minimalWitness.witnessEdgeIds.length, 3);
  assert.ok(result.minimalWitness.reductionRatioPct > 99.9);
  assert.ok(result.minimalWitness.edgeNecessityChecks.every((c) => c.pathStillExists === false));
  assert.ok(result.retractedCount >= 1, `Expected >= 1 retracted belief on retroactive Dec 5->Dec 8 audit, got ${result.retractedCount}`);
  assert.ok(result.discoveredCount >= 1, `Expected >= 1 discovered edge on retroactive Dec 5->Dec 8 audit, got ${result.discoveredCount}`);
});

test('Git log + ADR Markdown importer parses commits/ADRs, applies non-destructive supersession, and syncs live to Relate WASM', async () => {
  const res = ingestGitOrAdrHistory([], [], SAMPLE_GIT_ADR_LOG, '2026-12-08');
  assert.equal(res.ok, true);
  assert.equal(res.adrsParsed, 2);
  assert.equal(res.commitsParsed, 2);
  assert.ok(res.addedCount >= 6, `Expected >= 6 imported facts, got ${res.addedCount}`);
  assert.ok(res.supersededCount >= 2, `Expected >= 2 non-destructively superseded edges (ADR-012 + older cachePolicy commit), got ${res.supersededCount}`);

  const synced = await syncGraphToRelate(res.nodes, res.edges);
  assert.equal(synced.ok, true);
  assert.equal(synced.nodesCreated, res.nodes.length);
  assert.equal(synced.relationshipsCreated, res.edges.length);

  // Query as of 2026-12-08: RedisWriteThroughV1 must be superseded by AdaptiveEdgeCacheV2
  const active = await queryActiveEdgeIdsFromRelate('2026-12-08', '2026-12-08');
  assert.ok(active && active.edges.length > 0);
  const activeTargetNames = new Set(
    active.edges.map((e) => res.nodes.find((n) => n.id === e.target)?.name ?? ''),
  );
  assert.ok(activeTargetNames.has('AdaptiveEdgeCacheV2'));
  assert.ok(!activeTargetNames.has('RedisWriteThroughV1'));

  // Same-day commits emitted newest-first by `git log` must ALWAYS leave the newer commit ACTIVE
  // (tested both with ISO timestamps AND bare YYYY-MM-DD dates)
  const sameDayIsoLog = [
    'COMMIT|bbb2222|2026-12-08T15:30:00Z|Alice|fix(pay): newer same-day patch',
    'src/pay/signer.ts',
    '',
    'COMMIT|aaa1111|2026-12-08T09:15:00Z|Bob|feat(pay): older same-day init',
    'src/pay/signer.ts',
  ].join('\n');
  const isoRes = ingestGitOrAdrHistory([], [], sameDayIsoLog, '2026-12-08');
  assert.equal(isoRes.ok, true);
  assert.equal(isoRes.supersededCount, 1);
  const isoActiveEdge = isoRes.edges.find((e) => e.validUntil === null);
  assert.ok(isoActiveEdge && isoActiveEdge.evidence.includes('bbb2222'), `Expected newer commit bbb2222 to stay active, got ${isoActiveEdge?.evidence}`);

  const sameDayShortLog = [
    'COMMIT|ddd4444|2026-12-08|Alice|fix(pay): newer short-date patch',
    'src/pay/signer.ts',
    '',
    'COMMIT|ccc3333|2026-12-08|Bob|feat(pay): older short-date init',
    'src/pay/signer.ts',
  ].join('\n');
  const shortRes = ingestGitOrAdrHistory([], [], sameDayShortLog, '2026-12-08');
  assert.equal(shortRes.ok, true);
  assert.equal(shortRes.supersededCount, 1);
  const shortActiveEdge = shortRes.edges.find((e) => e.validUntil === null);
  assert.ok(shortActiveEdge && shortActiveEdge.evidence.includes('ddd4444'), `Expected newer commit ddd4444 to stay active, got ${shortActiveEdge?.evidence}`);
});

test('MCP server validates ISO calendar dates with JSON-RPC -32602 and resolves scenario aliases', async () => {
  const aliased = createMcpRuntime('architecture-drift');
  assert.equal(aliased.scenarioId, 'arch-drift');

  const badCompileDate = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 901,
      method: 'tools/call',
      params: {
        name: 'compile_bitemporal_context',
        arguments: {
          task_query: 'Which auth strategy applies?',
          valid_as_of: '2026-02-30',
        },
      },
    },
    aliased,
  );
  assert.equal((badCompileDate?.error as { code?: number })?.code, -32602);

  const badDiffDate = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 902,
      method: 'tools/call',
      params: {
        name: 'counterfactual_truth_flip_diff',
        arguments: {
          valid_as_of: '2026-12-05',
          earlier_known: 'not-a-date',
          later_known: '2026-12-08',
        },
      },
    },
    aliased,
  );
  assert.equal((badDiffDate?.error as { code?: number })?.code, -32602);

  // Verify Cypher 25 QPP SHORTEST 1 inline predicate (used in RelateKitView Preset 0) executes cleanly
  const { executeRelateCypher } = await import('./relateWasm');
  const qppRes = await executeRelateCypher(
    `MATCH p = SHORTEST 1 (a) (()-[r WHERE r.ingested_at <= '2026-12-08' AND r.valid_from <= '2026-12-08' AND (r.valid_until IS NULL OR r.valid_until > '2026-12-08' OR r.invalidated_at > '2026-12-08')]->()){1,4} (b:Artifact) RETURN [n IN nodes(p) | n.name] AS causal_chain, [e IN relationships(p) | type(e)] AS predicates LIMIT 5`,
  );
  assert.equal(qppRes.ok, true);
  assert.ok(qppRes.rows.length > 0, 'Expected QPP SHORTEST 1 preset to return active causal paths');
});

test('MCP server persists ingested bi-temporal facts to disk snapshot and restores them across restart', async () => {
  const persistFile = path.join(os.tmpdir(), `fkskyo-mcp-persist-${process.pid}-${Date.now()}.fkskyo.json`);
  try {
    const first = createMcpRuntime('incident-triage', persistFile);
    const ingestRes = await handleMcpJsonRpc(
      {
        jsonrpc: '2.0',
        id: 1001,
        method: 'tools/call',
        params: {
          name: 'ingest_fact_with_supersession',
          arguments: {
            source_id: 'CheckoutAPI',
            predicate: 'USES_CACHE',
            target_name: 'PersistentDiskCacheV3',
            target_kind: 'Service',
            valid_from: '2026-12-09',
            ingested_at: '2026-12-09',
            author: 'PersistenceTest',
            evidence: 'Persisted across MCP restart.',
          },
        },
      },
      first,
    );
    const ingestPayload = JSON.parse(
      ((ingestRes?.result as { content: Array<{ text: string }> }).content[0].text),
    ) as { ok: boolean; persistedTo: string | null };
    assert.equal(ingestPayload.ok, true);
    assert.equal(ingestPayload.persistedTo, persistFile);
    assert.equal(fs.existsSync(persistFile), true);

    // Cold-start a brand new runtime pointed at the same snapshot file
    const restarted = createMcpRuntime('incident-triage', persistFile);
    const compileRes = await handleMcpJsonRpc(
      {
        jsonrpc: '2.0',
        id: 1002,
        method: 'tools/call',
        params: {
          name: 'compile_bitemporal_context',
          arguments: {
            task_query: 'Which cache does CheckoutAPI currently use?',
            valid_as_of: '2026-12-09',
            known_as_of: '2026-12-09',
            token_budget: 180,
          },
        },
      },
      restarted,
    );
    const compiledPayload = JSON.parse(
      ((compileRes?.result as { content: Array<{ text: string }> }).content[0].text),
    ) as { toonPayload: string; engine: string };
    assert.equal(compiledPayload.engine, '@relate/relate-wasm');
    assert.ok(
      compiledPayload.toonPayload.includes('PersistentDiskCacheV3'),
      `Expected reloaded MCP runtime to include PersistentDiskCacheV3 in TOON, got:\n${compiledPayload.toonPayload}`,
    );
  } finally {
    if (fs.existsSync(persistFile)) {
      fs.unlinkSync(persistFile);
    }
  }
});

test('committed persistent Relate stores (data/fkskyo_enterprise.rl & data/real_repo_history.rl) open read-only and pass SHORTEST 1 queries', async () => {
  const { Database } = await import('@relate/relate');
  const checks = [
    {
      relPath: 'data/fkskyo_enterprise.rl',
      expectedNodes: 60,
      expectedEdges: 96,
      src: 'ent_pay_inc',
      dst: 'ent_pay_rb',
      valid: '2026-12-08',
      known: '2026-12-08',
      expectedLastNode: 'ZeroDowntimeFailoverRunbook',
    },
    {
      relPath: 'data/real_repo_history.rl',
      expectedNodes: 12,
      expectedEdges: 14,
      src: 'rel_inc',
      dst: 'rel_adr843',
      valid: '2026-12-10',
      known: '2026-12-10',
      expectedLastNode: 'ADR0843_StackSafe10kHop',
    },
  ];

  for (const c of checks) {
    const absPath = path.resolve(process.cwd(), c.relPath);
    assert.equal(fs.existsSync(absPath), true, `Missing committed store ${c.relPath}`);
    const db = Database.open(absPath, { readOnly: true });
    const conn = db.connect();
    try {
      const counts = conn
        .query('MATCH (n) WITH count(n) AS nodes OPTIONAL MATCH ()-[r]->() RETURN nodes, count(r) AS edges')
        .single();
      assert.equal(Number(counts.nodes), c.expectedNodes);
      assert.equal(Number(counts.edges), c.expectedEdges);

      const pathRes = conn.query(
        `MATCH p = SHORTEST 1 (a {id: $src}) (()-[r WHERE r.ingested_at <= $known AND r.valid_from <= $valid AND (r.valid_until IS NULL OR r.valid_until > $valid OR r.invalidated_at > $known)]->()){1,5} (b {id: $dst})
         RETURN [n IN nodes(p) | n.name] AS chain`,
        { src: c.src, dst: c.dst, valid: c.valid, known: c.known },
      );
      assert.equal(pathRes.rows.length, 1, `Expected SHORTEST 1 path in ${c.relPath}`);
      const chain = pathRes.rows[0].chain as string[];
      assert.equal(chain[chain.length - 1], c.expectedLastNode);
    } finally {
      conn.close();
      db.close();
    }
  }
});

test('committed data/relate_full_adrs.rl (all 788 real Neo4j Relate ADRs) opens read-only and resolves transitive SUPERSEDES chains', async () => {
  const { Database } = await import('@relate/relate');
  const fullPath = path.resolve(process.cwd(), 'data', 'relate_full_adrs.rl');
  assert.equal(fs.existsSync(fullPath), true, 'Missing committed data/relate_full_adrs.rl');

  const db = Database.open(fullPath, { readOnly: true });
  const conn = db.connect();
  try {
    const adrCount = Number(conn.query('MATCH (a:ADR) RETURN count(a) AS c').single().c);
    const supCount = Number(conn.query('MATCH ()-[r:SUPERSEDES]->() RETURN count(r) AS c').single().c);
    const refCount = Number(conn.query('MATCH ()-[r:REFERENCES]->() RETURN count(r) AS c').single().c);
    assert.equal(adrCount, 788);
    assert.equal(supCount, 125);
    assert.equal(refCount, 2579);

    const resolved0107 = conn
      .query(
        `MATCH (old:ADR {id: 'ADR-0107'})<-[:SUPERSEDES*1..5]-(curr:ADR)
         WHERE curr.status <> 'superseded'
         RETURN DISTINCT curr.id AS id`,
      )
      .rows.map((r) => String(r.id));
    assert.ok(resolved0107.includes('ADR-0426'), `Expected ADR-0107 -> ADR-0426, got ${resolved0107}`);

    const resolved0051 = conn
      .query(
        `MATCH (old:ADR {id: 'ADR-0051'})<-[:SUPERSEDES*1..5]-(curr:ADR)
         WHERE curr.status <> 'superseded'
         RETURN DISTINCT curr.id AS id`,
      )
      .rows.map((r) => String(r.id));
    assert.ok(resolved0051.includes('ADR-0065'), `Expected ADR-0051 -> ADR-0065, got ${resolved0051}`);
  } finally {
    conn.close();
    db.close();
  }
});

test('MCP native .rl persistence restores facts across restart and 7th tool simulate_what_if_supersession runs ACID BEGIN/ROLLBACK cleanly', async () => {
  const rlPersistPath = path.join(os.tmpdir(), `fkskyo-mcp-native-${process.pid}-${Date.now()}.rl`);
  try {
    const first = createMcpRuntime('real-git-history', rlPersistPath);
    const beforeEdges = first.edges.length;

    // 1. Run 7th MCP tool: ACID BEGIN -> SIMULATE -> ROLLBACK what-if supersession
    const whatIfRes = await handleMcpJsonRpc(
      {
        jsonrpc: '2.0',
        id: 2001,
        method: 'tools/call',
        params: {
          name: 'simulate_what_if_supersession',
          arguments: {
            source_id: 'RelateWasmEngine',
            predicate: 'GOVERNED_BY',
            target_name: 'ADR0900_SharedOpfsPool',
            target_kind: 'Decision',
            valid_from: '2026-12-11',
            valid_as_of: '2026-12-10',
            known_as_of: '2026-12-10',
          },
        },
      },
      first,
    );
    const sim = JSON.parse(
      (whatIfRes?.result as { content: Array<{ text: string }> }).content[0].text,
    ) as {
      ok: boolean;
      engine: string;
      rolledBackCleanly: boolean;
      beforeEdgeCount: number;
      inTxEdgeCount: number;
      afterRollbackEdgeCount: number;
      supersededEdges: Array<{ id: string }>;
    };
    assert.equal(sim.ok, true);
    assert.equal(sim.engine, '@relate/relate');
    assert.equal(sim.rolledBackCleanly, true);
    assert.equal(sim.inTxEdgeCount, sim.beforeEdgeCount + 1);
    assert.equal(sim.afterRollbackEdgeCount, sim.beforeEdgeCount);
    assert.ok(sim.supersededEdges.length >= 1, 'Expected at least 1 active GOVERNED_BY edge superseded inside tx');
    assert.equal(first.edges.length, beforeEdges, 'What-if simulation must not mutate in-memory MCP state');

    // 2. Now commit a real fact and verify native .rl persistence across cold restart
    const ingestRes = await handleMcpJsonRpc(
      {
        jsonrpc: '2.0',
        id: 2002,
        method: 'tools/call',
        params: {
          name: 'ingest_fact_with_supersession',
          arguments: {
            source_id: 'RelateWasmEngine',
            predicate: 'VERIFIED_BY',
            target_name: 'NativeRlDurabilityProof',
            target_kind: 'Artifact',
            valid_from: '2026-12-11',
            ingested_at: '2026-12-11',
            author: 'NativeRlTest',
            evidence: 'Persisted natively to a single-file .rl Relate store.',
          },
        },
      },
      first,
    );
    const ingestPayload = JSON.parse(
      (ingestRes?.result as { content: Array<{ text: string }> }).content[0].text,
    ) as { ok: boolean; persistedTo: string | null };
    assert.equal(ingestPayload.ok, true);
    assert.equal(ingestPayload.persistedTo, rlPersistPath);
    assert.equal(fs.existsSync(rlPersistPath), true);

    // Cold-start a new MCP runtime directly from the native .rl file
    const restarted = createMcpRuntime('real-git-history', rlPersistPath);
    assert.ok(
      restarted.nodes.some((n) => n.name === 'NativeRlDurabilityProof'),
      'Expected restarted MCP runtime loaded from .rl file to contain NativeRlDurabilityProof',
    );
  } finally {
    fs.rmSync(rlPersistPath, { force: true });
  }
});

test('parameterized UNWIND seeding handles adversarial quotes, backslashes, and newlines in both Relate WASM and native .rl', async () => {
  const adversarialNodes = [
    {
      id: 'adv_src',
      label: 'Service' as EntityKind,
      name: `O'Brien "Edge" \\ Service`,
      summary: "Line 1\nLine 2 ' MATCH (n) DETACH DELETE n //",
      keywords: ['edge'],
      x: 100,
      y: 100,
    },
    {
      id: 'adv_dst',
      label: 'Decision' as EntityKind,
      name: `ADR 'Quoted' \\ "Safe"`,
      summary: 'Contains \\\\ backslashes and\nnewlines.',
      keywords: ['safe'],
      x: 300,
      y: 100,
    },
  ];
  const adversarialEdges = [
    {
      id: 'adv_e1',
      source: 'adv_src',
      target: 'adv_dst',
      predicate: 'GOVERNED_BY',
      validFrom: '2026-12-01',
      validUntil: null,
      ingestedAt: '2026-12-01',
      author: "Dev's \"Bot\" \\ 1",
      evidence: "Commit msg with 'single', \"double\", \\backslash, and\nnewline ' DETACH DELETE",
    },
  ];

  // 1. Live @relate/relate-wasm parameterized UNWIND
  const wasmSync = await syncGraphToRelate(adversarialNodes, adversarialEdges);
  assert.equal(wasmSync.ok, true, `WASM UNWIND sync failed: ${wasmSync.error}`);
  assert.equal(wasmSync.nodesCreated, 2);
  assert.equal(wasmSync.relationshipsCreated, 1);

  // 2. Native @relate/relate parameterized UNWIND round-trip
  const tmpRl = path.join(os.tmpdir(), `fkskyo-adv-${process.pid}-${Date.now()}.rl`);
  try {
    saveGraphToRlFile(tmpRl, 'adv-test', adversarialNodes, adversarialEdges);
    const loaded = loadGraphFromRlFile(tmpRl);
    assert.equal(loaded.nodes.length, 2);
    assert.equal(loaded.edges.length, 1);
    assert.ok(loaded.edges[0].evidence.includes("DETACH DELETE"));
    assert.ok(loaded.nodes.some((n) => n.name === `O'Brien "Edge" \\ Service`));
  } finally {
    fs.rmSync(tmpRl, { force: true });
  }
});

test('appendFactToRlFile performs true incremental ACID writes in place on an existing native .rl store', () => {
  const sc = SCENARIO_PRESETS.find((s) => s.id === 'real-git-history')!;
  const tmpRl = path.join(os.tmpdir(), `fkskyo-inc-${process.pid}-${Date.now()}.rl`);
  try {
    saveGraphToRlFile(tmpRl, sc.id, sc.nodes, sc.edges);
    const res = ingestFactEpisode(sc.nodes, sc.edges, {
      sourceId: 'rel_wasm',
      predicate: 'GOVERNED_BY',
      targetName: 'ADR0999_IncrementalTxProof',
      targetKind: 'Decision',
      validFrom: '2026-12-11',
      ingestedAt: '2026-12-11',
      author: 'IncrementalTest',
      evidence: 'True incremental ACID transaction without full-file rewrite.',
    });
    assert.equal(res.ok, true);
    const createdEdge = res.edges.find((e) => e.id === res.newEdgeId);
    assert.ok(createdEdge);
    const targetNode = res.nodes.find((n) => n.id === createdEdge.target)!;
    const tx = appendFactToRlFile(tmpRl, {
      scenarioId: sc.id,
      allNodesForInit: res.nodes,
      allEdgesForInit: res.edges,
      targetNode,
      newEdge: createdEdge,
      supersededEdgeIds: res.supersededEdgeIds,
    });
    assert.equal(tx.mode, 'incremental_acid_tx');

    const reloaded = loadGraphFromRlFile(tmpRl);
    assert.ok(reloaded.nodes.some((n) => n.name === 'ADR0999_IncrementalTxProof'));
    for (const supId of res.supersededEdgeIds) {
      const oldEdge = reloaded.edges.find((e) => e.id === supId);
      assert.equal(oldEdge?.validUntil, '2026-12-11');
    }
  } finally {
    fs.rmSync(tmpRl, { force: true });
  }
});

test('searchFullRelateAdrs beats Metadata-Filtered BM25 on ADR-0004 vocabulary drift and supports real bi-temporal time-travel on ADR-0107', () => {
  // 1. Vocabulary-drift case: Filtered BM25 misses ADR-0014 / ADR-0050, while Relate :SUPERSEDES finds them
  const driftRes = searchFullRelateAdrs({
    query: 'Memory-first graph with Parquet snapshots via object_store',
    validAsOf: '2026-12-10',
  });
  assert.equal(driftRes.ok, true);
  assert.equal(driftRes.totalCorpusAdrs, 788);
  assert.equal(driftRes.fkskyoStaleCount, 0);
  const fkIds = driftRes.fkskyoResults.map((r) => r.id);
  const filteredIds = driftRes.filteredBm25Results.map((r) => r.id);
  assert.ok(
    fkIds.includes('ADR-0014') || fkIds.includes('ADR-0050'),
    `Expected Relate :SUPERSEDES to resolve ADR-0014/ADR-0050, got ${fkIds.join(', ')}`,
  );
  assert.ok(
    !filteredIds.includes('ADR-0014') && !filteredIds.includes('ADR-0050'),
    `Expected Metadata-Filtered BM25 to miss ADR-0014/ADR-0050 due to vocabulary drift, got ${filteredIds.join(', ')}`,
  );

  // 2. Real bi-temporal time-travel on ADR-0107 (published 2026-09-25 -> active on 2026-10-15, superseded by ADR-0426 on 2026-12-10)
  const pastRes = searchFullRelateAdrs({
    query: 'JSONL default output when stdout is not a terminal',
    validAsOf: '2026-10-15',
  });
  assert.ok(
    pastRes.fkskyoResults.some((r) => r.id === 'ADR-0107'),
    'On 2026-10-15 ADR-0107 was still active and should be returned',
  );

  const presentRes = searchFullRelateAdrs({
    query: 'JSONL default output when stdout is not a terminal',
    validAsOf: '2026-12-10',
  });
  assert.ok(!presentRes.fkskyoResults.some((r) => r.id === 'ADR-0107'), 'On 2026-12-10 ADR-0107 must be blocked');
  assert.ok(presentRes.fkskyoResults.some((r) => r.id === 'ADR-0426'), 'On 2026-12-10 ADR-0426 must replace ADR-0107');
});

test('getFullRelateAdrLineage returns real supersession successors and references from data/relate_full_adrs.rl', () => {
  const lineage = getFullRelateAdrLineage('ADR-0004');
  assert.ok(lineage && lineage.ok);
  assert.equal(lineage.adr.id, 'ADR-0004');
  assert.equal(lineage.adr.status, 'superseded');
  const successorIds = lineage.supersededBy.map((s) => s.id);
  assert.ok(successorIds.includes('ADR-0014') && successorIds.includes('ADR-0050'));
});

test('default scenario preset is real-git-history and enterprise-mesh is secondary', () => {
  assert.equal(SCENARIO_PRESETS[0].id, 'real-git-history');
  assert.ok(SCENARIO_PRESETS.some((s) => s.id === 'enterprise-mesh' && s.name.includes('Synthetic Enterprise Ops')));
});

test('simulateAdrSupersessionOnFullRl proves ACID ROLLBACK blast radius on ADR-0555 with untouched .rl SHA-256', async () => {
  const { simulateAdrSupersessionOnFullRl } = await import('./relateNativeStore');
  const res = simulateAdrSupersessionOnFullRl('ADR-0555', 'Proposed Next-Gen Cypher Planner', '2026-12-10');
  assert.equal(res.ok, true);
  assert.equal(res.engine, '@relate/relate');
  assert.equal(res.rolledBackCleanly, true);
  assert.equal(res.storeUntouched, true);
  assert.equal(res.storeSha256Before, res.storeSha256After);
  assert.ok(res.storeSha256Before.length === 64);
  assert.equal(res.inTxEdgeCount, res.beforeEdgeCount + 1);
  assert.equal(res.afterRollbackEdgeCount, res.beforeEdgeCount);
  assert.ok(res.directDependentCount >= 30, `Expected >= 30 active dependents on ADR-0555, got ${res.directDependentCount}`);
  assert.ok(res.executedCypher.length >= 4);
});

test('fkskyo CLI ingest-repo parses a directory of markdown ADRs into a native .rl file verified read-only', async () => {
  const { queryNativeRlFile } = await import('./relateNativeStore');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fkskyo-ingest-repo-'));
  const outRl = path.join(tmpDir, 'ingested.rl');
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'ADR-001.md'),
      [
        '# ADR-001: Legacy Polling Queue',
        'Date: 2026-06-01',
        'Status: Superseded by ADR-002',
        'Author: Platform Team',
        'Target: JobRunner',
        'Decision: Use legacy database polling queue.',
      ].join('\n'),
      'utf8',
    );
    fs.writeFileSync(
      path.join(tmpDir, 'ADR-002.md'),
      [
        '# ADR-002: Event-Driven Stream Bus',
        'Date: 2026-11-15',
        'Status: Accepted',
        'Author: Platform Team',
        'Target: JobRunner',
        'Supersedes: ADR-001',
        'Decision: Replace polling queue with low-latency event stream bus.',
      ].join('\n'),
      'utf8',
    );

    const tsxCli = require.resolve('tsx/cli');
    const cliScript = path.join(repoRoot, 'scripts', 'fkskyo-cli.ts');
    const { code, stdout, stderr } = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
      (resolve, reject) => {
        const child = spawn(process.execPath, [tsxCli, cliScript, 'ingest-repo', tmpDir, '--out', outRl], {
          cwd: repoRoot,
          stdio: ['ignore', 'pipe', 'pipe'],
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
        child.on('close', (c) => resolve({ code: c, stdout: out, stderr: err }));
      },
    );

    assert.equal(code, 0, `ingest-repo failed (${code}): ${stderr}`);
    assert.equal(fs.existsSync(outRl), true);
    const jsonOut = JSON.parse(stdout) as { ok: boolean; engine: string; markdownFilesScanned: number; adrsParsed: number; nodesWritten: number; edgesWritten: number };
    assert.equal(jsonOut.ok, true);
    assert.equal(jsonOut.engine, '@relate/relate');
    assert.equal(jsonOut.markdownFilesScanned, 2);
    assert.equal(jsonOut.adrsParsed, 2);
    assert.ok(jsonOut.nodesWritten >= 2);
    assert.ok(jsonOut.edgesWritten >= 2);

    const verify = queryNativeRlFile(outRl, 'MATCH (n) RETURN count(n) AS cnt');
    assert.equal(verify.engine, '@relate/relate');
    assert.ok(Number(verify.rows[0]?.cnt) >= 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});



