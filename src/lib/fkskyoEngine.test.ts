import test from 'node:test';
import assert from 'node:assert/strict';
import { SCENARIO_PRESETS } from '../data/fkskyoScenarios';
import {
  evaluateEdgesBiTemporal,
  resolveSeedWeights,
  runPersonalizedPageRank,
  compileAgentContext,
  ingestFactEpisode,
  generateRelateArtifacts,
  isValidIsoDate,
} from './fkskyoEngine';

const incidentScenario = SCENARIO_PRESETS.find((s) => s.id === 'incident-triage')!;

test('true bi-temporal evaluation distinguishes valid time vs system knowledge time', () => {
  // Edge e4 (BypassCacheOnRetry -> SATURATES -> LedgerPrimaryDB) was true since Dec 3,
  // but was NOT ingested into the system until Dec 7.
  const onDec5BeforeDiscovery = evaluateEdgesBiTemporal(incidentScenario.edges, '2026-12-05', '2026-12-05');
  assert.equal(onDec5BeforeDiscovery.find((e) => e.id === 'e4')?.temporalState, 'unrecorded');

  // Looking back at Dec 5 with Dec 8 knowledge reveals the retroactive truth!
  const onDec5AfterDiscovery = evaluateEdgesBiTemporal(incidentScenario.edges, '2026-12-05', '2026-12-08');
  assert.equal(onDec5AfterDiscovery.find((e) => e.id === 'e4')?.temporalState, 'active');

  // Legacy edge e2 was active on Nov 20, superseded on Dec 8
  const nov = evaluateEdgesBiTemporal(incidentScenario.edges, '2026-11-20', '2026-11-20');
  assert.equal(nov.find((e) => e.id === 'e2')?.temporalState, 'active');
  assert.equal(nov.find((e) => e.id === 'e3')?.temporalState, 'unrecorded');

  const dec = evaluateEdgesBiTemporal(incidentScenario.edges, '2026-12-08', '2026-12-08');
  assert.equal(dec.find((e) => e.id === 'e2')?.temporalState, 'superseded');
  assert.equal(dec.find((e) => e.id === 'e3')?.temporalState, 'active');
});

test('custom user query genuinely redirects PPR seed weights without fallback lock-in', () => {
  const defaultSeeds = resolveSeedWeights(
    incidentScenario.nodes,
    'QueueDrainRunbook DeadLetterQueue mitigation',
    incidentScenario.seedNodeIds,
  );
  // QueueDrainRunbook (art1) should have the highest seed weight, not CheckoutP99Spike (inc1)
  assert.ok((defaultSeeds.get('art1') ?? 0) > (defaultSeeds.get('inc1') ?? 0));
});

test('directed Personalized PageRank sums to 1.0 and activates multi-hop bridges', () => {
  const evaluated = evaluateEdgesBiTemporal(incidentScenario.edges, '2026-12-08', '2026-12-08');
  const active = evaluated.filter((e) => e.temporalState === 'active');
  const seeds = resolveSeedWeights(
    incidentScenario.nodes,
    incidentScenario.agentTask,
    incidentScenario.seedNodeIds,
  );
  const scores = runPersonalizedPageRank(incidentScenario.nodes, active, seeds);

  let total = 0;
  scores.forEach((v) => {
    total += v;
  });
  assert.ok(Math.abs(total - 1.0) < 0.001, `expected PPR sum ~1.0, got ${total}`);
  assert.ok((scores.get('svc2') ?? 0) > 0.05);
  assert.ok((scores.get('pol2') ?? 0) > (scores.get('pol1') ?? 0));
});

test('exact token-budget packing strictly respects ceiling and trims lower-PPR edges', () => {
  const tight = compileAgentContext({
    nodes: incidentScenario.nodes,
    edges: incidentScenario.edges,
    taskQuery: incidentScenario.agentTask,
    fallbackSeedIds: incidentScenario.seedNodeIds,
    validAsOf: '2026-12-08',
    knownAsOf: '2026-12-08',
    tokenBudget: 110,
  });

  assert.equal(tight.budgetExceededByMinimumFact, false);
  assert.ok(tight.toonTokens <= 110, `expected ${tight.toonTokens} <= 110`);
  assert.ok(tight.droppedActiveCount > 0, 'tight budget should trim lower-PPR active facts');
  assert.ok(tight.packedFacts.every((f) => f.edge.temporalState === 'active'));
  assert.ok(tight.toonTokens < tight.equivalentJsonTokens);
});

