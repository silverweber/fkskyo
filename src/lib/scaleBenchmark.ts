import { RelateDb } from '@relate/relate-wasm';
import type { EntityKind, TemporalEdge, TemporalNode } from '../data/fkskyoScenarios';
import { compileAgentContext } from './fkskyoEngine';

export interface MinimalWitnessVerification {
  sourceId: string;
  targetId: string;
  candidateDagEdges: number;
  redundantEdgesPruned: number;
  staleShortcutsBlocked: number;
  crossClusterEdgesConnected: number;
  witnessEdgeIds: string[];
  witnessNodeNames: string[];
  witnessPredicates: string[];
  totalGraphEdges: number;
  reductionRatioPct: number;
  isDeletionMinimal: boolean;
  edgeNecessityChecks: {
    removedEdgeId: string;
    pathStillExists: boolean;
    elapsedMs: number;
  }[];
  totalProofMs: number;
}

export interface ScaleTierBenchmarkResult {
  tierName: string;
  nodeCount: number;
  edgeCount: number;
  staleEdgeCount: number;
  seedNodeMs: number;
  seedEdgeMs: number;
  totalSeedMs: number;
  egoExtractP50Ms: number;
  egoExtractP95Ms: number;
  egoSubgraphEdges: number;
  shortestP50Ms: number;
  shortestP95Ms: number;
  counterfactualDiffP50Ms: number;
  counterfactualDiffP95Ms: number;
  retractedCount: number;
  discoveredCount: number;
  compiledToonTokens: number;
  compiledPackedFacts: number;
  compiledStaleLeaks: number;
  compiledBridgeRecovered: boolean;
  compiledSavingsPct: number;
  minimalWitness: MinimalWitnessVerification;
}

interface WireEnvelope {
  rows?: Record<string, unknown>[];
  stats?: {
    nodes_created?: number;
    relationships_created?: number;
  };
  elapsed_ms?: number;
  error?: string | null;
}

function execChecked(db: RelateDb, cypher: string, params: Record<string, unknown> | null): WireEnvelope {
  const raw = db.execute(cypher, params ? JSON.stringify(params) : null);
  const parsed = JSON.parse(raw) as WireEnvelope;
  if (parsed.error) {
    throw new Error(`Relate WASM Cypher error: ${parsed.error}`);
  }
  return parsed;
}

function percentile(vals: number[], p: number): number {
  if (vals.length === 0) return 0;
  const sorted = [...vals].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)));
  return Number((sorted[idx] ?? 0).toFixed(2));
}

const PLANTED_NODES: {
  id: string;
  kind: EntityKind;
  name: string;
  summary: string;
}[] = [
  {
    id: 'scale_inc',
    kind: 'Incident',
    name: 'GlobalCheckoutStorm',
    summary: 'Cross-region checkout p99 spike above 2.1s.',
  },
  {
    id: 'scale_svc',
    kind: 'Service',
    name: 'PaymentOrchestrator',
    summary: 'Primary settlement orchestrator experiencing saturation.',
  },
  {
    id: 'scale_old_pol',
    kind: 'Policy',
    name: 'LegacySyncSignerV1',
    summary: 'Retired synchronous signing policy replaced on Dec 3.',
  },
  {
    id: 'scale_new_pol',
    kind: 'Policy',
    name: 'BurstKMSBatcherV3',
    summary: 'Active Dec 3 signing policy driving burst retries.',
  },
  {
    id: 'scale_dec',
    kind: 'Decision',
    name: 'EnforceHSMQuorumCap',
    summary: 'ADR-42 capping concurrent HSM quorum retries.',
  },
  {
    id: 'scale_db',
    kind: 'Service',
    name: 'HardwareHSMCluster',
    summary: 'Dedicated signing HSM cluster behind PaymentOrchestrator.',
  },
  {
    id: 'scale_rb',
    kind: 'Artifact',
    name: 'ZeroDowntimeFailoverRunbook',
    summary: 'Verified SRE playbook for draining HSM retry queues safely.',
  },
];

/**
 * Adversarial Multi-Path Bi-Temporal Operational Cluster:
 * - Path A (3-hop active primary):   scale_inc -> scale_svc -> scale_dec -> scale_rb
 * - Path B (4-hop active redundant): scale_inc -> scale_svc -> scale_new_pol -> scale_db -> scale_rb
 * - Stale Trap (2-hop SUPERSEDED!):  scale_inc -> scale_svc -[FAST_FALLBACK, valid_until=Dec 3]-> scale_rb
 *   (A non-temporal shortest-path engine picks the retired 2-hop shortcut; bi-temporal Cypher 25 blocks it!)
 * - Retroactive Dec 5 -> Dec 8 flip: se_old_shield (invalidated Dec 8) vs se_sat (discovered Dec 8)
 */
