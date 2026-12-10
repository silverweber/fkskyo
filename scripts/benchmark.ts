import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENTERPRISE_SCENARIO_PRESET } from '../src/data/enterpriseScenario';
import {
  buildSeedCypherForWasm,
  initRelateWasmSync,
  queryActiveEdgeIdsFromRelate,
  queryCounterfactualDiff,
  queryShortestCausalPath,
  syncGraphToRelate,
} from '../src/lib/relateWasm';
import { runRelateScaleTierBenchmark, type ScaleTierBenchmarkResult } from '../src/lib/scaleBenchmark';
import { runSeededStressBenchmarkWithRelate } from '../src/lib/stressBenchmark';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

async function main() {
  const require = createRequire(import.meta.url);
  const wasmPath = require.resolve('@relate/relate-wasm/relate_bg.wasm');
  const relatePkg = JSON.parse(
    fs.readFileSync(path.join(path.dirname(wasmPath), 'package.json'), 'utf8'),
  ) as { version?: string };
  const relateVer = relatePkg.version ? `v${relatePkg.version}` : 'latest';
  initRelateWasmSync(fs.readFileSync(wasmPath));

  // 1. Run 120-scenario seeded bi-temporal accuracy benchmark directly on @relate/relate-wasm
  const report = await runSeededStressBenchmarkWithRelate(
    async (nodes, edges, validAsOf, knownAsOf) => {
      const synced = await syncGraphToRelate(nodes, edges);
      if (!synced.ok) {
        throw new Error(`Relate WASM sync failed during benchmark: ${synced.error}`);
      }
      const active = await queryActiveEdgeIdsFromRelate(validAsOf, knownAsOf);
      if (!active) {
        throw new Error('Relate WASM active edge query returned null during benchmark.');
      }
      return active.edges;
    },
    [7, 11, 202],
    40,
  );

  // 2. Benchmark real @relate/relate-wasm latency on the 60-node / 96-edge Enterprise Mesh
  const sync = await syncGraphToRelate(
    ENTERPRISE_SCENARIO_PRESET.nodes,
    ENTERPRISE_SCENARIO_PRESET.edges,
  );
  if (!sync.ok) {
    throw new Error(`Relate WASM enterprise sync failed: ${sync.error}`);
  }

  const activeLatencies: number[] = [];
  const shortestLatencies: number[] = [];
  const diffLatencies: number[] = [];

  for (let i = 0; i < 30; i++) {
    const active = await queryActiveEdgeIdsFromRelate('2026-12-08', '2026-12-08');
    if (active) activeLatencies.push(active.elapsedMs);

    const shortest = await queryShortestCausalPath('ent_pay_inc', 'ent_pay_rb', '2026-12-08', '2026-12-08');
    if (shortest) shortestLatencies.push(shortest.elapsedMs);

    const diff = await queryCounterfactualDiff('2026-12-05', '2026-12-05', '2026-12-08');
    diffLatencies.push(diff.elapsedMs);
  }

  const percentile = (vals: number[], p: number) => {
    const sorted = [...vals].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)));
    return Number((sorted[idx] ?? 0).toFixed(2));
  };

  // 3. Connected Multi-Path Hyperscale Ladder (1,000N -> 10,000N -> 50,000N / 150,000+ bi-temporal edges)
  //    with indexed :Entity(id) lookup, cross-cluster connectivity, stale 2-hop trap rejection,
  //    seeded ego-subgraph PPR -> TOON, and real iterative Deletion-Minimal Witness contraction
  const scaleTiers: ScaleTierBenchmarkResult[] = [
    runRelateScaleTierBenchmark({
      tierName: 'Mid-Scale Connected Mesh',
      targetNodes: 1000,
      edgesPerBgNode: 3,
      queryIterations: 15,
    }),
    runRelateScaleTierBenchmark({
      tierName: 'Enterprise Connected Mesh',
      targetNodes: 10000,
      edgesPerBgNode: 3,
      queryIterations: 10,
    }),
    runRelateScaleTierBenchmark({
      tierName: 'Hyperscale Connected Stress',
      targetNodes: 50000,
      edgesPerBgNode: 3,
      queryIterations: 8,
    }),
  ];
  const topTier = scaleTiers[scaleTiers.length - 1];
  const witness = topTier.minimalWitness;

  // 4. Materialize single-statement idempotent Cypher 25 seed in data/fkskyo_enterprise.cypher
  // Executable verbatim in both RelateDb.execute() and `relate query --database fkskyo_enterprise.rl -f`.
  const enterpriseSeedCypher = [
    '// fkskyo — Single-Statement Idempotent Bi-Temporal Graph Seed (60 Nodes / 96 Edges)',
    '// Load via Relate CLI: relate query --database fkskyo_enterprise.rl -f data/fkskyo_enterprise.cypher',
    '// Verify active bi-temporal edges:',
    "//   MATCH (s)-[r]->(t) WHERE r.ingested_at <= '2026-12-08' AND r.valid_from <= '2026-12-08'",
    "//   AND (r.valid_until IS NULL OR r.valid_until > '2026-12-08' OR r.invalidated_at > '2026-12-08')",
    '//   RETURN s.name AS src, type(r) AS rel, t.name AS dst LIMIT 16',
    '',
    buildSeedCypherForWasm(ENTERPRISE_SCENARIO_PRESET.nodes, ENTERPRISE_SCENARIO_PRESET.edges),
    '',
  ].join('\n');

  fs.mkdirSync(path.join(repoRoot, 'data'), { recursive: true });
  fs.writeFileSync(path.join(repoRoot, 'data/fkskyo_enterprise.cypher'), enterpriseSeedCypher, 'utf-8');

  // 5. Write reproducible bench/RESULTS.md
  const md = [
    '# fkskyo Benchmark Results',
    '',
    `Generated reproducibly via \`npm run bench\` with **100% live \`@relate/relate-wasm ${relateVer}\`** execution (\`engineSource: ${report.engineSource}\`) across Part 1 (120 scenarios), Part 2 (60N/96E latency), and Part 3 (connected multi-path indexed scale ladder up to **${topTier.nodeCount.toLocaleString()} nodes / ${topTier.edgeCount.toLocaleString()} bi-temporal edges** + iterative Deletion-Minimal Causal Witness contraction).`,
    '',
    '## 1. 120-Scenario Seeded Bi-Temporal Accuracy Suite (Okapi BM25 Flat RAG vs. fkskyo on Relate WASM)',
    '',
    `Each PRNG seed generates 40 randomized multi-cluster bi-temporal graphs (18–27 nodes) synced into \`@relate/relate-wasm ${relateVer}\` and queried with parameterized bi-temporal Cypher 25 (\`valid_from\`, \`valid_until\`, \`ingested_at\`, \`invalidated_at\`), feeding Cypher-materialized relationship rows directly into Directed PPR and exact-ceiling TOON packing (compared apples-to-apples against minified 5-field JSON).`,
    '',
    '| Seed | Scenarios | Avg Graph | fkskyo Clean Pass | BM25 Clean Pass | fkskyo Stale Leaks | BM25 Stale Leaks | fkskyo Bridge Recall | BM25 Bridge Recall | Avg TOON vs. Compact JSON |',
    '| ---: | ---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...report.rows.map(
      (r) =>
        `| ${r.seed} | ${r.scenarios} | ${r.avgNodes}N / ${r.avgEdges}E | **${r.fkskyoCleanPass}/${r.scenarios}** | ${r.bm25CleanPass}/${r.scenarios} | **${r.fkskyoStaleLeaks}** | ${r.bm25StaleLeaks} | **${r.fkskyoBridgeRecall}/${r.scenarios}** | ${r.bm25BridgeRecall}/${r.scenarios} | −${r.avgToonSavingsPct}% |`,
    ),
    '',
    `**Overall (${report.totalScenarios} live Relate WASM scenarios in ${report.elapsedMs}ms):**`,
    `- **Clean Pass Rate:** fkskyo **${report.fkskyoCleanRatePct}%** vs. Okapi BM25 Flat RAG **${report.bm25CleanRatePct}%**`,
    `- **Stale Hallucination Rate:** fkskyo **${report.fkskyoStaleRatePct}%** vs. Okapi BM25 Flat RAG **${report.bm25StaleRatePct}%**`,
    `- **Multi-Hop Bridge Recall:** fkskyo **${report.fkskyoBridgeRatePct}%** vs. Okapi BM25 Flat RAG **${report.bm25BridgeRatePct}%**`,
    `- **Average TOON vs. Compact 5-Field JSON Savings:** **−${report.avgToonSavingsPct}% tokens**`,
    '',
    `## 2. Live \`@relate/relate-wasm ${relateVer}\` Latency on 60-Node / 96-Edge Enterprise Mesh`,
    '',
    `- **Initial Cypher MERGE Seed (60N / 96E):** \`${sync.elapsedMs}ms\``,
    `- **Bi-Temporal Active Subgraph Query (30 runs):** p50 = \`${percentile(activeLatencies, 50)}ms\`, p95 = \`${percentile(activeLatencies, 95)}ms\``,
    `- **Directed Cypher 25 \`SHORTEST 1\` Causal Path (30 runs):** p50 = \`${percentile(shortestLatencies, 50)}ms\`, p95 = \`${percentile(shortestLatencies, 95)}ms\``,
    `- **Counterfactual Truth-Flip Diff (2x Cypher, 30 runs):** p50 = \`${percentile(diffLatencies, 50)}ms\`, p95 = \`${percentile(diffLatencies, 95)}ms\``,
    '',
    `## 3. Connected Multi-Path Live \`@relate/relate-wasm ${relateVer}\` Scale Ladder (Up to ${topTier.nodeCount.toLocaleString()}N / ${topTier.edgeCount.toLocaleString()}E) & Iterative Deletion-Minimal Witness`,
    '',
    'Uses native Relate index `CREATE INDEX entity_id_idx FOR (n:Entity) ON (n.id)`, cross-cluster bridges connecting the operational DAG directly into the scaled background mesh, a superseded 2-hop shortcut trap (blocked by bi-temporal Cypher 25), O(local neighborhood) 3-hop ego extraction -> Directed PPR -> exact-ceiling TOON, and real **greedy iterative deletion-minimization** over the multi-path active causal DAG (`r.id IN $keptIds`).',
    '',
    '| Scale Tier | Live Graph Size | Stale Edges | Batch Seed | 3-Hop Ego p50 / p95 | `SHORTEST 1` p50 / p95 | Truth-Flip Diff p50 / p95 | TOON Tokens (Leaks) | Iterative Minimal Witness |',
    '| :--- | :---: | ---: | ---: | :---: | :---: | :---: | :---: | :---: |',
    ...scaleTiers.map(
      (t) =>
        `| ${t.tierName} | **${t.nodeCount.toLocaleString()}N / ${t.edgeCount.toLocaleString()}E** | ${t.staleEdgeCount.toLocaleString()} | ${t.totalSeedMs}ms | ${t.egoExtractP50Ms}ms / ${t.egoExtractP95Ms}ms | ${t.shortestP50Ms}ms / ${t.shortestP95Ms}ms | ${t.counterfactualDiffP50Ms}ms / ${t.counterfactualDiffP95Ms}ms | ${t.compiledToonTokens} tok (**${t.compiledStaleLeaks}** leaks) | **${t.minimalWitness.witnessEdgeIds.length}E** (${t.minimalWitness.candidateDagEdges} DAG -> −${t.minimalWitness.redundantEdgesPruned} pruned, ${t.minimalWitness.reductionRatioPct}% cut, ${t.minimalWitness.isDeletionMinimal ? 'VERIFIED' : 'FAILED'}) |`,
    ),
    '',
    `### Live Iterative Deletion-Minimal Causal Witness Proof at ${topTier.nodeCount.toLocaleString()} Nodes / ${topTier.edgeCount.toLocaleString()} Edges`,
    `- **Connected Operational Cluster:** Wired with **${witness.crossClusterEdgesConnected} live cross-cluster bridges** directly into the ${topTier.nodeCount.toLocaleString()}-node mesh (zero isolated islands).`,
    `- **Adversarial Stale Shortcut Trap Blocked:** \`${witness.staleShortcutsBlocked}\` retired 2-hop \`FAST_FALLBACK\` shortcut rejected by bi-temporal Cypher 25 (non-temporal shortest-path engines hallucinate this retired route).`,
    `- **Iterative Multi-Path Contraction:** Active candidate causal DAG contained **${witness.candidateDagEdges} edges** across overlapping 3-hop & 4-hop paths -> greedy deletion pruned **${witness.redundantEdgesPruned} redundant active edges** -> **${witness.witnessEdgeIds.length} strictly necessary witness edges** (**${witness.reductionRatioPct}% total graph reduction**).`,
    `- **Causal Chain:** \`${witness.witnessNodeNames.join(' -> ')}\` (\`${witness.witnessPredicates.join(' -> ')}\`)`,
    `- **Exhaustive Necessity Proof (\`isDeletionMinimal: ${witness.isDeletionMinimal}\`, verified in ${witness.totalProofMs}ms):**`,
    ...witness.edgeNecessityChecks.map(
      (c) =>
        `  - Excluding \`${c.removedEdgeId}\`: \`pathStillExists = ${c.pathStillExists}\` (\`${c.elapsedMs}ms\`)`,
    ),
    `- **Scoped Retroactive Audit (Dec 5 valid: Dec 5 known vs. Dec 8 known):** \`${topTier.retractedCount}\` retracted belief(s), \`${topTier.discoveredCount}\` newly discovered causal edge(s) inside a ${topTier.edgeCount.toLocaleString()}-edge graph.`,
    '',
    '## 4. Reproducible Local Relate CLI Seed & 600,000-Edge Hyperscale Command',
    '',
    'The 60-node / 96-edge single-statement idempotent Cypher 25 seed is committed at `data/fkskyo_enterprise.cypher`:',
    '',
    '```bash',
    'relate query --database fkskyo_enterprise.rl -f data/fkskyo_enterprise.cypher',
    'npm run cli -- query --scenario enterprise-mesh --valid 2026-12-08 --known 2026-12-08',
    'npm run cli -- scale --nodes 50000 --deg 3 --runs 8',
    'npm run bench:hyperscale   # 100,000 nodes / 600,000+ bi-temporal edges (>10x larger than 57.6K-edge baseline)',
    'npm run cli -- import-git .',
    '```',
    '',
  ].join('\n');

  fs.mkdirSync(path.join(repoRoot, 'bench'), { recursive: true });
  fs.writeFileSync(path.join(repoRoot, 'bench/RESULTS.md'), md, 'utf-8');
  console.log(md);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