test('ingestFactEpisode supersedes conflicts, blocks duplicate active triples, and avoids node collisions', () => {
  const dup = ingestFactEpisode(incidentScenario.nodes, incidentScenario.edges, {
    sourceId: 'svc1',
    predicate: 'USES_CACHE',
    targetName: 'BypassCacheOnRetry',
    targetKind: 'Policy',
    validFrom: '2026-12-08',
    author: 'Tester',
    evidence: 'duplicate test',
  });
  assert.equal(dup.ok, false);

  const res = ingestFactEpisode(incidentScenario.nodes, incidentScenario.edges, {
    sourceId: 'svc1',
    predicate: 'USES_CACHE',
    targetName: 'AdaptiveEdgeCache',
    targetKind: 'Policy',
    validFrom: '2026-12-08',
    author: 'fkskyoUser',
    evidence: 'Switched CheckoutAPI to AdaptiveEdgeCache.',
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.deepEqual(res.supersededEdgeIds, ['e3']);
    const addedNode = res.nodes[res.nodes.length - 1];
    // Verify new node is placed at least 60px away from all existing nodes
    for (const existing of incidentScenario.nodes) {
      const dist = Math.hypot(addedNode.x - existing.x, addedNode.y - existing.y);
      assert.ok(dist >= 60, `new node too close to ${existing.name}: ${dist}`);
    }
  }
});

test('generateRelateArtifacts uses verified relate.connect, db.execute, row.data(), invalidated_at, and CLI query/serve flags', () => {
  const artifacts = generateRelateArtifacts(
    incidentScenario.nodes,
    incidentScenario.edges,
    '2026-12-08',
    '2026-12-08',
    10,
  );
  assert.match(artifacts.cypherScript, /MERGE \(inc1:Incident/);
  assert.match(artifacts.cypherScript, /invalidated_at = '2026-12-03'/);
  assert.match(artifacts.cypherScript, /r\.invalidated_at > '2026-12-08'/);
  assert.match(artifacts.pythonRunner, /relate\.connect\(/);
  assert.match(artifacts.pythonRunner, /db\.execute\(/);
  assert.match(artifacts.pythonRunner, /row\.data\(\)/);
  assert.doesNotMatch(artifacts.pythonRunner, /dict\(row\)/);
  assert.doesNotMatch(artifacts.pythonRunner, /relate\.open\(/);
  assert.match(artifacts.pythonRunner, /VALID_REL_RE/);
  assert.match(artifacts.mcpConfig, /relate query --database/);
  assert.match(artifacts.mcpConfig, /relate serve --mcp stdio --database/);
});

test('calendar date validation rejects impossible dates like 2026-99-99 or 2026-02-30', () => {
  assert.equal(isValidIsoDate('2026-12-08'), true);
  assert.equal(isValidIsoDate('2026-99-99'), false);
  assert.equal(isValidIsoDate('2026-02-30'), false);

  const badDate = ingestFactEpisode(incidentScenario.nodes, incidentScenario.edges, {
    sourceId: 'svc1',
    predicate: 'USES_CACHE',
    targetName: 'BadDateCache',
    targetKind: 'Policy',
    validFrom: '2026-99-99',
    author: 'Tester',
    evidence: 'Impossible calendar date should fail cleanly.',
  });
  assert.equal(badDate.ok, false);
});

test('5-query adversarial benchmark suite beats Flat RAG with 0% stale hallucinations across all 6 scenarios', async () => {
  const { runAdversarialBenchmarkSuite } = await import('./fkskyoEngine');
  for (const sc of SCENARIO_PRESETS) {
    const summary = runAdversarialBenchmarkSuite(
      sc.nodes,
      sc.edges,
      sc.benchmarkQuestions,
      sc.seedNodeIds,
      sc.defaultTokenBudget,
    );
    assert.equal(summary.totalQuestions, 5);
    assert.equal(summary.fkskyoStaleRatePct, 0, `${sc.id} had stale leak in fkskyo`);
    assert.ok(
      summary.fkskyoPassCount > summary.flatPassCount,
      `${sc.id}: expected fkskyo (${summary.fkskyoPassCount}) > Flat RAG (${summary.flatPassCount})`,
    );
  }
});

test('ingestBulkFacts parses pipe-delimited traces and JSON arrays with automatic conflict supersession', async () => {
  const { ingestBulkFacts } = await import('./fkskyoEngine');
  const pipeRes = ingestBulkFacts(
    incidentScenario.nodes,
    incidentScenario.edges,
    `CheckoutAPI -> USES_CACHE -> AdaptiveEdgeCache | 2026-12-08 | 2026-12-08 | Replaced BypassCacheOnRetry
AdaptiveEdgeCache -> REDUCES_LOAD -> LedgerPrimaryDB | 2026-12-08 | 2026-12-08 | Cut DB lock wait`,
  );
  assert.equal(pipeRes.ok, true);
  assert.equal(pipeRes.addedCount, 2);
  assert.equal(pipeRes.supersededCount, 1);

  const jsonRes = ingestBulkFacts(
    incidentScenario.nodes,
    incidentScenario.edges,
    JSON.stringify([
      {
        source: 'CheckoutAPI',
        predicate: 'MONITORED_BY',
        target: 'LatencyCanary',
        validFrom: '2026-12-08',
        evidence: 'Added canary check',
      },
    ]),
  );
  assert.equal(jsonRes.ok, true);
  assert.equal(jsonRes.addedCount, 1);
});

test('validateSnapshotPayload rejects impossible calendar dates, bad tokenBudget, and duplicate IDs', async () => {
  const { validateSnapshotPayload } = await import('./fkskyoEngine');

  const validJson = JSON.stringify({
    scenarioId: incidentScenario.id,
    nodes: incidentScenario.nodes,
    edges: incidentScenario.edges,
    validAsOf: '2026-12-08',
    knownAsOf: '2026-12-08',
    tokenBudget: 150,
  });
  const okRes = validateSnapshotPayload(validJson);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.data?.tokenBudget, 150);

  const badCalendarDate = JSON.stringify({
    nodes: incidentScenario.nodes,
    edges: [
      { ...incidentScenario.edges[0], validFrom: '2026-02-30' },
    ],
  });
  assert.equal(validateSnapshotPayload(badCalendarDate).ok, false);

  const badWorkspaceDate = JSON.stringify({
    nodes: incidentScenario.nodes,
    edges: incidentScenario.edges,
    validAsOf: '2026-99-99',
  });
  assert.equal(validateSnapshotPayload(badWorkspaceDate).ok, false);

  const badBudget = JSON.stringify({
    nodes: incidentScenario.nodes,
    edges: incidentScenario.edges,
    tokenBudget: -10,
  });
  assert.equal(validateSnapshotPayload(badBudget).ok, false);

  const dupNodeId = JSON.stringify({
    nodes: [incidentScenario.nodes[0], incidentScenario.nodes[0]],
    edges: [],
  });
  assert.equal(validateSnapshotPayload(dupNodeId).ok, false);
});

test('rapid same-millisecond fact ingests generate strictly unique node and edge IDs', () => {
  const first = ingestFactEpisode(incidentScenario.nodes, incidentScenario.edges, {
    sourceId: 'svc1',
    predicate: 'OBSERVED_BY',
    targetName: 'CanaryProbeA',
    targetKind: 'Artifact',
    validFrom: '2026-12-08',
    author: 'Tester',
    evidence: 'First rapid probe.',
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;

  // Simulate undo + re-ingest within the same millisecond (same nodes.length/edges.length)
  const second = ingestFactEpisode(incidentScenario.nodes, incidentScenario.edges, {
    sourceId: 'svc1',
    predicate: 'OBSERVED_BY',
    targetName: 'CanaryProbeB',
    targetKind: 'Artifact',
    validFrom: '2026-12-08',
    author: 'Tester',
    evidence: 'Second rapid probe.',
  });
  assert.equal(second.ok, true);
  if (!second.ok) return;

  const firstNewEdge = first.edges[first.edges.length - 1];
  const secondNewEdge = second.edges[second.edges.length - 1];
  assert.notEqual(firstNewEdge.id, secondNewEdge.id);
});

