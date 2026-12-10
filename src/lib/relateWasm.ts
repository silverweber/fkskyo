import initWasm, { initSync, RelateDb } from '@relate/relate-wasm';
import { isWasmTrap } from '@relate/relate-wasm/trap.js';
import type { TemporalEdge, TemporalNode } from '../data/fkskyoScenarios';

export interface RelateStats {
  nodes_created?: number;
  nodes_deleted?: number;
  relationships_created?: number;
  relationships_deleted?: number;
  properties_set?: number;
  labels_added?: number;
}

interface RelateWireEnvelope {
  columns?: string[];
  columnTypes?: string[];
  rows?: Record<string, unknown>[];
  stats?: RelateStats;
  elapsed_ms?: number;
  parse_ms?: number;
  plan_ms?: number;
  execute_ms?: number;
  plan_cache?: string;
  error?: string | null;
}

export interface RelateQueryResult {
  ok: boolean;
  columns: string[];
  rows: Record<string, unknown>[];
  stats: RelateStats;
  elapsedMs: number;
  parseMs: number;
  executeMs: number;
  planCache: string;
  error: string | null;
}

export interface RelateSyncSummary {
  ok: boolean;
  nodesCreated: number;
  relationshipsCreated: number;
  propertiesSet: number;
  elapsedMs: number;
  error: string | null;
}

export interface CausalProofPath {
  nodeIds: string[];
  nodeNames: string[];
  edgeIds: string[];
  predicates: string[];
  elapsedMs: number;
  cypher: string;
}

export interface CounterfactualEdgeSummary {
  id: string;
  srcId: string;
  src: string;
  rel: string;
  dstId: string;
  dst: string;
  validFrom: string;
  ingestedAt: string;
  evidence: string;
}

export interface DownstreamRippleItem {
  nodeId: string;
  nodeName: string;
  nodeLabel: string;
  hops: number;
  causeType: 'retracted' | 'discovered';
  viaPath: string[];
  viaPredicates: string[];
  recommendedAction: string;
}

export interface CounterfactualDiffResult {
  validAsOf: string;
  earlierKnown: string;
  laterKnown: string;
  retracted: CounterfactualEdgeSummary[];
  discovered: CounterfactualEdgeSummary[];
  downstreamRipple: DownstreamRippleItem[];
  unchangedCount: number;
  elapsedMs: number;
}

let initialized = false;
let initPromise: Promise<void> | null = null;
let dbInstance: RelateDb | null = null;

/**
 * Allows Node.js tests to initialize `@relate/relate-wasm` synchronously from disk bytes.
 */
export function initRelateWasmSync(wasmBytes: BufferSource): void {
  if (!initialized) {
    initSync({ module: wasmBytes });
    initialized = true;
  }
  if (!dbInstance) {
    dbInstance = new RelateDb();
  }
}

async function ensureRelateDb(): Promise<RelateDb> {
  if (!initialized) {
    if (!initPromise) {
      initPromise = (async () => {
        const wasmMod = await import('@relate/relate-wasm/relate_bg.wasm?url');
        await initWasm({ module_or_path: wasmMod.default });
        initialized = true;
      })();
    }
    await initPromise;
  }
  if (!dbInstance) {
    dbInstance = new RelateDb();
  }
  return dbInstance;
}

function resetInstanceOnTrap(): void {
  try {
    dbInstance?.free();
  } catch {
    // Ignore cleanup errors on trapped instance
  }
  dbInstance = null;
}

function parseEnvelope(wireJson: string): RelateQueryResult {
  const parsed = JSON.parse(wireJson) as RelateWireEnvelope;
  const err = parsed.error ?? null;
  return {
    ok: err === null,
    columns: parsed.columns ?? [],
    rows: parsed.rows ?? [],
    stats: parsed.stats ?? {},
    elapsedMs: Number((parsed.elapsed_ms ?? 0).toFixed(2)),
    parseMs: Number((parsed.parse_ms ?? 0).toFixed(2)),
    executeMs: Number((parsed.execute_ms ?? 0).toFixed(2)),
    planCache: parsed.plan_cache ?? 'miss',
    error: err,
  };
}

