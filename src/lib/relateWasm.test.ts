import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { SCENARIO_PRESETS } from '../data/fkskyoScenarios';
import { compileAgentContext, evaluateEdgesBiTemporal } from './fkskyoEngine';
import {
  executeRelateCypher,
  initRelateWasmSync,
  queryActiveEdgeIdsFromRelate,
  queryCounterfactualDiff,
  queryShortestCausalPath,
  syncGraphToRelate,
} from './relateWasm';

const require = createRequire(import.meta.url);
const wasmBytes = fs.readFileSync(require.resolve('@relate/relate-wasm/relate_bg.wasm'));
initRelateWasmSync(wasmBytes);

test('real @relate/relate-wasm seeds all 6 scenarios via Cypher MERGE with zero errors', async () => {
  for (const sc of SCENARIO_PRESETS) {
    const sync = await syncGraphToRelate(sc.nodes, sc.edges);
    assert.equal(sync.ok, true, `Failed syncing ${sc.id}: ${sync.error}`);
    assert.equal(sync.nodesCreated, sc.nodes.length);
    assert.equal(sync.relationshipsCreated, sc.edges.length);
  }
});

test('real @relate/relate-wasm executes Cypher 25 SHORTEST 1 causal path proof', async () => {
  const sc = SCENARIO_PRESETS.find((s) => s.id === 'incident-triage')!;
  await syncGraphToRelate(sc.nodes, sc.edges);
  const path = await queryShortestCausalPath('inc1', 'art1', '2026-12-08', '2026-12-08');
  assert.ok(path !== null, 'Expected a causal path from CheckoutP99Spike to QueueDrainRunbook');
  assert.equal(path.nodeIds[0], 'inc1');
  assert.equal(path.nodeIds[path.nodeIds.length - 1], 'art1');
  assert.ok(path.edgeIds.length >= 2);
});

test('real @relate/relate-wasm computes true bi-temporal Counterfactual Truth-Flip Diff and downstream ripple', async () => {
  const sc = SCENARIO_PRESETS.find((s) => s.id === 'incident-triage')!;
  await syncGraphToRelate(sc.nodes, sc.edges);
  const diff = await queryCounterfactualDiff('2026-12-05', '2026-12-05', '2026-12-08');
  // Before discovery on Dec 5, WriteThroughCache SHIELDS LedgerPrimaryDB was believed active;
  // After Dec 8 discovery, SHIELDS was retracted and BypassCacheOnRetry SATURATES LedgerPrimaryDB was discovered!
  assert.ok(
    diff.retracted.some((e) => e.rel === 'SHIELDS'),
    `Expected SHIELDS to be retracted, got: ${JSON.stringify(diff.retracted)}`,
  );
  assert.ok(
    diff.discovered.some((e) => e.rel === 'SATURATES'),
    `Expected SATURATES to be discovered, got: ${JSON.stringify(diff.discovered)}`,
  );
  // Downstream ripple should trace LedgerPrimaryDB (1-hop) AND QueueDrainRunbook (2-hop transitive)
  assert.ok(
    diff.downstreamRipple.some((r) => r.nodeName === 'LedgerPrimaryDB' && r.hops === 1),
    `Expected 1-hop ripple on LedgerPrimaryDB, got: ${JSON.stringify(diff.downstreamRipple)}`,
  );
  assert.ok(
    diff.downstreamRipple.some((r) => r.nodeName === 'QueueDrainRunbook' && r.hops >= 2),
    `Expected 2+ hop transitive ripple on QueueDrainRunbook, got: ${JSON.stringify(diff.downstreamRipple)}`,
  );
});

test('real @relate/relate-wasm active edge set matches bi-temporal engine 1:1 on normal and retroactive dates', async () => {
  const sc = SCENARIO_PRESETS.find((s) => s.id === 'incident-triage')!;
  await syncGraphToRelate(sc.nodes, sc.edges);

  for (const [validAsOf, knownAsOf] of [
    ['2026-12-08', '2026-12-08'],
    ['2026-12-05', '2026-12-08'],
    ['2026-12-05', '2026-12-05'],
  ] as const) {
    const wasmActive = await queryActiveEdgeIdsFromRelate(validAsOf, knownAsOf);
    assert.ok(wasmActive !== null, `Expected active edge result for ${validAsOf}/${knownAsOf}`);
    const engineActive = evaluateEdgesBiTemporal(sc.edges, validAsOf, knownAsOf)
      .filter((e) => e.temporalState === 'active')
      .map((e) => e.id)
      .sort();
    assert.deepEqual([...wasmActive.edgeIds].sort(), engineActive);
  }
});

test('compliance-swarm seeds start from FraudAlert402/CardGateway and SHORTEST 1 traces forward to SafeFallbackPlaybook', async () => {
  const swarm = SCENARIO_PRESETS.find((s) => s.id === 'compliance-swarm')!;
  await syncGraphToRelate(swarm.nodes, swarm.edges);

  const compiled = compileAgentContext({
    nodes: swarm.nodes,
    edges: swarm.edges,
    taskQuery: swarm.agentTask,
    fallbackSeedIds: swarm.seedNodeIds,
    validAsOf: swarm.defaultValidAsOf,
    knownAsOf: swarm.defaultKnownAsOf,
    tokenBudget: swarm.defaultTokenBudget,
  });

  const seedNames = compiled.rankedNodes.filter((r) => r.isSeed).map((r) => r.node.name);
  assert.ok(
    seedNames.includes('FraudAlert402') && seedNames.includes('CardGateway'),
    `Expected FraudAlert402 and CardGateway as seeds, got ${seedNames}`,
  );
  assert.ok(
    !seedNames.includes('SafeFallbackPlaybook'),
    'SafeFallbackPlaybook should be recovered as a bridge, not matched as a 0-hop seed',
  );

  const topSeed = compiled.rankedNodes.find((r) => r.isSeed)!.node.id;
  const topBridge = compiled.rankedNodes.find((r) => r.isBridge)?.node.id ?? swarm.causalTargetNodeId;
  const path = await queryShortestCausalPath(topSeed, topBridge, swarm.defaultValidAsOf, swarm.defaultKnownAsOf);
  assert.ok(path !== null, 'Expected forward SHORTEST 1 causal path in compliance-swarm');
  assert.equal(path.nodeIds[0], topSeed);
  assert.equal(path.nodeIds[path.nodeIds.length - 1], topBridge);
});

test('real @relate/relate-wasm executes arbitrary Cypher 25 aggregations and catches syntax errors', async () => {
  const sc = SCENARIO_PRESETS.find((s) => s.id === 'incident-triage')!;
  await syncGraphToRelate(sc.nodes, sc.edges);

  const deg = await executeRelateCypher(
    'MATCH (n)-[r]-() RETURN n.name AS entity, count(r) AS degree ORDER BY degree DESC LIMIT 3',
  );
  assert.equal(deg.ok, true);
  assert.equal(deg.rows.length, 3);

  const bad = await executeRelateCypher('MATCH (n) INVALID CLAUSE');
  assert.equal(bad.ok, false);
  assert.ok(bad.error && bad.error.length > 0);
});