const PLANTED_EDGES = [
  {
    id: 'se_imp',
    src: 'scale_inc',
    dst: 'scale_svc',
    pred: 'IMPACTS',
    vf: '2026-12-07',
    vu: null,
    ing: '2026-12-07',
    inv: null,
    sup: null,
    author: 'AlertWatcher',
    ev: 'GlobalCheckoutStorm triggered 12x p99 regression on PaymentOrchestrator.',
  },
  {
    id: 'se_stale_shortcut',
    src: 'scale_svc',
    dst: 'scale_rb',
    pred: 'FAST_FALLBACK',
    vf: '2026-11-10',
    vu: '2026-12-03',
    ing: '2026-11-10',
    inv: '2026-12-03',
    sup: 'se_gov',
    author: 'LegacyOps',
    ev: 'RETIRED direct bypass to ZeroDowntimeFailoverRunbook superseded by EnforceHSMQuorumCap on Dec 3.',
  },
  {
    id: 'se_old_pol',
    src: 'scale_svc',
    dst: 'scale_old_pol',
    pred: 'USES_POLICY',
    vf: '2026-11-10',
    vu: '2026-12-03',
    ing: '2026-11-10',
    inv: '2026-12-08',
    sup: 'se_new_pol',
    author: 'PlatformSeed',
    ev: 'PaymentOrchestrator was believed to still run LegacySyncSignerV1 until Dec 8 retroactive audit.',
  },
  {
    id: 'se_new_pol',
    src: 'scale_svc',
    dst: 'scale_new_pol',
    pred: 'USES_POLICY',
    vf: '2026-12-03',
    vu: null,
    ing: '2026-12-03',
    inv: null,
    sup: null,
    author: 'ReleaseBot',
    ev: 'Dec 3 rollout switched PaymentOrchestrator to BurstKMSBatcherV3.',
  },
  {
    id: 'se_old_shield',
    src: 'scale_old_pol',
    dst: 'scale_db',
    pred: 'SHIELDS',
    vf: '2026-11-10',
    vu: '2026-12-03',
    ing: '2026-11-10',
    inv: '2026-12-08',
    sup: 'se_sat',
    author: 'PlatformSeed',
    ev: 'LegacySyncSignerV1 was believed to shield HardwareHSMCluster until Dec 8 audit.',
  },
  {
    id: 'se_sat',
    src: 'scale_new_pol',
    dst: 'scale_db',
    pred: 'SATURATES',
    vf: '2026-12-03',
    vu: null,
    ing: '2026-12-08',
    inv: null,
    sup: null,
    author: 'PostmortemBot',
    ev: 'Retroactive Dec 8 audit proved BurstKMSBatcherV3 saturated HardwareHSMCluster since Dec 3.',
  },
  {
    id: 'se_mit',
    src: 'scale_db',
    dst: 'scale_rb',
    pred: 'MITIGATED_BY',
    vf: '2026-12-04',
    vu: null,
    ing: '2026-12-04',
    inv: null,
    sup: null,
    author: 'SREBot',
    ev: 'HardwareHSMCluster saturation is mitigated by ZeroDowntimeFailoverRunbook.',
  },
  {
    id: 'se_gov',
    src: 'scale_svc',
    dst: 'scale_dec',
    pred: 'GOVERNED_BY',
    vf: '2026-12-04',
    vu: null,
    ing: '2026-12-04',
    inv: null,
    sup: null,
    author: 'ArchBot',
    ev: 'ADR-42 enforces EnforceHSMQuorumCap on PaymentOrchestrator.',
  },
  {
    id: 'se_act',
    src: 'scale_dec',
    dst: 'scale_rb',
    pred: 'ACTIVATES',
    vf: '2026-12-04',
    vu: null,
    ing: '2026-12-04',
    inv: null,
    sup: null,
    author: 'SREBot',
    ev: 'EnforceHSMQuorumCap automatically triggers ZeroDowntimeFailoverRunbook.',
  },
];