function escapeCypherString(s: string): string {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
}

const SAFE_CYPHER_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function assertSafeCypherIdent(value: string, kind: string): string {
  if (!SAFE_CYPHER_IDENT_RE.test(value)) {
    throw new Error(`Invalid Cypher ${kind}: "${value}". Must match /^[A-Za-z_][A-Za-z0-9_]*$/.`);
  }
  return value;
}

export function buildSeedCypherForWasm(nodes: TemporalNode[], edges: TemporalEdge[]): string {
  const edgeById = new Map(edges.map((e) => [e.id, e]));
  const nodeAliasById = new Map<string, string>();

  const nodeClauses = nodes.map((n, idx) => {
    const alias = SAFE_CYPHER_IDENT_RE.test(n.id) ? n.id : `n_${idx}`;
    nodeAliasById.set(n.id, alias);
    const label = assertSafeCypherIdent(n.label, 'node label');
    return `MERGE (${alias}:${label} {id: '${escapeCypherString(n.id)}'})\nSET ${alias}.name = '${escapeCypherString(n.name)}', ${alias}.summary = '${escapeCypherString(n.summary)}'`;
  });

  const edgeClauses = edges.map((e, idx) => {
    const srcAlias = nodeAliasById.get(e.source);
    const dstAlias = nodeAliasById.get(e.target);
    if (!srcAlias || !dstAlias) {
      throw new Error(`Edge "${e.id}" references unknown node (${e.source} -> ${e.target}).`);
    }
    const relAlias = SAFE_CYPHER_IDENT_RE.test(e.id) ? `r_${e.id}` : `r_e_${idx}`;
    const predicate = assertSafeCypherIdent(e.predicate, 'relationship type');
    const superseding = e.supersededBy ? edgeById.get(e.supersededBy) : undefined;
    const invalidatedAt = e.validUntil ? (superseding?.ingestedAt ?? e.validUntil) : null;
    const untilPart = e.validUntil ? `, ${relAlias}.valid_until = '${escapeCypherString(e.validUntil)}'` : '';
    const invPart = invalidatedAt ? `, ${relAlias}.invalidated_at = '${escapeCypherString(invalidatedAt)}'` : '';
    const supPart = e.supersededBy ? `, ${relAlias}.superseded_by = '${escapeCypherString(e.supersededBy)}'` : '';
    return `MERGE (${srcAlias})-[${relAlias}:${predicate} {id: '${escapeCypherString(e.id)}'}]->(${dstAlias})\nSET ${relAlias}.valid_from = '${escapeCypherString(e.validFrom)}', ${relAlias}.ingested_at = '${escapeCypherString(e.ingestedAt)}', ${relAlias}.author = '${escapeCypherString(e.author)}', ${relAlias}.evidence = '${escapeCypherString(e.evidence)}'${untilPart}${invPart}${supPart}`;
  });

  return [...nodeClauses, ...edgeClauses].join('\n');
}

