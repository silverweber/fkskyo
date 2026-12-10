#!/usr/bin/env npx tsx
/**
 * fkskyo Unprecedented Scale & Long-Duration Endurance Stress Suite
 *
 * Modes:
 *   --mode hyperscale : Push a SINGLE live @relate/relate-wasm instance past 1,000,000+ bi-temporal edges
 *                       with live 250K-edge milestone telemetry (ego, SHORTEST 1, minimal witness, diff, RSS)
 *                       and automatic OOM protection.
 *   --mode soak       : Seed a massive live @relate/relate-wasm graph and hammer it nonstop for --duration-sec
 *                       seconds with continuous bi-temporal mutations/supersessions, ego PPR/TOON compiles,
 *                       SHORTEST 1 proofs, iterative minimal witnesses, counterfactual diffs, and random hops.
 *   --mode chaos      : Execute 1,000 seeded adversarial scenarios on live @relate/relate-wasm + 1,000 sequential
 *                       MCP JSON-RPC 2.0 tool calls (including hostile inputs) and check memory/latency stability.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { RelateDb } from '@relate/relate-wasm';
import { isWasmTrap } from '@relate/relate-wasm/trap.js';
import type { EntityKind, TemporalEdge, TemporalNode } from '../src/data/fkskyoScenarios';
import { compileAgentContext } from '../src/lib/fkskyoEngine';
import {
  initRelateWasmSync,
  queryActiveEdgeIdsFromRelate,
  syncGraphToRelate,
} from '../src/lib/relateWasm';
import { runSeededStressBenchmarkWithRelate } from '../src/lib/stressBenchmark';
import { createMcpRuntime, handleMcpJsonRpc } from './fkskyo-mcp';

const require = createRequire(import.meta.url);
const wasmPath = require.resolve('@relate/relate-wasm/relate_bg.wasm');

interface WireEnvelope {
  rows?: Record<string, unknown>[];
  stats?: { nodes_created?: number; relationships_created?: number; properties_set?: number };
  elapsed_ms?: number;
  error?: string | null;
}

function parseFlags(argv: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith('--')) {
      const key = tok.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = 'true';
      }
    }
  }
  return flags;
}

function percentile(vals: number[], p: number): number {
  if (vals.length === 0) return 0;
  const sorted = [...vals].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)));
  return Number((sorted[idx] ?? 0).toFixed(2));
}

function getMemMb() {
  const m = process.memoryUsage();
  return {
    rssMb: Number((m.rss / (1024 * 1024)).toFixed(1)),
    heapUsedMb: Number((m.heapUsed / (1024 * 1024)).toFixed(1)),
    externalMb: Number((m.external / (1024 * 1024)).toFixed(1)),
  };
}

function execChecked(db: RelateDb, cypher: string, params: Record<string, unknown> | null): WireEnvelope {
  const raw = db.execute(cypher, params ? JSON.stringify(params) : null);
  const parsed = JSON.parse(raw) as WireEnvelope;
  if (parsed.error) {
    throw new Error(`Relate WASM Cypher error: ${parsed.error}`);
  }
  return parsed;
}

const PLANTED_NODES: { id: string; kind: EntityKind; name: string; summary: string }[] = [
  { id: 'scale_inc', kind: 'Incident', name: 'GlobalCheckoutStorm', summary: 'Cross-region checkout p99 spike above 2.1s.' },
  { id: 'scale_svc', kind: 'Service', name: 'PaymentOrchestrator', summary: 'Primary settlement orchestrator experiencing saturation.' },
  { id: 'scale_old_pol', kind: 'Policy', name: 'LegacySyncSignerV1', summary: 'Retired synchronous signing policy replaced on Dec 3.' },
  { id: 'scale_new_pol', kind: 'Policy', name: 'BurstKMSBatcherV3', summary: 'Active Dec 3 signing policy driving burst retries.' },
  { id: 'scale_dec', kind: 'Decision', name: 'EnforceHSMQuorumCap', summary: 'ADR-42 capping concurrent HSM quorum retries.' },
  { id: 'scale_db', kind: 'Service', name: 'HardwareHSMCluster', summary: 'Dedicated signing HSM cluster behind PaymentOrchestrator.' },
  { id: 'scale_rb', kind: 'Artifact', name: 'ZeroDowntimeFailoverRunbook', summary: 'Verified SRE playbook for draining HSM retry queues safely.' },
];

const PLANTED_EDGES = [
  { id: 'se_imp', src: 'scale_inc', dst: 'scale_svc', pred: 'IMPACTS', vf: '2026-12-07', vu: null, ing: '2026-12-07', inv: null, author: 'AlertWatcher', ev: 'GlobalCheckoutStorm triggered 12x p99 regression on PaymentOrchestrator.' },
  { id: 'se_stale_shortcut', src: 'scale_svc', dst: 'scale_rb', pred: 'FAST_FALLBACK', vf: '2026-11-10', vu: '2026-12-03', ing: '2026-11-10', inv: '2026-12-03', author: 'LegacyOps', ev: 'RETIRED direct bypass to ZeroDowntimeFailoverRunbook superseded by EnforceHSMQuorumCap on Dec 3.' },
  { id: 'se_old_pol', src: 'scale_svc', dst: 'scale_old_pol', pred: 'USES_POLICY', vf: '2026-11-10', vu: '2026-12-03', ing: '2026-11-10', inv: '2026-12-08', author: 'PlatformSeed', ev: 'PaymentOrchestrator was believed to still run LegacySyncSignerV1 until Dec 8 retroactive audit.' },
  { id: 'se_new_pol', src: 'scale_svc', dst: 'scale_new_pol', pred: 'USES_POLICY', vf: '2026-12-03', vu: null, ing: '2026-12-03', inv: null, author: 'ReleaseBot', ev: 'Dec 3 rollout switched PaymentOrchestrator to BurstKMSBatcherV3.' },
  { id: 'se_old_shield', src: 'scale_old_pol', dst: 'scale_db', pred: 'SHIELDS', vf: '2026-11-10', vu: '2026-12-03', ing: '2026-11-10', inv: '2026-12-08', author: 'PlatformSeed', ev: 'LegacySyncSignerV1 was believed to shield HardwareHSMCluster until Dec 8 audit.' },
  { id: 'se_sat', src: 'scale_new_pol', dst: 'scale_db', pred: 'SATURATES', vf: '2026-12-03', vu: null, ing: '2026-12-08', inv: null, author: 'PostmortemBot', ev: 'Retroactive Dec 8 audit proved BurstKMSBatcherV3 saturated HardwareHSMCluster since Dec 3.' },
  { id: 'se_mit', src: 'scale_db', dst: 'scale_rb', pred: 'MITIGATED_BY', vf: '2026-12-04', vu: null, ing: '2026-12-04', inv: null, author: 'SREBot', ev: 'HardwareHSMCluster saturation is mitigated by ZeroDowntimeFailoverRunbook.' },
  { id: 'se_gov', src: 'scale_svc', dst: 'scale_dec', pred: 'GOVERNED_BY', vf: '2026-12-04', vu: null, ing: '2026-12-04', inv: null, author: 'ArchBot', ev: 'ADR-42 enforces EnforceHSMQuorumCap on PaymentOrchestrator.' },
  { id: 'se_act', src: 'scale_dec', dst: 'scale_rb', pred: 'ACTIVATES', vf: '2026-12-04', vu: null, ing: '2026-12-04', inv: null, author: 'SREBot', ev: 'EnforceHSMQuorumCap automatically triggers ZeroDowntimeFailoverRunbook.' },
];

const EDGE_INSERT_CYPHER = `
  UNWIND $rows AS row
  MATCH (a:Entity {id: row.src}), (b:Entity {id: row.dst})
  CREATE (a)-[r:CAUSAL_LINK {
    id: row.id,
    predicate: row.pred,
    valid_from: row.vf,
    valid_until: row.vu,
    ingested_at: row.ing,
    invalidated_at: row.inv,
    author: row.author,
    evidence: row.ev
  }]->(b)
`;

const EGO_SUBGRAPH_CYPHER = `
  MATCH (s0:Entity {id: $seed})-[r1:CAUSAL_LINK]->(s1:Entity)
  WHERE r1.ingested_at <= $known
    AND r1.valid_from <= $valid
    AND (r1.valid_until IS NULL OR r1.valid_until > $valid OR r1.invalidated_at > $known)
    AND NOT r1.predicate = 'OBSERVED_BY'
  OPTIONAL MATCH (s1)-[r2:CAUSAL_LINK]->(s2:Entity)
  WHERE r2.ingested_at <= $known
    AND r2.valid_from <= $valid
    AND (r2.valid_until IS NULL OR r2.valid_until > $valid OR r2.invalidated_at > $known)
    AND NOT r2.predicate = 'OBSERVED_BY'
  OPTIONAL MATCH (s2)-[r3:CAUSAL_LINK]->(s3:Entity)
  WHERE r3.ingested_at <= $known
    AND r3.valid_from <= $valid
    AND (r3.valid_until IS NULL OR r3.valid_until > $valid OR r3.invalidated_at > $known)
    AND NOT r3.predicate = 'OBSERVED_BY'
  RETURN
    s0.id AS n0_id, s0.kind AS n0_kind, s0.name AS n0_name, s0.summary AS n0_sum,
    r1.id AS e1_id, r1.predicate AS e1_pred, r1.valid_from AS e1_vf, r1.ingested_at AS e1_ing, r1.author AS e1_auth, r1.evidence AS e1_ev,
    s1.id AS n1_id, s1.kind AS n1_kind, s1.name AS n1_name, s1.summary AS n1_sum,
    r2.id AS e2_id, r2.predicate AS e2_pred, r2.valid_from AS e2_vf, r2.ingested_at AS e2_ing, r2.author AS e2_auth, r2.evidence AS e2_ev,
    s2.id AS n2_id, s2.kind AS n2_kind, s2.name AS n2_name, s2.summary AS n2_sum,
    r3.id AS e3_id, r3.predicate AS e3_pred, r3.valid_from AS e3_vf, r3.ingested_at AS e3_ing, r3.author AS e3_auth, r3.evidence AS e3_ev,
    s3.id AS n3_id, s3.kind AS n3_kind, s3.name AS n3_name, s3.summary AS n3_sum
`;

const SHORTEST_CYPHER = `
  MATCH p = SHORTEST 1 (a:Entity {id: $src})
    (()-[r:CAUSAL_LINK WHERE r.ingested_at <= $known
      AND r.valid_from <= $valid
      AND (r.valid_until IS NULL OR r.valid_until > $valid OR r.invalidated_at > $known)]->()){1,5}
    (b:Entity {id: $dst})
  RETURN [n IN nodes(p) | n.name] AS nodeNames,
         [rel IN relationships(p) | rel.id] AS edgeIds,
         [rel IN relationships(p) | rel.predicate] AS predicates
`;

const CANDIDATE_DAG_CYPHER = `
  MATCH p = (a:Entity {id: $src})
    (()-[r:CAUSAL_LINK WHERE r.ingested_at <= $known
      AND r.valid_from <= $valid
      AND (r.valid_until IS NULL OR r.valid_until > $valid OR r.invalidated_at > $known)]->()){1,4}
    (b:Entity {id: $dst})
  RETURN [rel IN relationships(p) | rel.id] AS edgeIds
`;

const REACHABLE_IN_SUBSET_CYPHER = `
  MATCH p = SHORTEST 1 (a:Entity {id: $src})
    (()-[r:CAUSAL_LINK WHERE r.id IN $keptIds]->()){1,5}
    (b:Entity {id: $dst})
  RETURN [n IN nodes(p) | n.name] AS nodeNames,
         [rel IN relationships(p) | rel.id] AS edgeIds,
         [rel IN relationships(p) | rel.predicate] AS predicates
`;

const SCOPED_DIFF_CYPHER = `
  MATCH (s:Entity {id: $seed})-[r:CAUSAL_LINK]->(t:Entity)
  WHERE r.ingested_at <= $known
    AND r.valid_from <= $valid
    AND (r.valid_until IS NULL OR r.valid_until > $valid OR r.invalidated_at > $known)
    AND NOT r.predicate = 'OBSERVED_BY'
  RETURN r.id AS id
  UNION
  MATCH (s:Entity {id: $seed})-[r1:CAUSAL_LINK]->(mid:Entity)-[r:CAUSAL_LINK]->(t:Entity)
  WHERE NOT r1.predicate = 'OBSERVED_BY'
    AND r1.ingested_at <= $known
    AND r1.valid_from <= $valid
    AND (r1.valid_until IS NULL OR r1.valid_until > $valid OR r1.invalidated_at > $known)
    AND r.ingested_at <= $known
    AND r.valid_from <= $valid
    AND (r.valid_until IS NULL OR r.valid_until > $valid OR r.invalidated_at > $known)
  RETURN r.id AS id
`;

const RANDOM_HOP_CYPHER = `
  MATCH (a:Entity {id: $seed})-[r1:CAUSAL_LINK]->(b:Entity)
  WHERE r1.ingested_at <= $known
    AND r1.valid_from <= $valid
    AND (r1.valid_until IS NULL OR r1.valid_until > $valid OR r1.invalidated_at > $known)
  OPTIONAL MATCH (b)-[r2:CAUSAL_LINK]->(c:Entity)
  WHERE r2.ingested_at <= $known
    AND r2.valid_from <= $valid
    AND (r2.valid_until IS NULL OR r2.valid_until > $valid OR r2.invalidated_at > $known)
  RETURN count(r1) AS hop1, count(r2) AS hop2
`;

function runProbeSuiteOnLiveDb(db: RelateDb, totalEdges: number, includeWitness: boolean) {
  // 1. Ego-subgraph + PPR/TOON compile
  const tEgo = performance.now();
  const egoRes = execChecked(db, EGO_SUBGRAPH_CYPHER, {
    seed: 'scale_inc',
    valid: '2026-12-08',
    known: '2026-12-08',
  });
  const egoMs = performance.now() - tEgo;

  const egoNodeMap = new Map<string, TemporalNode>();
  const egoEdgeMap = new Map<string, TemporalEdge>();
  const regN = (id: unknown, kind: unknown, name: unknown, sum: unknown) => {
    if (!id) return;
    const sid = String(id);
    if (egoNodeMap.has(sid)) return;
    const nName = String(name ?? sid);
    const nSum = String(sum ?? '');
    egoNodeMap.set(sid, {
      id: sid,
      label: String(kind ?? 'Service') as EntityKind,
      name: nName,
      summary: nSum,
      keywords: `${nName} ${nSum}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean),
      x: 0,
      y: 0,
    });
  };
  const regE = (id: unknown, src: unknown, dst: unknown, pred: unknown, vf: unknown, ing: unknown, auth: unknown, ev: unknown) => {
    if (!id || !src || !dst) return;
    const eid = String(id);
    if (egoEdgeMap.has(eid)) return;
    egoEdgeMap.set(eid, {
      id: eid,
      source: String(src),
      target: String(dst),
      predicate: String(pred ?? 'CAUSAL_LINK'),
      validFrom: String(vf ?? '2026-12-08'),
      validUntil: null,
      ingestedAt: String(ing ?? '2026-12-08'),
      author: String(auth ?? 'RelateWasm'),
      evidence: String(ev ?? ''),
    });
  };
  for (const row of egoRes.rows ?? []) {
    regN(row.n0_id, row.n0_kind, row.n0_name, row.n0_sum);
    regN(row.n1_id, row.n1_kind, row.n1_name, row.n1_sum);
    regN(row.n2_id, row.n2_kind, row.n2_name, row.n2_sum);
    regN(row.n3_id, row.n3_kind, row.n3_name, row.n3_sum);
    regE(row.e1_id, row.n0_id, row.n1_id, row.e1_pred, row.e1_vf, row.e1_ing, row.e1_auth, row.e1_ev);
    regE(row.e2_id, row.n1_id, row.n2_id, row.e2_pred, row.e2_vf, row.e2_ing, row.e2_auth, row.e2_ev);
    regE(row.e3_id, row.n2_id, row.n3_id, row.e3_pred, row.e3_vf, row.e3_ing, row.e3_auth, row.e3_ev);
  }
  const egoEdges = Array.from(egoEdgeMap.values());
  const compiled = compileAgentContext({
    nodes: Array.from(egoNodeMap.values()),
    edges: egoEdges,
    taskQuery: 'Why did GlobalCheckoutStorm degrade PaymentOrchestrator and how should SRE mitigate it?',
    fallbackSeedIds: ['scale_inc', 'scale_svc'],
    validAsOf: '2026-12-08',
    knownAsOf: '2026-12-08',
    tokenBudget: 160,
    wasmActiveEdges: egoEdges,
  });
  const packedIds = new Set(compiled.packedFacts.map((f) => f.edge.id));
  const staleLeaks = ['se_old_pol', 'se_old_shield', 'se_stale_shortcut'].filter((id) => packedIds.has(id)).length;
  const bridgeRecovered = packedIds.has('se_act') || packedIds.has('se_sat');

  // 2. Cypher 25 SHORTEST 1
  const tShortest = performance.now();
  const spRes = execChecked(db, SHORTEST_CYPHER, {
    src: 'scale_inc',
    dst: 'scale_rb',
    valid: '2026-12-08',
    known: '2026-12-08',
  });
  const shortestMs = performance.now() - tShortest;
  const shortestEdgeIds: string[] = Array.isArray(spRes.rows?.[0]?.edgeIds)
    ? (spRes.rows![0].edgeIds as unknown[]).map(String)
    : [];
  const staleTrapBlocked = shortestEdgeIds.length > 0 && !shortestEdgeIds.includes('se_stale_shortcut');

  // 3. Scoped Indexed Counterfactual Truth-Flip Diff (Dec 5 valid: Dec 5 known vs Dec 8 known)
  const tDiff = performance.now();
  const earlierRows = execChecked(db, SCOPED_DIFF_CYPHER, {
    seed: 'scale_svc',
    valid: '2026-12-05',
    known: '2026-12-05',
  }).rows ?? [];
  const laterRows = execChecked(db, SCOPED_DIFF_CYPHER, {
    seed: 'scale_svc',
    valid: '2026-12-05',
    known: '2026-12-08',
  }).rows ?? [];
  const diffMs = performance.now() - tDiff;
  const earlierSet = new Set(earlierRows.map((r) => String(r.id)));
  const laterSet = new Set(laterRows.map((r) => String(r.id)));
  let retracted = 0;
  let discovered = 0;
  for (const id of earlierSet) if (!laterSet.has(id)) retracted += 1;
  for (const id of laterSet) if (!earlierSet.has(id)) discovered += 1;

  // 4. Optional full Iterative Deletion-Minimal Causal Witness
  let witnessMs = 0;
  let isDeletionMinimal = true;
  let pruned = 0;
  let witnessEdges = shortestEdgeIds.length;
  let reductionRatioPct = 0;
  if (includeWitness) {
    const tW = performance.now();
    const dagRes = execChecked(db, CANDIDATE_DAG_CYPHER, {
      src: 'scale_inc',
      dst: 'scale_rb',
      valid: '2026-12-08',
      known: '2026-12-08',
    });
    const shortestSet = new Set(shortestEdgeIds);
    const candSet = new Set<string>();
    for (const row of dagRes.rows ?? []) {
      for (const id of Array.isArray(row.edgeIds) ? (row.edgeIds as unknown[]).map(String) : []) {
        candSet.add(id);
      }
    }
    const cand = Array.from(candSet);
    const order = [...cand.filter((id) => !shortestSet.has(id)), ...cand.filter((id) => shortestSet.has(id))];
    const kept = new Set(cand);
    for (const cid of order) {
      if (!kept.has(cid)) continue;
      const trial = Array.from(kept).filter((id) => id !== cid);
      if (trial.length === 0) continue;
      const chk = execChecked(db, REACHABLE_IN_SUBSET_CYPHER, {
        src: 'scale_inc',
        dst: 'scale_rb',
        keptIds: trial,
      });
      if ((chk.rows?.length ?? 0) > 0) {
        kept.delete(cid);
        pruned += 1;
      }
    }
    const finalIds = Array.from(kept);
    witnessEdges = finalIds.length;
    for (const rem of finalIds) {
      const trial = finalIds.filter((id) => id !== rem);
      const chk = trial.length === 0
        ? { rows: [] }
        : execChecked(db, REACHABLE_IN_SUBSET_CYPHER, { src: 'scale_inc', dst: 'scale_rb', keptIds: trial });
      if ((chk.rows?.length ?? 0) > 0) {
        isDeletionMinimal = false;
      }
    }
    witnessMs = performance.now() - tW;
    reductionRatioPct = Number(((1 - witnessEdges / Math.max(1, totalEdges)) * 100).toFixed(5));
  }

  return {
    egoMs: Number(egoMs.toFixed(2)),
    shortestMs: Number(shortestMs.toFixed(2)),
    diffMs: Number(diffMs.toFixed(2)),
    witnessMs: Number(witnessMs.toFixed(2)),
    staleLeaks,
    bridgeRecovered,
    toonTokens: compiled.toonTokens,
    savingsPct: compiled.formatSavingsPercent,
    staleTrapBlocked,
    retracted,
    discovered,
    isDeletionMinimal,
    pruned,
    witnessEdges,
    reductionRatioPct,
  };
}

function seedMassiveGraph(
  db: RelateDb,
  targetNodes: number,
  edgesPerBgNode: number,
  maxRssMb: number,
  milestoneEveryEdges: number,
  batchEdgesTarget = 20000,
) {
  execChecked(db, 'CREATE INDEX entity_id_idx FOR (n:Entity) ON (n.id)', null);
  const bgNodeCount = Math.max(0, targetNodes - PLANTED_NODES.length);
  const tStart = performance.now();

  let nodesCreated = 0;
  nodesCreated += execChecked(
    db,
    'UNWIND $rows AS row CREATE (n:Entity {id: row.id, kind: row.kind, name: row.name, summary: row.summary})',
    { rows: PLANTED_NODES },
  ).stats?.nodes_created ?? 0;

  const kinds: EntityKind[] = ['Service', 'Policy', 'Decision', 'Artifact', 'Incident'];
  const NODE_BATCH = 10000;
  for (let start = 0; start < bgNodeCount; start += NODE_BATCH) {
    const end = Math.min(bgNodeCount, start + NODE_BATCH);
    const slice: Record<string, unknown>[] = [];
    for (let i = start; i < end; i++) {
      slice.push({
        id: `bg_${i}`,
        kind: kinds[i % 5],
        name: `M_${i}`,
        summary: `Cluster node ${i}`,
      });
    }
    nodesCreated += execChecked(
      db,
      'UNWIND $rows AS row CREATE (n:Entity {id: row.id, kind: row.kind, name: row.name, summary: row.summary})',
      { rows: slice },
    ).stats?.nodes_created ?? 0;
  }
  const seedNodeSec = Number(((performance.now() - tStart) / 1000).toFixed(2));
  console.log(
    `[SEED] Nodes ready: ${nodesCreated.toLocaleString()} nodes in ${seedNodeSec}s | RSS=${getMemMb().rssMb} MB`,
  );

  let edgesCreated = 0;
  let staleEdges = 0;
  edgesCreated += execChecked(db, EDGE_INSERT_CYPHER, { rows: PLANTED_EDGES }).stats?.relationships_created ?? 0;
  staleEdges += PLANTED_EDGES.filter((e) => e.vu !== null).length;

  // Cross-cluster links
  const crossEdges: Record<string, unknown>[] = [];
  const crossCount = Math.min(16, bgNodeCount);
  for (let i = 0; i < crossCount; i++) {
    const isStaleOut = i % 3 === 0;
    if (isStaleOut) staleEdges += 1;
    crossEdges.push({
      id: `xc_out_${i}`,
      src: i % 2 === 0 ? 'scale_svc' : 'scale_inc',
      dst: `bg_${i}`,
      pred: 'OBSERVED_BY',
      vf: '2026-11-20',
      vu: isStaleOut ? '2026-12-03' : null,
      ing: '2026-11-20',
      inv: isStaleOut ? '2026-12-03' : null,
      author: 'MeshBridge',
      ev: `Feed ${i}`,
    });
    const bgSrc = (i * 13 + 5) % bgNodeCount;
    crossEdges.push({
      id: `xc_in_${i}`,
      src: `bg_${bgSrc}`,
      dst: i % 2 === 0 ? 'scale_inc' : 'scale_db',
      pred: 'FEEDS_SIGNAL',
      vf: '2026-11-22',
      vu: null,
      ing: '2026-11-22',
      inv: null,
      author: 'MeshBridge',
      ev: `Signal ${bgSrc}`,
    });
  }
  edgesCreated += execChecked(db, EDGE_INSERT_CYPHER, { rows: crossEdges }).stats?.relationships_created ?? 0;

  const milestones: Record<string, unknown>[] = [];
  let nextMilestone = milestoneEveryEdges;
  let stoppedEarlyReason: string | null = null;

  const EDGE_NODE_BATCH = Math.max(500, Math.floor(batchEdgesTarget / Math.max(1, edgesPerBgNode)));
  const tEdgeStart = performance.now();

  for (let start = 0; start < bgNodeCount; start += EDGE_NODE_BATCH) {
    const mem = getMemMb();
    if (mem.rssMb >= maxRssMb) {
      stoppedEarlyReason = `Reached safety RSS cap (${mem.rssMb} MB >= ${maxRssMb} MB) cleanly with zero traps`;
      console.log(`[GUARD] ${stoppedEarlyReason} at ${edgesCreated.toLocaleString()} edges.`);
      break;
    }

    const end = Math.min(bgNodeCount, start + EDGE_NODE_BATCH);
    const batch: Record<string, unknown>[] = [];
    for (let i = start; i < end; i++) {
      for (let k = 1; k <= edgesPerBgNode; k++) {
        const dst = (i + k * 7919 + (i % 13)) % bgNodeCount;
        if (dst === i) continue;
        const isStale = (i + k) % 4 === 0;
        if (isStale) staleEdges += 1;
        batch.push({
          id: `be_${i}_${k}`,
          src: `bg_${i}`,
          dst: `bg_${dst}`,
          pred: k % 3 === 1 ? 'DEPENDS_ON' : k % 3 === 2 ? 'USES_POLICY' : 'ROUTES_TO',
          vf: '2026-11-15',
          vu: isStale ? '2026-12-03' : null,
          ing: '2026-11-15',
          inv: isStale ? '2026-12-03' : null,
          author: 'MS',
          ev: isStale ? 'sup' : 'act',
        });
      }
    }
    if (batch.length > 0) {
      edgesCreated += execChecked(db, EDGE_INSERT_CYPHER, { rows: batch }).stats?.relationships_created ?? 0;
    }

    if (milestoneEveryEdges > 0 && edgesCreated >= nextMilestone) {
      const elapsedSec = Number(((performance.now() - tEdgeStart) / 1000).toFixed(2));
      const probe = runProbeSuiteOnLiveDb(db, edgesCreated, true);
      const curMem = getMemMb();
      const row = {
        nodesCreated,
        edgesCreated,
        staleEdges,
        elapsedSeedSec: elapsedSec,
        edgesPerSec: Math.round(edgesCreated / Math.max(0.01, elapsedSec)),
        ...curMem,
        ...probe,
      };
      milestones.push(row);
      console.log(
        `[MILESTONE] ${edgesCreated.toLocaleString()}E (${staleEdges.toLocaleString()} stale) | ${elapsedSec}s (${row.edgesPerSec.toLocaleString()} E/s) | RSS=${curMem.rssMb}MB | ego=${probe.egoMs}ms | SHORTEST1=${probe.shortestMs}ms | diff=${probe.diffMs}ms | witness=${probe.witnessMs}ms (min=${probe.isDeletionMinimal}, cut=${probe.reductionRatioPct}%) | leaks=${probe.staleLeaks}`,
      );
      while (nextMilestone <= edgesCreated) nextMilestone += milestoneEveryEdges;
    }
  }

  const totalSeedSec = Number(((performance.now() - tStart) / 1000).toFixed(2));
  return {
    nodesCreated,
    edgesCreated,
    staleEdges,
    bgNodeCount,
    totalSeedSec,
    stoppedEarlyReason,
    milestones,
  };
}

async function runHyperscaleMode(flags: Record<string, string>) {
  const targetNodes = Number(flags.nodes ?? 250000);
  const edgesPerBgNode = Number(flags.deg ?? 6);
  const maxRssMb = Number(flags['max-rss-mb'] ?? 2700);
  const milestoneEvery = Number(flags.milestone ?? 250000);
  const batchEdges = Number(flags['batch-edges'] ?? 20000);

  console.log(
    `\n=== PHASE 1: UNPRECEDENTED HYPERSCALE CEILING PROBE (target=${targetNodes.toLocaleString()}N / ${(targetNodes * edgesPerBgNode).toLocaleString()}E, RSS guard=${maxRssMb}MB) ===`,
  );
  const db = new RelateDb();
  try {
    const seeded = seedMassiveGraph(db, targetNodes, edgesPerBgNode, maxRssMb, milestoneEvery, batchEdges);

    // Final 30-iteration latency sweep at peak live scale
    const egoLats: number[] = [];
    const shortestLats: number[] = [];
    const diffLats: number[] = [];
    const randLats: number[] = [];
    let staleLeaksTotal = 0;
    let trapsBlockedCount = 0;
    const runs = 30;
    for (let i = 0; i < runs; i++) {
      const p = runProbeSuiteOnLiveDb(db, seeded.edgesCreated, i === 0);
      egoLats.push(p.egoMs);
      shortestLats.push(p.shortestMs);
      diffLats.push(p.diffMs);
      staleLeaksTotal += p.staleLeaks;
      if (p.staleTrapBlocked) trapsBlockedCount += 1;

      const tR = performance.now();
      execChecked(db, RANDOM_HOP_CYPHER, {
        seed: `bg_${(i * 7919) % Math.max(1, seeded.bgNodeCount)}`,
        valid: '2026-12-08',
        known: '2026-12-08',
      });
      randLats.push(Number((performance.now() - tR).toFixed(2)));
    }
    const finalWitness = runProbeSuiteOnLiveDb(db, seeded.edgesCreated, true);
    const endMem = getMemMb();

    const summary = {
      phase: 'hyperscale',
      timestamp: new Date().toISOString(),
      nodesCreated: seeded.nodesCreated,
      edgesCreated: seeded.edgesCreated,
      staleEdges: seeded.staleEdges,
      totalSeedSec: seeded.totalSeedSec,
      stoppedEarlyReason: seeded.stoppedEarlyReason,
      peakMemory: endMem,
      bytesPerEdgeEstimate: Math.round((endMem.rssMb * 1024 * 1024) / Math.max(1, seeded.edgesCreated)),
      peakLatenciesMs: {
        egoP50: percentile(egoLats, 50),
        egoP95: percentile(egoLats, 95),
        egoP99: percentile(egoLats, 99),
        shortestP50: percentile(shortestLats, 50),
        shortestP95: percentile(shortestLats, 95),
        shortestP99: percentile(shortestLats, 99),
        diffP50: percentile(diffLats, 50),
        diffP95: percentile(diffLats, 95),
        random2HopP50: percentile(randLats, 50),
        random2HopP95: percentile(randLats, 95),
      },
      correctness: {
        runs,
        staleLeaksTotal,
        trapsBlockedCount,
        bridgeRecovered: finalWitness.bridgeRecovered,
        isDeletionMinimal: finalWitness.isDeletionMinimal,
        witnessEdges: finalWitness.witnessEdges,
        redundantPruned: finalWitness.pruned,
        reductionRatioPct: finalWitness.reductionRatioPct,
        retractedCount: finalWitness.retracted,
        discoveredCount: finalWitness.discovered,
      },
      milestones: seeded.milestones,
    };

    console.log('\n[HYPERSCALE SUMMARY]');
    console.log(JSON.stringify(summary, null, 2));
    return summary;
  } finally {
    db.free();
  }
}

async function runSoakMode(flags: Record<string, string>) {
  const targetNodes = Number(flags.nodes ?? 170000);
  const edgesPerBgNode = Number(flags.deg ?? 6);
  const durationSec = Number(flags['duration-sec'] ?? 180);
  const maxRssMb = Number(flags['max-rss-mb'] ?? 2700);
  const windowSec = Number(flags['window-sec'] ?? 15);

  console.log(
    `\n=== PHASE 2: LONG-DURATION LIVE MUTATION & QUERY ENDURANCE SOAK (${targetNodes.toLocaleString()}N / ${(targetNodes * edgesPerBgNode).toLocaleString()}E for ${durationSec}s) ===`,
  );
  const db = new RelateDb();
  try {
    const seeded = seedMassiveGraph(db, targetNodes, edgesPerBgNode, maxRssMb, 0);
    console.log(
      `[SOAK START] Graph live: ${seeded.nodesCreated.toLocaleString()}N / ${seeded.edgesCreated.toLocaleString()}E | Starting ${durationSec}s continuous hammer | RSS=${getMemMb().rssMb}MB`,
    );

    // Seed an active rotating policy slot on scale_svc that we will supersede live hundreds/thousands of times!
    execChecked(
      db,
      'CREATE (p:Entity {id: $id, kind: "Policy", name: $name, summary: "Rotating soak policy"})',
      { id: 'soak_pol_0', name: 'SoakPolicyV0' },
    );
    execChecked(
      db,
      `MATCH (s:Entity {id: 'scale_svc'}), (p:Entity {id: $pid})
       CREATE (s)-[r:CAUSAL_LINK {
         id: $eid, predicate: 'SOAK_POLICY', valid_from: '2026-12-08', valid_until: null,
         ingested_at: '2026-12-08', invalidated_at: null, author: 'SoakBot', evidence: 'Initial soak policy'
       }]->(p)`,
      { pid: 'soak_pol_0', eid: 'soak_edge_0' },
    );

    const tSoakStart = performance.now();
    const deadlineMs = tSoakStart + durationSec * 1000;
    let nextWindowMs = tSoakStart + windowSec * 1000;

    let cycles = 0;
    let totalQueries = 0;
    let totalLiveSupersessions = 0;
    let witnessChecks = 0;
    let witnessFailures = 0;
    let staleLeaksTotal = 0;
    let trapFailures = 0;
    let mutationVerificationFailures = 0;
    let wasmTraps = 0;

    const allEgo: number[] = [];
    const allShortest: number[] = [];
    const allDiff: number[] = [];
    const allMutate: number[] = [];
    const allRandHop: number[] = [];

    let winCycles = 0;
    let winEgo: number[] = [];
    let winShortest: number[] = [];
    let winMutate: number[] = [];
    const windows: Record<string, unknown>[] = [];
    const startMem = getMemMb();

    while (performance.now() < deadlineMs) {
      cycles += 1;
      winCycles += 1;
      try {
        // A. Live non-destructive supersession on the 1M+ edge graph every 5th cycle
        if (cycles % 5 === 0) {
          const prevVer = totalLiveSupersessions;
          const nextVer = prevVer + 1;
          const tMut = performance.now();
          // Supersede prior active SOAK_POLICY edge (non-destructive) and create new active edge
          execChecked(
            db,
            `MATCH (s:Entity {id: 'scale_svc'})-[old:CAUSAL_LINK {predicate: 'SOAK_POLICY'}]->(:Entity)
             WHERE old.valid_until IS NULL
             SET old.valid_until = '2026-12-08', old.invalidated_at = '2026-12-08'`,
            null,
          );
          execChecked(
            db,
            `CREATE (p:Entity {id: $pid, kind: 'Policy', name: $pname, summary: 'Rotated live soak policy'})`,
            { pid: `soak_pol_${nextVer}`, pname: `SoakPolicyV${nextVer}` },
          );
          execChecked(
            db,
            `MATCH (s:Entity {id: 'scale_svc'}), (p:Entity {id: $pid})
             CREATE (s)-[r:CAUSAL_LINK {
               id: $eid, predicate: 'SOAK_POLICY', valid_from: '2026-12-08', valid_until: null,
               ingested_at: '2026-12-08', invalidated_at: null, author: 'SoakBot', evidence: $ev
             }]->(p)`,
            { pid: `soak_pol_${nextVer}`, eid: `soak_edge_${nextVer}`, ev: `Supersession #${nextVer}` },
          );
          // Verify exactly 1 active SOAK_POLICY remains and it is the newly written one!
          const verifyActive = execChecked(
            db,
            `MATCH (s:Entity {id: 'scale_svc'})-[r:CAUSAL_LINK {predicate: 'SOAK_POLICY'}]->(p:Entity)
             WHERE r.ingested_at <= '2026-12-08'
               AND r.valid_from <= '2026-12-08'
               AND (r.valid_until IS NULL OR r.valid_until > '2026-12-08' OR r.invalidated_at > '2026-12-08')
             RETURN r.id AS eid, p.name AS pname`,
            null,
          );
          const mutMs = Number((performance.now() - tMut).toFixed(2));
          allMutate.push(mutMs);
          winMutate.push(mutMs);
          totalLiveSupersessions += 1;
          totalQueries += 4;
          if ((verifyActive.rows?.length ?? 0) !== 1 || verifyActive.rows?.[0]?.eid !== `soak_edge_${nextVer}`) {
            mutationVerificationFailures += 1;
          }
        }

        // B. Full probe: Ego + PPR/TOON + SHORTEST 1 + Truth-Flip Diff (+ Minimal Witness every 20 cycles)
        const doWitness = cycles % 20 === 1;
        const p = runProbeSuiteOnLiveDb(db, seeded.edgesCreated + totalLiveSupersessions, doWitness);
        allEgo.push(p.egoMs);
        allShortest.push(p.shortestMs);
        allDiff.push(p.diffMs);
        winEgo.push(p.egoMs);
        winShortest.push(p.shortestMs);
        totalQueries += doWitness ? 14 : 4;

        staleLeaksTotal += p.staleLeaks;
        if (!p.staleTrapBlocked) trapFailures += 1;
        if (doWitness) {
          witnessChecks += 1;
          if (!p.isDeletionMinimal || p.pruned < 3) witnessFailures += 1;
        }

        // C. Random cold-node 2-hop traversal across the massive mesh
        const tRand = performance.now();
        const randIdx = (cycles * 104729) % Math.max(1, seeded.bgNodeCount);
        execChecked(db, RANDOM_HOP_CYPHER, {
          seed: `bg_${randIdx}`,
          valid: '2026-12-08',
          known: '2026-12-08',
        });
        allRandHop.push(Number((performance.now() - tRand).toFixed(2)));
        totalQueries += 1;
      } catch (err) {
        if (isWasmTrap(err)) {
          wasmTraps += 1;
        }
        throw err;
      }

      const now = performance.now();
      if (now >= nextWindowMs || now >= deadlineMs) {
        const elapsedSec = Number(((now - tSoakStart) / 1000).toFixed(1));
        const mem = getMemMb();
        const wRow = {
          elapsedSec,
          winCycles,
          totalCycles: cycles,
          totalQueries,
          totalLiveSupersessions,
          egoP50Ms: percentile(winEgo, 50),
          egoP95Ms: percentile(winEgo, 95),
          shortestP50Ms: percentile(winShortest, 50),
          shortestP95Ms: percentile(winShortest, 95),
          mutateP50Ms: percentile(winMutate, 50),
          rssMb: mem.rssMb,
          heapUsedMb: mem.heapUsedMb,
        };
        windows.push(wRow);
        console.log(
          `[SOAK t=${elapsedSec}s] cycles=${cycles} queries=${totalQueries} supersessions=${totalLiveSupersessions} | ego p50/p95=${wRow.egoP50Ms}/${wRow.egoP95Ms}ms | SHORTEST1 p50/p95=${wRow.shortestP50Ms}/${wRow.shortestP95Ms}ms | mut p50=${wRow.mutateP50Ms}ms | RSS=${mem.rssMb}MB heap=${mem.heapUsedMb}MB | leaks=${staleLeaksTotal} traps=${wasmTraps}`,
        );
        winCycles = 0;
        winEgo = [];
        winShortest = [];
        winMutate = [];
        nextWindowMs = now + windowSec * 1000;
      }
    }

    const totalSoakSec = Number(((performance.now() - tSoakStart) / 1000).toFixed(2));
    const endMem = getMemMb();
    const rssDeltaMb = Number((endMem.rssMb - startMem.rssMb).toFixed(1));
    const firstWin = windows[0] as { shortestP95Ms?: number; egoP95Ms?: number } | undefined;
    const lastWin = windows[windows.length - 1] as { shortestP95Ms?: number; egoP95Ms?: number } | undefined;

    const summary = {
      phase: 'soak',
      timestamp: new Date().toISOString(),
      graphNodes: seeded.nodesCreated + totalLiveSupersessions + 1,
      graphEdges: seeded.edgesCreated + totalLiveSupersessions + 1,
      seedSec: seeded.totalSeedSec,
      soakDurationSec: totalSoakSec,
      totalCycles: cycles,
      totalCypherQueriesExecuted: totalQueries,
      queriesPerSec: Number((totalQueries / Math.max(0.01, totalSoakSec)).toFixed(1)),
      totalLiveSupersessions,
      witnessChecks,
      correctness: {
        staleLeaksTotal,
        trapFailures,
        witnessFailures,
        mutationVerificationFailures,
        wasmTraps,
      },
      latenciesMs: {
        egoP50: percentile(allEgo, 50),
        egoP95: percentile(allEgo, 95),
        egoP99: percentile(allEgo, 99),
        shortestP50: percentile(allShortest, 50),
        shortestP95: percentile(allShortest, 95),
        shortestP99: percentile(allShortest, 99),
        diffP50: percentile(allDiff, 50),
        diffP95: percentile(allDiff, 95),
        mutateSupersessionP50: percentile(allMutate, 50),
        mutateSupersessionP95: percentile(allMutate, 95),
        random2HopP50: percentile(allRandHop, 50),
        random2HopP95: percentile(allRandHop, 95),
      },
      stability: {
        startRssMb: startMem.rssMb,
        endRssMb: endMem.rssMb,
        rssDeltaMb,
        rssSlopeMbPerMin: Number((rssDeltaMb / Math.max(0.01, totalSoakSec / 60)).toFixed(2)),
        firstWindowShortestP95Ms: firstWin?.shortestP95Ms ?? 0,
        lastWindowShortestP95Ms: lastWin?.shortestP95Ms ?? 0,
        firstWindowEgoP95Ms: firstWin?.egoP95Ms ?? 0,
        lastWindowEgoP95Ms: lastWin?.egoP95Ms ?? 0,
      },
      windows,
    };

    console.log('\n[SOAK SUMMARY]');
    console.log(JSON.stringify(summary, null, 2));
    return summary;
  } finally {
    db.free();
  }
}

async function runChaosMode(flags: Record<string, string>) {
  const seedCount = Number(flags.seeds ?? 25);
  const scenariosPerSeed = Number(flags['scenarios-per-seed'] ?? 40);
  const mcpCalls = Number(flags['mcp-calls'] ?? 1000);

  const seeds = Array.from({ length: seedCount }, (_, i) => 101 + i * 37);
  console.log(
    `\n=== PHASE 3: 1,000-SCENARIO ADVERSARIAL ACCURACY + ${mcpCalls}-CALL LIVE MCP CHAOS SOAK ===`,
  );

  // 1. 1,000-scenario live @relate/relate-wasm seeded stress suite
  const tAcc = performance.now();
  const report = await runSeededStressBenchmarkWithRelate(
    async (nodes, edges, validAsOf, knownAsOf) => {
      const synced = await syncGraphToRelate(nodes, edges);
      if (!synced.ok) throw new Error(`Relate WASM sync failed: ${synced.error}`);
      const active = await queryActiveEdgeIdsFromRelate(validAsOf, knownAsOf);
      if (!active) throw new Error('Relate WASM active edge query returned null.');
      return active.edges;
    },
    seeds,
    scenariosPerSeed,
  );
  const accSec = Number(((performance.now() - tAcc) / 1000).toFixed(2));
  console.log(
    `[ACCURACY] ${report.totalScenarios} live Relate WASM scenarios in ${accSec}s | fkskyo clean=${report.fkskyoCleanRatePct}% stale=${report.fkskyoStaleRatePct}% bridge=${report.fkskyoBridgeRatePct}% | BM25 clean=${report.bm25CleanRatePct}% stale=${report.bm25StaleRatePct}% bridge=${report.bm25BridgeRatePct}% | TOON savings=-${report.avgToonSavingsPct}%`,
  );

  // 2. 1,000 sequential MCP JSON-RPC 2.0 tool calls (mixed valid + hostile)
  const state = createMcpRuntime('enterprise-mesh');
  const mcpLats: number[] = [];
  let validCalls = 0;
  let hostileRejected = 0;
  let unexpectedErrors = 0;
  const startMem = getMemMb();
  const tMcp = performance.now();

  for (let i = 1; i <= mcpCalls; i++) {
    const t0 = performance.now();
    const mod = i % 10;
    let resp: Record<string, unknown> | null = null;

    if (mod === 0) {
      // Hostile invalid calendar date or bad budget -> must return JSON-RPC -32602
      resp = await handleMcpJsonRpc(
        {
          jsonrpc: '2.0',
          id: i,
          method: 'tools/call',
          params: {
            name: i % 20 === 0 ? 'compile_bitemporal_context' : 'counterfactual_truth_flip_diff',
            arguments:
              i % 20 === 0
                ? { task_query: 'hostile', token_budget: -5 }
                : { valid_as_of: '2026-02-30', earlier_known: '2026-12-05', later_known: '2026-12-08' },
          },
        },
        state,
      );
      if ((resp?.error as { code?: number })?.code === -32602) {
        hostileRejected += 1;
      } else {
        unexpectedErrors += 1;
      }
    } else if (mod <= 3) {
      resp = await handleMcpJsonRpc(
        {
          jsonrpc: '2.0',
          id: i,
          method: 'tools/call',
          params: {
            name: 'compile_bitemporal_context',
            arguments: {
              task_query: 'Why did RegionFailoverAlert hit PaymentOrchestrator and how to mitigate?',
              valid_as_of: '2026-12-08',
              known_as_of: '2026-12-08',
              token_budget: 160,
            },
          },
        },
        state,
      );
      if (resp?.result) validCalls += 1;
      else unexpectedErrors += 1;
    } else if (mod <= 5) {
      resp = await handleMcpJsonRpc(
        {
          jsonrpc: '2.0',
          id: i,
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
      if (resp?.result) validCalls += 1;
      else unexpectedErrors += 1;
    } else if (mod <= 7) {
      resp = await handleMcpJsonRpc(
        {
          jsonrpc: '2.0',
          id: i,
          method: 'tools/call',
          params: {
            name: 'counterfactual_truth_flip_diff',
            arguments: {
              valid_as_of: '2026-12-05',
              earlier_known: '2026-12-05',
              later_known: '2026-12-08',
            },
          },
        },
        state,
      );
      if (resp?.result) validCalls += 1;
      else unexpectedErrors += 1;
    } else {
      resp = await handleMcpJsonRpc(
        {
          jsonrpc: '2.0',
          id: i,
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
      if (resp?.result) validCalls += 1;
      else unexpectedErrors += 1;
    }
    mcpLats.push(Number((performance.now() - t0).toFixed(2)));
  }

  const mcpSec = Number(((performance.now() - tMcp) / 1000).toFixed(2));
  const endMem = getMemMb();
  const summary = {
    phase: 'chaos',
    timestamp: new Date().toISOString(),
    adversarialAccuracy: {
      engineSource: report.engineSource,
      seeds: seedCount,
      scenariosPerSeed,
      totalScenarios: report.totalScenarios,
      elapsedSec: accSec,
      fkskyoCleanRatePct: report.fkskyoCleanRatePct,
      fkskyoStaleRatePct: report.fkskyoStaleRatePct,
      fkskyoBridgeRatePct: report.fkskyoBridgeRatePct,
      bm25CleanRatePct: report.bm25CleanRatePct,
      bm25StaleRatePct: report.bm25StaleRatePct,
      bm25BridgeRatePct: report.bm25BridgeRatePct,
      avgToonSavingsPct: report.avgToonSavingsPct,
    },
    mcpThroughputSoak: {
      totalCalls: mcpCalls,
      elapsedSec: mcpSec,
      callsPerSec: Number((mcpCalls / Math.max(0.01, mcpSec)).toFixed(1)),
      validCalls,
      hostileRejected,
      unexpectedErrors,
      p50Ms: percentile(mcpLats, 50),
      p95Ms: percentile(mcpLats, 95),
      p99Ms: percentile(mcpLats, 99),
      startRssMb: startMem.rssMb,
      endRssMb: endMem.rssMb,
    },
  };

  console.log('\n[CHAOS SUMMARY]');
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

async function main() {
  initRelateWasmSync(fs.readFileSync(wasmPath));
  const flags = parseFlags(process.argv.slice(2));
  const mode = flags.mode ?? 'hyperscale';

  let out: unknown;
  if (mode === 'hyperscale') {
    out = await runHyperscaleMode(flags);
  } else if (mode === 'soak') {
    out = await runSoakMode(flags);
  } else if (mode === 'chaos') {
    out = await runChaosMode(flags);
  } else {
    throw new Error(`Unknown --mode "${mode}". Expected hyperscale|soak|chaos.`);
  }

  if (flags.out) {
    const outPath = path.resolve(flags.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(out, null, 2), 'utf8');
    console.log(`[SAVED] ${outPath}`);
  }
}

main().catch((err) => {
  console.error('[ENDURANCE FAILED]', err);
  process.exit(1);
});