/**
 * Benchmarks live `@relate/relate-wasm` up to 100,000+ nodes / 600,000+ bi-temporal edges:
 *   1. Creates native Relate property index on `:Entity(id)`
 *   2. Seeds a CONNECTED multi-path operational cluster wired directly into the scaled background mesh
 *      (including cross-cluster decoy fan-out links, parallel redundant causal paths, and a superseded 2-hop shortcut trap)
 *   3. Extracts a seeded 3-hop active bi-temporal ego-subgraph (O(local neighborhood), NO full-graph scan)
 *   4. Compiles exact-ceiling TOON via Directed PPR directly from Cypher-materialized rows
 *   5. Runs directed Cypher 25 `SHORTEST 1` (proving the 2-hop stale trap is rejected!)
 *   6. Runs REAL **Iterative Deletion-Minimization** live inside Relate WASM on the multi-path active causal DAG
 *      (pruning redundant active edges from Path B, then verifying every remaining edge is strictly necessary!)
 *   7. Runs scoped Counterfactual Truth-Flip Diff (Dec 5 valid: Dec 5 known vs. Dec 8 known)
 */
export function runRelateScaleTierBenchmark(params: {
  tierName: string;
  targetNodes: number;
  edgesPerBgNode: number;
  queryIterations?: number;
}): ScaleTierBenchmarkResult {
  const { tierName, targetNodes, edgesPerBgNode, queryIterations = 10 } = params;
  const db = new RelateDb();
  try {
    execChecked(db, 'CREATE INDEX entity_id_idx FOR (n:Entity) ON (n.id)', null);

    const bgNodeCount = Math.max(0, targetNodes - PLANTED_NODES.length);
    const tNodeStart = performance.now();

    // 1. Seed planted operational cluster + background multi-cluster mesh
    const NODE_BATCH = 10000;
    let nodesCreated = 0;

    // Seed planted nodes first
    {
      const res = execChecked(
        db,
        'UNWIND $rows AS row CREATE (n:Entity {id: row.id, kind: row.kind, name: row.name, summary: row.summary})',
        { rows: PLANTED_NODES },
      );
      nodesCreated += res.stats?.nodes_created ?? 0;
    }

    const kinds: EntityKind[] = ['Service', 'Policy', 'Decision', 'Artifact', 'Incident'];
    for (let start = 0; start < bgNodeCount; start += NODE_BATCH) {
      const end = Math.min(bgNodeCount, start + NODE_BATCH);
      const slice: Record<string, unknown>[] = [];
      for (let i = start; i < end; i++) {
        slice.push({
          id: `bg_${i}`,
          kind: kinds[i % 5],
          name: `MeshEntity_${i}`,
          summary: `Distributed cluster node ${i} in telemetry mesh.`,
        });
      }
      const res = execChecked(
        db,
        'UNWIND $rows AS row CREATE (n:Entity {id: row.id, kind: row.kind, name: row.name, summary: row.summary})',
        { rows: slice },
      );
      nodesCreated += res.stats?.nodes_created ?? 0;
    }
    const seedNodeMs = Number((performance.now() - tNodeStart).toFixed(2));

    // 2. Seed planted multi-path cluster + cross-cluster bridges + scaled background mesh (25% superseded)
    const tEdgeStart = performance.now();
    let edgesCreated = 0;
    let staleEdgeCount = 0;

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

    const plantedRes = execChecked(db, EDGE_INSERT_CYPHER, { rows: PLANTED_EDGES });
    edgesCreated += plantedRes.stats?.relationships_created ?? 0;
    staleEdgeCount += PLANTED_EDGES.filter((e) => e.vu !== null).length;

    // Wire genuine cross-cluster bridges connecting the operational cluster INTO the giant background mesh
    // so ego-subgraph extraction & SHORTEST 1 traverse a connected graph (never an isolated island!)
    const crossClusterCount = Math.min(16, bgNodeCount);
    const crossEdges: Record<string, unknown>[] = [];
    for (let i = 0; i < crossClusterCount; i++) {
      const isStaleOut = i % 3 === 0;
      if (isStaleOut) staleEdgeCount += 1;
      // Outgoing fan-out from operational cluster into background mesh (capped to avoid infinite cycles back into scale_rb)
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
        ev: `Cross-cluster telemetry feed to MeshEntity_${i}.`,
      });

      // Incoming dependency from background mesh into operational cluster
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
        ev: `Background cluster node MeshEntity_${bgSrc} signals operational cluster.`,
      });
    }
    if (crossEdges.length > 0) {
      const xcRes = execChecked(db, EDGE_INSERT_CYPHER, { rows: crossEdges });
      edgesCreated += xcRes.stats?.relationships_created ?? 0;
    }

    // Target ~15,000 edges per UNWIND batch for steady memory & high throughput even at 600,000+ edges
    const EDGE_NODE_BATCH = Math.max(500, Math.floor(15000 / Math.max(1, edgesPerBgNode)));
    for (let start = 0; start < bgNodeCount; start += EDGE_NODE_BATCH) {
      const end = Math.min(bgNodeCount, start + EDGE_NODE_BATCH);
      const batch: Record<string, unknown>[] = [];
      for (let i = start; i < end; i++) {
        for (let k = 1; k <= edgesPerBgNode; k++) {
          const dst = (i + k * 7919 + (i % 13)) % bgNodeCount;
          if (dst === i) continue;
          const isStale = (i + k) % 4 === 0;
          if (isStale) staleEdgeCount += 1;
          batch.push({
            id: `be_${i}_${k}`,
            src: `bg_${i}`,
            dst: `bg_${dst}`,
            pred: k % 3 === 1 ? 'DEPENDS_ON' : k % 3 === 2 ? 'USES_POLICY' : 'ROUTES_TO',
            vf: '2026-11-15',
            vu: isStale ? '2026-12-03' : null,
            ing: '2026-11-15',
            inv: isStale ? '2026-12-03' : null,
            author: 'MeshSync',
            ev: `Mesh link ${i}->${dst} (${isStale ? 'superseded' : 'active'}).`,
          });
        }
      }
      if (batch.length > 0) {
        const res = execChecked(db, EDGE_INSERT_CYPHER, { rows: batch });
        edgesCreated += res.stats?.relationships_created ?? 0;
      }
    }
    const seedEdgeMs = Number((performance.now() - tEdgeStart).toFixed(2));
    const totalSeedMs = Number((seedNodeMs + seedEdgeMs).toFixed(2));

    // 3. Seeded 3-hop active bi-temporal ego-subgraph query (bounded fan-out per hop -> O(local neighborhood))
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

    const egoTimes: number[] = [];
    let lastEgoRows: Record<string, unknown>[] = [];
    for (let i = 0; i < queryIterations; i++) {
      const t0 = performance.now();
      const res = execChecked(db, EGO_SUBGRAPH_CYPHER, {
        seed: 'scale_inc',
        valid: '2026-12-08',
        known: '2026-12-08',
      });
      egoTimes.push(performance.now() - t0);
      lastEgoRows = res.rows ?? [];
    }

    const egoNodeMap = new Map<string, TemporalNode>();
    const egoEdgeMap = new Map<string, TemporalEdge>();
    const registerNode = (id: unknown, kind: unknown, name: unknown, summary: unknown) => {
      if (!id) return;
      const sid = String(id);
      if (egoNodeMap.has(sid)) return;
      const nName = String(name ?? sid);
      const nSum = String(summary ?? '');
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
    const registerEdge = (
      id: unknown,
      src: unknown,
      dst: unknown,
      pred: unknown,
      vf: unknown,
      ing: unknown,
      auth: unknown,
      ev: unknown,
    ) => {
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

    for (const row of lastEgoRows) {
      registerNode(row.n0_id, row.n0_kind, row.n0_name, row.n0_sum);
      registerNode(row.n1_id, row.n1_kind, row.n1_name, row.n1_sum);
      registerNode(row.n2_id, row.n2_kind, row.n2_name, row.n2_sum);
      registerNode(row.n3_id, row.n3_kind, row.n3_name, row.n3_sum);
      registerEdge(row.e1_id, row.n0_id, row.n1_id, row.e1_pred, row.e1_vf, row.e1_ing, row.e1_auth, row.e1_ev);
      registerEdge(row.e2_id, row.n1_id, row.n2_id, row.e2_pred, row.e2_vf, row.e2_ing, row.e2_auth, row.e2_ev);
      registerEdge(row.e3_id, row.n2_id, row.n3_id, row.e3_pred, row.e3_vf, row.e3_ing, row.e3_auth, row.e3_ev);
    }

    const egoNodes = Array.from(egoNodeMap.values());
    const egoEdges = Array.from(egoEdgeMap.values());

    const compiled = compileAgentContext({
      nodes: egoNodes,
      edges: egoEdges,
      taskQuery: 'Why did GlobalCheckoutStorm degrade PaymentOrchestrator and how should SRE mitigate it?',
      fallbackSeedIds: ['scale_inc', 'scale_svc'],
      validAsOf: '2026-12-08',
      knownAsOf: '2026-12-08',
      tokenBudget: 240,
      wasmActiveEdges: egoEdges,
    });

    const packedEdgeIds = new Set(compiled.packedFacts.map((f) => f.edge.id));
    const compiledStaleLeaks = ['se_old_pol', 'se_old_shield', 'se_stale_shortcut'].filter((id) =>
      packedEdgeIds.has(id),
    ).length;
    const compiledBridgeRecovered = packedEdgeIds.has('se_act') || packedEdgeIds.has('se_sat');

    // 4. Directed Cypher 25 SHORTEST 1 across the FULL connected graph (must skip superseded 2-hop shortcut!)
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

    const shortestTimes: number[] = [];
    let shortestEdgeIds: string[] = [];
    let shortestNodeNames: string[] = [];
    let shortestPredicates: string[] = [];

    for (let i = 0; i < queryIterations; i++) {
      const t0 = performance.now();
      const res = execChecked(db, SHORTEST_CYPHER, {
        src: 'scale_inc',
        dst: 'scale_rb',
        valid: '2026-12-08',
        known: '2026-12-08',
      });
      shortestTimes.push(performance.now() - t0);
      if (i === 0 && res.rows && res.rows.length > 0) {
        const row = res.rows[0];
        shortestEdgeIds = Array.isArray(row.edgeIds) ? row.edgeIds.map(String) : [];
        shortestNodeNames = Array.isArray(row.nodeNames) ? row.nodeNames.map(String) : [];
        shortestPredicates = Array.isArray(row.predicates) ? row.predicates.map(String) : [];
      }
    }

    // Verify the superseded 2-hop shortcut trap was NOT used
    const staleShortcutsBlocked = shortestEdgeIds.includes('se_stale_shortcut') ? 0 : 1;

    // 5. REAL Iterative Deletion-Minimal Causal Witness Contraction live inside Relate WASM:
    //    Step A: Extract ALL active causal paths (length 1..4) between scale_inc -> scale_rb
    //            forming the multi-path Candidate Causal DAG (contains BOTH 3-hop Path A & 4-hop Path B!)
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

    const tProofStart = performance.now();
    const dagRes = execChecked(db, CANDIDATE_DAG_CYPHER, {
      src: 'scale_inc',
      dst: 'scale_rb',
      valid: '2026-12-08',
      known: '2026-12-08',
    });

    // Collect distinct candidate DAG edges, ordering non-shortest-path edges first so greedy deletion
    // cleanly contracts the redundant longer branch while preserving the shortest causal witness!
    const shortestSet = new Set(shortestEdgeIds);
    const candidateEdgeSet = new Set<string>();
    for (const row of dagRes.rows ?? []) {
      const ids = Array.isArray(row.edgeIds) ? row.edgeIds.map(String) : [];
      for (const id of ids) candidateEdgeSet.add(id);
    }
    const candidateEdges = Array.from(candidateEdgeSet);
    const deletionOrder = [
      ...candidateEdges.filter((id) => !shortestSet.has(id)),
      ...candidateEdges.filter((id) => shortestSet.has(id)),
    ];

    // Step B: Greedy Iterative Deletion-Minimization — delete each edge e if reachability survives without e
    const keptSet = new Set(candidateEdges);
    let redundantEdgesPruned = 0;
    for (const candidateId of deletionOrder) {
      if (!keptSet.has(candidateId)) continue;
      const trialKept = Array.from(keptSet).filter((id) => id !== candidateId);
      if (trialKept.length === 0) continue;
      const checkRes = execChecked(db, REACHABLE_IN_SUBSET_CYPHER, {
        src: 'scale_inc',
        dst: 'scale_rb',
        keptIds: trialKept,
      });
      if ((checkRes.rows?.length ?? 0) > 0) {
        // Still reachable without candidateId -> strictly redundant! Prune it.
        keptSet.delete(candidateId);
        redundantEdgesPruned += 1;
      }
    }

    // Step C: Extract final witness chain metadata & run exhaustive necessity proof on every remaining edge
    const finalWitnessEdgeIds = Array.from(keptSet);
    const finalMetaRes = execChecked(db, REACHABLE_IN_SUBSET_CYPHER, {
      src: 'scale_inc',
      dst: 'scale_rb',
      keptIds: finalWitnessEdgeIds,
    });
    const witnessRow = finalMetaRes.rows?.[0];
    const witnessEdgeIds = Array.isArray(witnessRow?.edgeIds)
      ? witnessRow.edgeIds.map(String)
      : shortestEdgeIds;
    const witnessNodeNames = Array.isArray(witnessRow?.nodeNames)
      ? witnessRow.nodeNames.map(String)
      : shortestNodeNames;
    const witnessPredicates = Array.isArray(witnessRow?.predicates)
      ? witnessRow.predicates.map(String)
      : shortestPredicates;

    const edgeNecessityChecks: MinimalWitnessVerification['edgeNecessityChecks'] = [];
    for (const removedEdgeId of witnessEdgeIds) {
      const t0 = performance.now();
      const withoutOne = witnessEdgeIds.filter((id) => id !== removedEdgeId);
      const checkRes =
        withoutOne.length === 0
          ? { rows: [] }
          : execChecked(db, REACHABLE_IN_SUBSET_CYPHER, {
              src: 'scale_inc',
              dst: 'scale_rb',
              keptIds: withoutOne,
            });
      const elapsedMs = Number((performance.now() - t0).toFixed(2));
      edgeNecessityChecks.push({
        removedEdgeId,
        pathStillExists: (checkRes.rows?.length ?? 0) > 0,
        elapsedMs,
      });
    }
    const totalProofMs = Number((performance.now() - tProofStart).toFixed(2));
    const isDeletionMinimal =
      witnessEdgeIds.length > 0 && edgeNecessityChecks.every((c) => !c.pathStillExists);
    const reductionRatioPct =
      edgesCreated > 0
        ? Number((((edgesCreated - witnessEdgeIds.length) / edgesCreated) * 100).toFixed(5))
        : 0;

    // 6. Scoped Indexed Counterfactual Truth-Flip Diff (Dec 5 valid: Dec 5 known vs. Dec 8 known)
    //    Enforces full bi-temporal bounds on BOTH hop 1 (r1) and hop 2 (r)
    const SCOPED_BITEMP_CYPHER = `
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

    const diffTimes: number[] = [];
    let retractedCount = 0;
    let discoveredCount = 0;
    for (let i = 0; i < queryIterations; i++) {
      const t0 = performance.now();
      const before = execChecked(db, SCOPED_BITEMP_CYPHER, {
        seed: 'scale_svc',
        valid: '2026-12-05',
        known: '2026-12-05',
      });
      const after = execChecked(db, SCOPED_BITEMP_CYPHER, {
        seed: 'scale_svc',
        valid: '2026-12-05',
        known: '2026-12-08',
      });
      diffTimes.push(performance.now() - t0);
      if (i === 0) {
        const beforeIds = new Set((before.rows ?? []).map((r) => String(r.id)));
        const afterIds = new Set((after.rows ?? []).map((r) => String(r.id)));
        retractedCount = Array.from(beforeIds).filter((id) => !afterIds.has(id)).length;
        discoveredCount = Array.from(afterIds).filter((id) => !beforeIds.has(id)).length;
      }
    }

    return {
      tierName,
      nodeCount: nodesCreated,
      edgeCount: edgesCreated,
      staleEdgeCount,
      seedNodeMs,
      seedEdgeMs,
      totalSeedMs,
      egoExtractP50Ms: percentile(egoTimes, 50),
      egoExtractP95Ms: percentile(egoTimes, 95),
      egoSubgraphEdges: egoEdges.length,
      shortestP50Ms: percentile(shortestTimes, 50),
      shortestP95Ms: percentile(shortestTimes, 95),
      counterfactualDiffP50Ms: percentile(diffTimes, 50),
      counterfactualDiffP95Ms: percentile(diffTimes, 95),
      retractedCount,
      discoveredCount,
      compiledToonTokens: compiled.toonTokens,
      compiledPackedFacts: compiled.packedFacts.length,
      compiledStaleLeaks,
      compiledBridgeRecovered,
      compiledSavingsPct: compiled.formatSavingsPercent,
      minimalWitness: {
        sourceId: 'scale_inc',
        targetId: 'scale_rb',
        candidateDagEdges: candidateEdges.length,
        redundantEdgesPruned,
        staleShortcutsBlocked,
        crossClusterEdgesConnected: crossEdges.length,
        witnessEdgeIds,
        witnessNodeNames,
        witnessPredicates,
        totalGraphEdges: edgesCreated,
        reductionRatioPct,
        isDeletionMinimal,
        edgeNecessityChecks,
        totalProofMs,
      },
    };
  } finally {
    db.free();
  }
}