export async function syncGraphToRelate(
  nodes: TemporalNode[],
  edges: TemporalEdge[],
): Promise<RelateSyncSummary> {
  try {
    const db = await ensureRelateDb();
    db.reset();
    if (nodes.length === 0) {
      return {
        ok: true,
        nodesCreated: 0,
        relationshipsCreated: 0,
        propertiesSet: 0,
        elapsedMs: 0,
        error: null,
      };
    }

    const nodeIds = new Set(nodes.map((n) => n.id));
    const edgeById = new Map(edges.map((e) => [e.id, e]));

    // Group nodes by validated label and execute parameterized UNWIND $rows (zero string interpolation of user data)
    const nodesByLabel = new Map<string, Array<{ id: string; name: string; summary: string }>>();
    for (const n of nodes) {
      const label = assertSafeCypherIdent(n.label, 'node label');
      const bucket = nodesByLabel.get(label) ?? [];
      bucket.push({ id: n.id, name: n.name, summary: n.summary });
      nodesByLabel.set(label, bucket);
    }

    let nodesCreated = 0;
    let relationshipsCreated = 0;
    let propertiesSet = 0;
    let totalElapsedMs = 0;

    for (const [label, rows] of nodesByLabel.entries()) {
      const parsed = parseEnvelope(
        db.execute(
          `UNWIND $rows AS row
           MERGE (n:${label} {id: row.id})
           SET n.name = row.name, n.summary = row.summary`,
          JSON.stringify({ rows }),
        ),
      );
      if (!parsed.ok) {
        return {
          ok: false,
          nodesCreated,
          relationshipsCreated,
          propertiesSet,
          elapsedMs: Number(totalElapsedMs.toFixed(2)),
          error: parsed.error,
        };
      }
      nodesCreated += parsed.stats.nodes_created ?? 0;
      propertiesSet += parsed.stats.properties_set ?? 0;
      totalElapsedMs += parsed.elapsedMs;
    }

    // Group edges by validated predicate and execute parameterized UNWIND $rows
    const edgesByPred = new Map<
      string,
      Array<{
        id: string;
        source: string;
        target: string;
        validFrom: string;
        validUntil: string | null;
        ingestedAt: string;
        invalidatedAt: string | null;
        supersededBy: string | null;
        author: string;
        evidence: string;
      }>
    >();

    for (const e of edges) {
      if (!nodeIds.has(e.source) || !nodeIds.has(e.target)) {
        throw new Error(`Edge "${e.id}" references unknown node (${e.source} -> ${e.target}).`);
      }
      const pred = assertSafeCypherIdent(e.predicate, 'relationship type');
      const superseding = e.supersededBy ? edgeById.get(e.supersededBy) : undefined;
      const invalidatedAt = e.validUntil ? (superseding?.ingestedAt ?? e.validUntil) : null;
      const bucket = edgesByPred.get(pred) ?? [];
      bucket.push({
        id: e.id,
        source: e.source,
        target: e.target,
        validFrom: e.validFrom,
        validUntil: e.validUntil ?? null,
        ingestedAt: e.ingestedAt,
        invalidatedAt,
        supersededBy: e.supersededBy ?? null,
        author: e.author,
        evidence: e.evidence,
      });
      edgesByPred.set(pred, bucket);
    }

    for (const [pred, rows] of edgesByPred.entries()) {
      const parsed = parseEnvelope(
        db.execute(
          `UNWIND $rows AS row
           MATCH (s {id: row.source}), (t {id: row.target})
           MERGE (s)-[r:${pred} {id: row.id}]->(t)
           SET r.valid_from = row.validFrom,
               r.valid_until = row.validUntil,
               r.ingested_at = row.ingestedAt,
               r.invalidated_at = row.invalidatedAt,
               r.superseded_by = row.supersededBy,
               r.author = row.author,
               r.evidence = row.evidence`,
          JSON.stringify({ rows }),
        ),
      );
      if (!parsed.ok) {
        return {
          ok: false,
          nodesCreated,
          relationshipsCreated,
          propertiesSet,
          elapsedMs: Number(totalElapsedMs.toFixed(2)),
          error: parsed.error,
        };
      }
      relationshipsCreated += parsed.stats.relationships_created ?? 0;
      propertiesSet += parsed.stats.properties_set ?? 0;
      totalElapsedMs += parsed.elapsedMs;
    }

    return {
      ok: true,
      nodesCreated,
      relationshipsCreated,
      propertiesSet,
      elapsedMs: Number(totalElapsedMs.toFixed(2)),
      error: null,
    };
  } catch (err) {
    if (isWasmTrap(err)) {
      resetInstanceOnTrap();
    }
    return {
      ok: false,
      nodesCreated: 0,
      relationshipsCreated: 0,
      propertiesSet: 0,
      elapsedMs: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function executeRelateCypher(
  query: string,
  params?: Record<string, unknown> | null,
): Promise<RelateQueryResult> {
  const trimmed = query.trim();
  if (!trimmed) {
    return {
      ok: false,
      columns: [],
      rows: [],
      stats: {},
      elapsedMs: 0,
      parseMs: 0,
      executeMs: 0,
      planCache: 'miss',
      error: 'Enter a Cypher 25 query to execute in Relate WASM.',
    };
  }

  try {
    const db = await ensureRelateDb();
    const paramsJson = params ? JSON.stringify(params) : null;
    const wire = db.execute(trimmed, paramsJson);
    return parseEnvelope(wire);
  } catch (err) {
    if (isWasmTrap(err)) {
      resetInstanceOnTrap();
    }
    return {
      ok: false,
      columns: [],
      rows: [],
      stats: {},
      elapsedMs: 0,
      parseMs: 0,
      executeMs: 0,
      planCache: 'miss',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

const BITEMPORAL_SHORTEST_CYPHER = `MATCH p = SHORTEST 1 (a {id: $src}) (()-[r WHERE r.ingested_at <= $known AND r.valid_from <= $valid AND (r.valid_until IS NULL OR r.valid_until > $valid OR r.invalidated_at > $known)]->()){1,5} (b {id: $dst})
RETURN [n IN nodes(p) | n.id] AS nodeIds,
       [n IN nodes(p) | n.name] AS nodeNames,
       [rel IN relationships(p) | rel.id] AS edgeIds,
       [rel IN relationships(p) | type(rel)] AS predicates`;

/**
 * Runs a real Cypher 25 Quantified Path Pattern + SHORTEST 1 query inside Relate WASM
 * to prove the shortest active bi-temporal causal chain between seed and target bridge.
 */
export async function queryShortestCausalPath(
  srcId: string,
  dstId: string,
  validAsOf: string,
  knownAsOf: string,
): Promise<CausalProofPath | null> {
  if (!srcId || !dstId || srcId === dstId) return null;

  const res = await executeRelateCypher(BITEMPORAL_SHORTEST_CYPHER, {
    src: srcId,
    dst: dstId,
    valid: validAsOf,
    known: knownAsOf,
  });

  if (!res.ok || res.rows.length === 0) return null;
  const row = res.rows[0];
  const nodeIds = Array.isArray(row.nodeIds) ? row.nodeIds.map(String) : [];
  const nodeNames = Array.isArray(row.nodeNames) ? row.nodeNames.map(String) : [];
  const edgeIds = Array.isArray(row.edgeIds) ? row.edgeIds.map(String) : [];
  const predicates = Array.isArray(row.predicates) ? row.predicates.map(String) : [];

  if (nodeIds.length < 2) return null;
  return {
    nodeIds,
    nodeNames,
    edgeIds,
    predicates,
    elapsedMs: res.elapsedMs,
    cypher: BITEMPORAL_SHORTEST_CYPHER,
  };
}

const BITEMPORAL_ACTIVE_CYPHER = `MATCH (s)-[r]->(t)
WHERE r.ingested_at <= $known
  AND r.valid_from <= $valid
  AND (r.valid_until IS NULL OR r.valid_until > $valid OR r.invalidated_at > $known)
RETURN r.id AS id,
       s.id AS srcId,
       s.name AS src,
       type(r) AS rel,
       t.id AS dstId,
       t.name AS dst,
       r.valid_from AS validFrom,
       r.valid_until AS validUntil,
       r.ingested_at AS ingestedAt,
       r.author AS author,
       r.evidence AS evidence,
       r.superseded_by AS supersededBy`;

const DOWNSTREAM_RIPPLE_CYPHER = `MATCH p = (anchor) (()-[r WHERE r.ingested_at <= $known AND r.valid_from <= $valid AND (r.valid_until IS NULL OR r.valid_until > $valid OR r.invalidated_at > $known)]->()){1,3} (downstream)
WHERE anchor.id IN $anchorIds
  AND downstream.id <> anchor.id
RETURN anchor.id AS anchorId,
       downstream.id AS downstreamId,
       downstream.name AS downstreamName,
       labels(downstream) AS downstreamLabels,
       [n IN nodes(p) | n.name] AS pathNodes,
       [rel IN relationships(p) | type(rel)] AS pathRels`;

const ANCHOR_META_CYPHER = `MATCH (n)
WHERE n.id IN $anchorIds
RETURN n.id AS id, n.name AS name, labels(n) AS nodeLabels`;

function recommendRippleAction(label: string, causeType: 'retracted' | 'discovered'): string {
  switch (label) {
    case 'Decision':
      return causeType === 'retracted'
        ? 'Re-evaluate decision (premise retracted)'
        : 'Re-evaluate decision (retroactive evidence)';
    case 'Artifact':
      return 'Invalidate & regenerate artifact / runbook';
    case 'Service':
      return 'Audit live service config & rollback state';
    case 'Agent':
      return 'Re-run agent with updated TOON context';
    case 'Incident':
      return 'Update incident root cause & postmortem';
    case 'Policy':
      return 'Verify downstream policy compliance';
    default:
      return 'Review downstream dependency';
  }
}

/**
 * Executes real parameterized bi-temporal Cypher 25 queries inside Relate WASM
 * to compute the exact counterfactual truth-flip between two knowledge dates
 * AND trace the multi-hop downstream ripple & repair queue via a Quantified Path Pattern.
 */
export async function queryCounterfactualDiff(
  validAsOf: string,
  earlierKnown: string,
  laterKnown: string,
): Promise<CounterfactualDiffResult> {
  const [beforeRes, afterRes] = await Promise.all([
    executeRelateCypher(BITEMPORAL_ACTIVE_CYPHER, { valid: validAsOf, known: earlierKnown }),
    executeRelateCypher(BITEMPORAL_ACTIVE_CYPHER, { valid: validAsOf, known: laterKnown }),
  ]);

  const toSummary = (row: Record<string, unknown>): CounterfactualEdgeSummary => ({
    id: String(row.id ?? ''),
    srcId: String(row.srcId ?? ''),
    src: String(row.src ?? ''),
    rel: String(row.rel ?? ''),
    dstId: String(row.dstId ?? ''),
    dst: String(row.dst ?? ''),
    validFrom: String(row.validFrom ?? ''),
    ingestedAt: String(row.ingestedAt ?? ''),
    evidence: String(row.evidence ?? ''),
  });

  const beforeMap = new Map(beforeRes.rows.map((r) => [String(r.id), toSummary(r)]));
  const afterMap = new Map(afterRes.rows.map((r) => [String(r.id), toSummary(r)]));

  const retracted: CounterfactualEdgeSummary[] = [];
  const discovered: CounterfactualEdgeSummary[] = [];
  let unchangedCount = 0;

  beforeMap.forEach((edge, id) => {
    if (!afterMap.has(id)) {
      retracted.push(edge);
    } else {
      unchangedCount += 1;
    }
  });

  afterMap.forEach((edge, id) => {
    if (!beforeMap.has(id)) {
      discovered.push(edge);
    }
  });

  // Trace multi-hop downstream ripple & repair targets live in Relate WASM via Cypher 25 QPP
  const anchorOrigin = new Map<
    string,
    { causeType: 'retracted' | 'discovered'; edge: CounterfactualEdgeSummary }
  >();
  for (const edge of retracted) {
    if (edge.dstId && !anchorOrigin.has(edge.dstId)) {
      anchorOrigin.set(edge.dstId, { causeType: 'retracted', edge });
    }
  }
  for (const edge of discovered) {
    if (edge.dstId && !anchorOrigin.has(edge.dstId)) {
      anchorOrigin.set(edge.dstId, { causeType: 'discovered', edge });
    }
  }

  let rippleElapsedMs = 0;
  const rippleByNode = new Map<string, DownstreamRippleItem>();

  if (anchorOrigin.size > 0) {
    const anchorIds = Array.from(anchorOrigin.keys());
    const [anchorMetaRes, rippleRes] = await Promise.all([
      executeRelateCypher(ANCHOR_META_CYPHER, { anchorIds }),
      executeRelateCypher(DOWNSTREAM_RIPPLE_CYPHER, {
        anchorIds,
        valid: laterKnown,
        known: laterKnown,
      }),
    ]);
    rippleElapsedMs = Number((anchorMetaRes.elapsedMs + rippleRes.elapsedMs).toFixed(2));

    const labelById = new Map<string, string>();
    for (const row of anchorMetaRes.rows) {
      const id = String(row.id ?? '');
      const labels = Array.isArray(row.nodeLabels) ? row.nodeLabels.map(String) : [];
      if (id) labelById.set(id, labels[0] ?? 'Service');
    }

    // 1-hop direct targets of retracted/discovered edges
    anchorOrigin.forEach(({ causeType, edge }, anchorId) => {
      const label = labelById.get(anchorId) ?? 'Service';
      rippleByNode.set(anchorId, {
        nodeId: anchorId,
        nodeName: edge.dst,
        nodeLabel: label,
        hops: 1,
        causeType,
        viaPath: [edge.src, edge.dst],
        viaPredicates: [edge.rel],
        recommendedAction: recommendRippleAction(label, causeType),
      });
    });

    // 2..4-hop transitive downstream nodes discovered by Cypher 25 QPP
    if (rippleRes.ok) {
      for (const row of rippleRes.rows) {
        const anchorId = String(row.anchorId ?? '');
        const downstreamId = String(row.downstreamId ?? '');
        const downstreamName = String(row.downstreamName ?? '');
        const labels = Array.isArray(row.downstreamLabels)
          ? row.downstreamLabels.map(String)
          : [];
        const pathNodes = Array.isArray(row.pathNodes) ? row.pathNodes.map(String) : [];
        const pathRels = Array.isArray(row.pathRels) ? row.pathRels.map(String) : [];
        const origin = anchorOrigin.get(anchorId);
        if (!origin || !downstreamId || pathRels.length === 0) continue;

        const totalHops = 1 + pathRels.length;
        const label = labels[0] ?? 'Service';
        const candidate: DownstreamRippleItem = {
          nodeId: downstreamId,
          nodeName: downstreamName,
          nodeLabel: label,
          hops: totalHops,
          causeType: origin.causeType,
          viaPath: [origin.edge.src, ...pathNodes],
          viaPredicates: [origin.edge.rel, ...pathRels],
          recommendedAction: recommendRippleAction(label, origin.causeType),
        };

        const existing = rippleByNode.get(downstreamId);
        if (
          !existing ||
          candidate.hops < existing.hops ||
          (candidate.hops === existing.hops &&
            candidate.causeType === 'retracted' &&
            existing.causeType !== 'retracted')
        ) {
          rippleByNode.set(downstreamId, candidate);
        }
      }
    }
  }

  const downstreamRipple = Array.from(rippleByNode.values()).sort((a, b) => {
    if (a.hops !== b.hops) return a.hops - b.hops;
    if (a.causeType !== b.causeType) return a.causeType === 'retracted' ? -1 : 1;
    return a.nodeName.localeCompare(b.nodeName);
  });

  return {
    validAsOf,
    earlierKnown,
    laterKnown,
    retracted,
    discovered,
    downstreamRipple,
    unchangedCount,
    elapsedMs: Number((beforeRes.elapsedMs + afterRes.elapsedMs + rippleElapsedMs).toFixed(2)),
  };
}

export interface RelateActiveSubgraph {
  edgeIds: string[];
  edges: TemporalEdge[];
  elapsedMs: number;
  planCache: string;
}

/**
 * Queries the active bi-temporal subgraph directly from the live Relate WASM
 * database, returning full Cypher-materialized relationship rows that feed
 * Directed PPR and TOON packing directly.
 */
export async function queryActiveEdgeIdsFromRelate(
  validAsOf: string,
  knownAsOf: string,
): Promise<RelateActiveSubgraph | null> {
  const res = await executeRelateCypher(BITEMPORAL_ACTIVE_CYPHER, {
    valid: validAsOf,
    known: knownAsOf,
  });
  if (!res.ok) return null;
  const edges: TemporalEdge[] = res.rows
    .map((r) => ({
      id: String(r.id ?? ''),
      source: String(r.srcId ?? ''),
      target: String(r.dstId ?? ''),
      predicate: String(r.rel ?? ''),
      validFrom: String(r.validFrom ?? ''),
      validUntil: r.validUntil == null ? null : String(r.validUntil),
      ingestedAt: String(r.ingestedAt ?? ''),
      author: String(r.author ?? ''),
      evidence: String(r.evidence ?? ''),
      ...(r.supersededBy != null ? { supersededBy: String(r.supersededBy) } : {}),
    }))
    .filter((e) => Boolean(e.id && e.source && e.target));

  return {
    edgeIds: edges.map((e) => e.id),
    edges,
    elapsedMs: res.elapsedMs,
    planCache: res.planCache,
  };
}

export interface MinimalCausalWitnessResult {
  srcId: string;
  dstId: string;
  validAsOf: string;
  knownAsOf: string;
  totalGraphEdges: number;
  candidateDagEdges: number;
  redundantEdgesPruned: number;
  witnessEdgeIds: string[];
  witnessNodeNames: string[];
  witnessPredicates: string[];
  reductionRatioPct: number;
  isDeletionMinimal: boolean;
  edgeNecessityChecks: {
    removedEdgeId: string;
    pathStillExists: boolean;
    elapsedMs: number;
  }[];
  elapsedMs: number;
}

const CANDIDATE_DAG_CYPHER = `MATCH p = (a {id: $src}) (()-[r WHERE r.ingested_at <= $known AND r.valid_from <= $valid AND (r.valid_until IS NULL OR r.valid_until > $valid OR r.invalidated_at > $known)]->()){1,5} (b {id: $dst})
RETURN [rel IN relationships(p) | rel.id] AS edgeIds`;

const SUBSET_SHORTEST_CYPHER = `MATCH p = SHORTEST 1 (a {id: $src}) (()-[r WHERE r.id IN $keptIds]->()){1,5} (b {id: $dst})
RETURN [n IN nodes(p) | n.name] AS nodeNames,
       [rel IN relationships(p) | rel.id] AS edgeIds,
       [rel IN relationships(p) | type(rel)] AS predicates`;

/**
 * Computes a live **Deletion-Minimal Bi-Temporal Causal Witness** inside `@relate/relate-wasm`:
 * 1. Extracts all active bi-temporal causal paths (candidate DAG) between `srcId` and `dstId`
 * 2. Runs greedy iterative edge deletion inside Relate WASM (`r.id IN $keptIds`) to prune every redundant edge
 * 3. Verifies strict deletion-minimality by proving removing ANY single edge in the final witness breaks reachability.
 */
export async function proveMinimalCausalWitness(
  srcId: string,
  dstId: string,
  validAsOf: string,
  knownAsOf: string,
): Promise<MinimalCausalWitnessResult | null> {
  if (!srcId || !dstId || srcId === dstId) return null;
  const tStart = performance.now();

  const [countRes, shortest, dagRes] = await Promise.all([
    executeRelateCypher('MATCH ()-[r]->() RETURN count(r) AS total', null),
    queryShortestCausalPath(srcId, dstId, validAsOf, knownAsOf),
    executeRelateCypher(CANDIDATE_DAG_CYPHER, {
      src: srcId,
      dst: dstId,
      valid: validAsOf,
      known: knownAsOf,
    }),
  ]);

  if (!shortest || !dagRes.ok) return null;
  const totalGraphEdges = Number(countRes.rows?.[0]?.total ?? 0);

  const candidateSet = new Set<string>(shortest.edgeIds);
  for (const row of dagRes.rows) {
    const ids = Array.isArray(row.edgeIds) ? row.edgeIds.map(String) : [];
    for (const id of ids) candidateSet.add(id);
  }
  const candidateEdges = Array.from(candidateSet);
  const shortestSet = new Set(shortest.edgeIds);
  const deletionOrder = [
    ...candidateEdges.filter((id) => !shortestSet.has(id)),
    ...candidateEdges.filter((id) => shortestSet.has(id)),
  ];

  // Greedy iterative deletion-minimization live inside Relate WASM
  const kept = new Set(candidateEdges);
  let redundantEdgesPruned = 0;
  for (const edgeId of deletionOrder) {
    if (!kept.has(edgeId)) continue;
    const trial = Array.from(kept).filter((id) => id !== edgeId);
    if (trial.length === 0) continue;
    const check = await executeRelateCypher(SUBSET_SHORTEST_CYPHER, {
      src: srcId,
      dst: dstId,
      keptIds: trial,
    });
    if (check.ok && check.rows.length > 0) {
      kept.delete(edgeId);
      redundantEdgesPruned += 1;
    }
  }

  const finalKept = Array.from(kept);
  const finalMeta = await executeRelateCypher(SUBSET_SHORTEST_CYPHER, {
    src: srcId,
    dst: dstId,
    keptIds: finalKept,
  });
  const metaRow = finalMeta.rows[0];
  const witnessEdgeIds = Array.isArray(metaRow?.edgeIds)
    ? metaRow.edgeIds.map(String)
    : shortest.edgeIds;
  const witnessNodeNames = Array.isArray(metaRow?.nodeNames)
    ? metaRow.nodeNames.map(String)
    : shortest.nodeNames;
  const witnessPredicates = Array.isArray(metaRow?.predicates)
    ? metaRow.predicates.map(String)
    : shortest.predicates;

  // Exhaustive necessity proof on every remaining witness edge
  const edgeNecessityChecks: MinimalCausalWitnessResult['edgeNecessityChecks'] = [];
  for (const removedEdgeId of witnessEdgeIds) {
    const t0 = performance.now();
    const withoutOne = witnessEdgeIds.filter((id) => id !== removedEdgeId);
    const check =
      withoutOne.length === 0
        ? { ok: true, rows: [] }
        : await executeRelateCypher(SUBSET_SHORTEST_CYPHER, {
            src: srcId,
            dst: dstId,
            keptIds: withoutOne,
          });
    edgeNecessityChecks.push({
      removedEdgeId,
      pathStillExists: check.ok && check.rows.length > 0,
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
    });
  }

  const isDeletionMinimal =
    witnessEdgeIds.length > 0 && edgeNecessityChecks.every((c) => !c.pathStillExists);
  const reductionRatioPct =
    totalGraphEdges > 0
      ? Number((((totalGraphEdges - witnessEdgeIds.length) / totalGraphEdges) * 100).toFixed(2))
      : 0;

  return {
    srcId,
    dstId,
    validAsOf,
    knownAsOf,
    totalGraphEdges,
    candidateDagEdges: candidateEdges.length,
    redundantEdgesPruned,
    witnessEdgeIds,
    witnessNodeNames,
    witnessPredicates,
    reductionRatioPct,
    isDeletionMinimal,
    edgeNecessityChecks,
    elapsedMs: Number((performance.now() - tStart).toFixed(2)),
  };
}

