/**
 * Node-only native @relate/relate C-ABI persistence, incremental transactional writes,
 * live 788-ADR explorer queries, and ACID BEGIN/ROLLBACK What-If simulator.
 * Used by server.ts, scripts/fkskyo-mcp.ts, and scripts/fkskyo-cli.ts
 * (never imported by the Vite browser bundle).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { Database, type Connection } from '@relate/relate';
import type { EntityKind, TemporalEdge, TemporalNode } from '../data/fkskyoScenarios.ts';
import {
  estimateTokenCount,
  isValidIsoDate,
  scoreOkapiBM25,
  VALID_ENTITY_KINDS,
} from './fkskyoEngine.ts';

export const SAFE_PREDICATE_RE = /^[A-Z][A-Z0-9_]{0,63}$/;

export class RelateStoreLockError extends Error {
  readonly storePath: string;
  constructor(storePath: string, causeMessage?: string) {
    super(
      `Relate store "${storePath}" is currently locked by another active writer process (exclusive .rl lock). Serialize writes or open with { readOnly: true }.${causeMessage ? ` (${causeMessage})` : ''}`,
    );
    this.name = 'RelateStoreLockError';
    this.storePath = storePath;
  }
}

export function openRelateDatabaseSafely(
  targetPath: string,
  options?: { readOnly?: boolean },
): Database {
  try {
    return options ? Database.open(targetPath, options) : Database.open(targetPath);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/lock/i.test(msg)) {
      throw new RelateStoreLockError(targetPath, msg);
    }
    throw err;
  }
}

function normalizePredicate(pred: string): string {
  const trimmed = pred.trim();
  if (/[^A-Za-z0-9_]/.test(trimmed)) {
    throw new Error(
      `Invalid Cypher relationship type "${pred}". Disallowed characters detected; expected strict UPPER_SNAKE_CASE matching ${SAFE_PREDICATE_RE.source}.`,
    );
  }
  const clean = trimmed.toUpperCase();
  if (!SAFE_PREDICATE_RE.test(clean)) {
    throw new Error(`Invalid Cypher relationship type "${pred}". Expected UPPER_SNAKE_CASE.`);
  }
  return clean;
}

function assertValidKind(kind: string): EntityKind {
  if (!VALID_ENTITY_KINDS.has(kind as EntityKind)) {
    throw new Error(`Invalid entity label "${kind}".`);
  }
  return kind as EntityKind;
}

/**
 * Seeds nodes and edges into an open @relate/relate Connection using 100% parameterized
 * UNWIND $rows Cypher statements grouped by validated label/predicate (zero string interpolation).
 */
function seedGraphParameterized(
  conn: Connection,
  nodes: TemporalNode[],
  edges: TemporalEdge[],
  scenarioId?: string,
): void {
  if (scenarioId) {
    conn.query(
      `MERGE (meta:FkskyoMeta {id: 'meta'})
       SET meta.scenario_id = $scenarioId, meta.saved_at = $savedAt`,
      { scenarioId, savedAt: new Date().toISOString() },
    );
  }

  const nodeIdSet = new Set(nodes.map((n) => n.id));
  const edgeById = new Map(edges.map((e) => [e.id, e]));

  const nodesByLabel = new Map<
    EntityKind,
    Array<{
      id: string;
      name: string;
      summary: string;
      keywordsJson: string;
      x: number;
      y: number;
    }>
  >();

  for (const n of nodes) {
    const label = assertValidKind(n.label);
    const bucket = nodesByLabel.get(label) ?? [];
    bucket.push({
      id: n.id,
      name: n.name,
      summary: n.summary,
      keywordsJson: JSON.stringify(n.keywords ?? []),
      x: Math.round(n.x),
      y: Math.round(n.y),
    });
    nodesByLabel.set(label, bucket);
  }

  for (const [label, rows] of nodesByLabel.entries()) {
    conn.query(
      `UNWIND $rows AS row
       MERGE (n:${label} {id: row.id})
       SET n.name = row.name,
           n.summary = row.summary,
           n.keywords_json = row.keywordsJson,
           n.x = row.x,
           n.y = row.y`,
      { rows },
    );
  }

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
      curveOffset: number | null;
    }>
  >();

  for (const e of edges) {
    if (!nodeIdSet.has(e.source) || !nodeIdSet.has(e.target)) continue;
    const pred = normalizePredicate(e.predicate);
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
      curveOffset:
        typeof e.curveOffset === 'number' && Number.isFinite(e.curveOffset)
          ? e.curveOffset
          : null,
    });
    edgesByPred.set(pred, bucket);
  }

  for (const [pred, rows] of edgesByPred.entries()) {
    conn.query(
      `UNWIND $rows AS row
       MATCH (s {id: row.source}), (t {id: row.target})
       MERGE (s)-[r:${pred} {id: row.id}]->(t)
       SET r.valid_from = row.validFrom,
           r.valid_until = row.validUntil,
           r.ingested_at = row.ingestedAt,
           r.invalidated_at = row.invalidatedAt,
           r.superseded_by = row.supersededBy,
           r.author = row.author,
           r.evidence = row.evidence,
           r.curve_offset = row.curveOffset`,
      { rows },
    );
  }
}

/**
 * Atomically initializes or replaces a native single-file Relate (.rl) store using parameterized UNWIND batches.
 */
export function saveGraphToRlFile(
  rlPath: string,
  scenarioId: string,
  nodes: TemporalNode[],
  edges: TemporalEdge[],
): void {
  const resolved = path.resolve(rlPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const tmpPath = `${resolved}.${process.pid}.tmp.rl`;
  fs.rmSync(tmpPath, { force: true });

  const db = openRelateDatabaseSafely(tmpPath);
  const conn = db.connect();
  try {
    conn.begin();
    try {
      seedGraphParameterized(conn, nodes, edges, scenarioId);
      conn.commit();
    } catch (err) {
      conn.rollback();
      throw err;
    }
    db.checkpoint();
  } finally {
    conn.close();
    db.close();
  }

  try {
    fs.chmodSync(tmpPath, 0o644);
  } catch {
    // Ignore on platforms where POSIX chmod is a no-op
  }
  fs.renameSync(tmpPath, resolved);
}

/**
 * Performs a TRUE incremental ACID write on an existing native .rl database:
 * opens the .rl store in place, runs conn.begin() -> closes superseded edges -> MERGE target node ->
 * CREATE new edge -> conn.commit() -> db.checkpoint() (no full-graph rewrite).
 */
export function appendFactToRlFile(
  rlPath: string,
  params: {
    scenarioId: string;
    allNodesForInit: TemporalNode[];
    allEdgesForInit: TemporalEdge[];
    targetNode: TemporalNode;
    newEdge: TemporalEdge;
    supersededEdgeIds: string[];
  },
): { mode: 'incremental_acid_tx' | 'initial_seed'; elapsedMs: number } {
  const t0 = performance.now();
  const resolved = path.resolve(rlPath);

  if (!fs.existsSync(resolved)) {
    saveGraphToRlFile(resolved, params.scenarioId, params.allNodesForInit, params.allEdgesForInit);
    return {
      mode: 'initial_seed',
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
    };
  }

  const targetLabel = assertValidKind(params.targetNode.label);
  const pred = normalizePredicate(params.newEdge.predicate);

  const db = openRelateDatabaseSafely(resolved);
  const conn = db.connect();
  try {
    conn.begin();
    try {
      // 1. Non-destructively close superseded edges in place
      if (params.supersededEdgeIds.length > 0) {
        conn.query(
          `UNWIND $ids AS supId
           MATCH ()-[r {id: supId}]->()
           SET r.valid_until = $validFrom,
               r.invalidated_at = $ingestedAt,
               r.superseded_by = $newEdgeId`,
          {
            ids: params.supersededEdgeIds,
            validFrom: params.newEdge.validFrom,
            ingestedAt: params.newEdge.ingestedAt,
            newEdgeId: params.newEdge.id,
          },
        );
      }

      // 2. Upsert target entity node (parameterized)
      conn.query(
        `MERGE (t:${targetLabel} {id: $id})
         ON CREATE SET t.name = $name, t.summary = $summary, t.keywords_json = $keywordsJson, t.x = $x, t.y = $y`,
        {
          id: params.targetNode.id,
          name: params.targetNode.name,
          summary: params.targetNode.summary,
          keywordsJson: JSON.stringify(params.targetNode.keywords ?? []),
          x: Math.round(params.targetNode.x),
          y: Math.round(params.targetNode.y),
        },
      );

      // 3. Create new bi-temporal relationship edge (parameterized)
      conn.query(
        `MATCH (s {id: $srcId}), (t {id: $dstId})
         MERGE (s)-[r:${pred} {id: $edgeId}]->(t)
         SET r.valid_from = $validFrom,
             r.valid_until = $validUntil,
             r.ingested_at = $ingestedAt,
             r.invalidated_at = NULL,
             r.superseded_by = NULL,
             r.author = $author,
             r.evidence = $evidence`,
        {
          srcId: params.newEdge.source,
          dstId: params.newEdge.target,
          edgeId: params.newEdge.id,
          validFrom: params.newEdge.validFrom,
          validUntil: params.newEdge.validUntil ?? null,
          ingestedAt: params.newEdge.ingestedAt,
          author: params.newEdge.author,
          evidence: params.newEdge.evidence,
        },
      );

      conn.query(
        `MERGE (meta:FkskyoMeta {id: 'meta'})
         SET meta.scenario_id = $scenarioId, meta.saved_at = $savedAt`,
        { scenarioId: params.scenarioId, savedAt: new Date().toISOString() },
      );

      conn.commit();
    } catch (err) {
      conn.rollback();
      throw err;
    }
    db.checkpoint();
  } finally {
    conn.close();
    db.close();
  }

  return {
    mode: 'incremental_acid_tx',
    elapsedMs: Number((performance.now() - t0).toFixed(2)),
  };
}

/**
 * Loads a bi-temporal graph back from a native single-file Relate (.rl) store (readOnly).
 */
export function loadGraphFromRlFile(rlPath: string): {
  scenarioId?: string;
  nodes: TemporalNode[];
  edges: TemporalEdge[];
} {
  const resolved = path.resolve(rlPath);
  const db = openRelateDatabaseSafely(resolved, { readOnly: true });
  const conn = db.connect();
  try {
    const metaRows = conn.query(`MATCH (m:FkskyoMeta {id: 'meta'}) RETURN m.scenario_id AS scenarioId`).rows;
    const scenarioId = metaRows.length > 0 && metaRows[0].scenarioId ? String(metaRows[0].scenarioId) : undefined;

    const nodeRows = conn.query(
      `MATCH (n)
       WHERE NOT n:FkskyoMeta
       RETURN n.id AS id, labels(n)[0] AS label, n.name AS name, n.summary AS summary,
              n.keywords_json AS keywordsJson, n.x AS x, n.y AS y`,
    ).rows;

    const nodes: TemporalNode[] = nodeRows.map((r, idx) => {
      const rawLabel = String(r.label ?? 'Artifact');
      const label: EntityKind = VALID_ENTITY_KINDS.has(rawLabel as EntityKind)
        ? (rawLabel as EntityKind)
        : 'Artifact';
      let keywords: string[] = [];
      if (typeof r.keywordsJson === 'string' && r.keywordsJson.trim()) {
        try {
          const parsed = JSON.parse(r.keywordsJson);
          if (Array.isArray(parsed)) {
            keywords = parsed.map(String);
          }
        } catch {
          keywords = [];
        }
      }
      const col = idx % 4;
      const row = Math.floor(idx / 4);
      return {
        id: String(r.id),
        label,
        name: String(r.name ?? r.id),
        summary: String(r.summary ?? ''),
        keywords,
        x: typeof r.x === 'number' && Number.isFinite(r.x) ? r.x : 120 + col * 190,
        y: typeof r.y === 'number' && Number.isFinite(r.y) ? r.y : 80 + row * 90,
      };
    });

    const edgeRows = conn.query(
      `MATCH (s)-[r]->(t)
       WHERE NOT s:FkskyoMeta AND NOT t:FkskyoMeta
       RETURN r.id AS id, s.id AS source, t.id AS target, type(r) AS predicate,
              r.valid_from AS validFrom, r.valid_until AS validUntil,
              r.ingested_at AS ingestedAt, r.superseded_by AS supersededBy,
              r.author AS author, r.evidence AS evidence, r.curve_offset AS curveOffset`,
    ).rows;

    const edges: TemporalEdge[] = edgeRows.map((r, idx) => ({
      id: r.id ? String(r.id) : `edge_${idx}`,
      source: String(r.source),
      target: String(r.target),
      predicate: String(r.predicate),
      validFrom: String(r.validFrom ?? '2026-12-08'),
      validUntil: r.validUntil ? String(r.validUntil) : null,
      ingestedAt: String(r.ingestedAt ?? r.validFrom ?? '2026-12-08'),
      supersededBy: r.supersededBy ? String(r.supersededBy) : undefined,
      author: String(r.author ?? 'RelateStore'),
      evidence: String(r.evidence ?? ''),
      curveOffset:
        typeof r.curveOffset === 'number' && Number.isFinite(r.curveOffset)
          ? r.curveOffset
          : undefined,
    }));

    return { scenarioId, nodes, edges };
  } finally {
    conn.close();
    db.close();
  }
}

export interface TransactionalWhatIfInput {
  nodes: TemporalNode[];
  edges: TemporalEdge[];
  sourceId: string;
  predicate: string;
  targetName: string;
  targetKind?: EntityKind;
  validFrom: string;
  ingestedAt?: string;
  validAsOf: string;
  knownAsOf: string;
  evidence?: string;
  causalSrcId?: string;
  causalDstId?: string;
}

export interface TransactionalWhatIfResult {
  ok: true;
  engine: '@relate/relate';
  transactionMode: 'BEGIN -> SIMULATE -> ROLLBACK';
  rolledBackCleanly: boolean;
  beforeEdgeCount: number;
  inTxEdgeCount: number;
  afterRollbackEdgeCount: number;
  sourceNode: { id: string; name: string };
  hypotheticalEdge: {
    id: string;
    source: string;
    predicate: string;
    targetName: string;
    targetKind: EntityKind;
    validFrom: string;
  };
  supersededEdges: Array<{ id: string; targetName: string; previousEvidence: string }>;
  beforeCausalPath: string[] | null;
  afterCausalPath: string[] | null;
  causalPathChanged: boolean;
  downstreamImpacted: Array<{ id: string; name: string; label: string; hops: number }>;
  elapsedMs: number;
}

/**
 * Executes a real ACID transactional What-If Supersession inside @relate/relate:
 *   conn.begin() -> apply hypothetical supersession -> query SHORTEST 1 & 1-3 hop impact -> conn.rollback()
 * Verifies post-rollback edge counts match pre-transaction counts (zero permanent mutation).
 */
export function runTransactionalWhatIfOnRl(
  input: TransactionalWhatIfInput,
): TransactionalWhatIfResult {
  const t0 = performance.now();
  const pred = normalizePredicate(input.predicate);
  const targetKind = assertValidKind(input.targetKind ?? 'Policy');
  const sourceNode = input.nodes.find((n) => n.id === input.sourceId);
  if (!sourceNode) {
    throw new Error(`Source node "${input.sourceId}" not found.`);
  }
  const cleanTargetName = input.targetName.trim();
  if (!cleanTargetName) {
    throw new Error('target_name is required for what-if simulation.');
  }
  const ingestedAt = input.ingestedAt ?? input.validFrom;
  const evidence =
    input.evidence?.trim() ||
    `Hypothetical what-if supersession: ${sourceNode.name} ${pred} ${cleanTargetName}`;

  const db = Database.open(':memory:');
  const conn = db.connect();

  try {
    seedGraphParameterized(conn, input.nodes, input.edges);

    const beforeEdgeCount = Number(
      conn.query('MATCH ()-[r]->() RETURN count(r) AS c').single().c,
    );

    const queryShortest = (srcId?: string, dstId?: string): string[] | null => {
      if (!srcId || !dstId) return null;
      const res = conn.query(
        `MATCH p = SHORTEST 1 (a {id: $src}) (()-[r WHERE r.ingested_at <= $known AND r.valid_from <= $valid AND (r.valid_until IS NULL OR r.valid_until > $valid OR r.invalidated_at > $known)]->()){1,5} (b {id: $dst})
         RETURN [n IN nodes(p) | n.name] AS chain`,
        { src: srcId, dst: dstId, valid: input.validAsOf, known: input.knownAsOf },
      );
      return res.rows.length > 0 ? (res.rows[0].chain as string[]) : null;
    };

    const beforeCausalPath = queryShortest(input.causalSrcId, input.causalDstId);

    const newTargetId =
      input.nodes.find((n) => n.name.toLowerCase() === cleanTargetName.toLowerCase())?.id ??
      `whatif_tgt_${Date.now()}`;
    const newEdgeId = `whatif_edge_${Date.now()}`;

    let inTxEdgeCount = beforeEdgeCount;
    let afterCausalPath: string[] | null = beforeCausalPath;
    let supersededEdges: Array<{ id: string; targetName: string; previousEvidence: string }> = [];
    let downstreamImpacted: Array<{ id: string; name: string; label: string; hops: number }> = [];

    // Real Relate ACID transaction: mutate hypothetically, inspect impact, then ROLLBACK
    conn.begin();
    try {
      const toSupersede = conn.query(
        `MATCH (s {id: $src})-[r:${pred}]->(t)
         WHERE r.valid_until IS NULL
         RETURN r.id AS id, t.name AS targetName, r.evidence AS evidence`,
        { src: sourceNode.id },
      ).rows;

      supersededEdges = toSupersede.map((r) => ({
        id: String(r.id),
        targetName: String(r.targetName ?? ''),
        previousEvidence: String(r.evidence ?? ''),
      }));

      if (supersededEdges.length > 0) {
        conn.query(
          `MATCH (s {id: $src})-[r:${pred}]->(t)
           WHERE r.valid_until IS NULL
           SET r.valid_until = $validFrom, r.invalidated_at = $ingestedAt, r.superseded_by = $newEdgeId`,
          {
            src: sourceNode.id,
            validFrom: input.validFrom,
            ingestedAt,
            newEdgeId,
          },
        );
      }

      conn.query(
        `MATCH (s {id: $src})
         MERGE (t:${targetKind} {id: $tgtId})
         ON CREATE SET t.name = $tgtName, t.summary = $summary
         CREATE (s)-[:${pred} {
           id: $edgeId,
           valid_from: $validFrom,
           ingested_at: $ingestedAt,
           author: 'WhatIfSimulator',
           evidence: $evidence
         }]->(t)`,
        {
          src: sourceNode.id,
          tgtId: newTargetId,
          tgtName: cleanTargetName,
          summary: `Hypothetical ${targetKind} entity evaluated inside rollback transaction.`,
          edgeId: newEdgeId,
          validFrom: input.validFrom,
          ingestedAt,
          evidence,
        },
      );

      inTxEdgeCount = Number(conn.query('MATCH ()-[r]->() RETURN count(r) AS c').single().c);

      const evalValid = input.validFrom > input.validAsOf ? input.validFrom : input.validAsOf;
      const evalKnown = ingestedAt > input.knownAsOf ? ingestedAt : input.knownAsOf;

      if (input.causalSrcId && input.causalDstId) {
        const res = conn.query(
          `MATCH p = SHORTEST 1 (a {id: $src}) (()-[r WHERE r.ingested_at <= $known AND r.valid_from <= $valid AND (r.valid_until IS NULL OR r.valid_until > $valid OR r.invalidated_at > $known)]->()){1,5} (b {id: $dst})
           RETURN [n IN nodes(p) | n.name] AS chain`,
          { src: input.causalSrcId, dst: input.causalDstId, valid: evalValid, known: evalKnown },
        );
        afterCausalPath = res.rows.length > 0 ? (res.rows[0].chain as string[]) : null;
      }

      const rippleRows = conn.query(
        `MATCH p = (s {id: $src}) (()-[r WHERE r.ingested_at <= $known AND r.valid_from <= $valid AND (r.valid_until IS NULL OR r.valid_until > $valid OR r.invalidated_at > $known)]->()){1,3} (d)
         WHERE d.id <> $src
         RETURN d.id AS id, d.name AS name, labels(d)[0] AS label, min(length(p)) AS hops
         ORDER BY hops ASC, name ASC
         LIMIT 12`,
        { src: sourceNode.id, valid: evalValid, known: evalKnown },
      ).rows;

      downstreamImpacted = rippleRows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        label: String(r.label ?? 'Artifact'),
        hops: Number(r.hops),
      }));
    } finally {
      conn.rollback();
    }

    const afterRollbackEdgeCount = Number(
      conn.query('MATCH ()-[r]->() RETURN count(r) AS c').single().c,
    );
    const rolledBackCleanly =
      afterRollbackEdgeCount === beforeEdgeCount && inTxEdgeCount === beforeEdgeCount + 1;

    const causalPathChanged =
      JSON.stringify(beforeCausalPath) !== JSON.stringify(afterCausalPath);

    return {
      ok: true,
      engine: '@relate/relate',
      transactionMode: 'BEGIN -> SIMULATE -> ROLLBACK',
      rolledBackCleanly,
      beforeEdgeCount,
      inTxEdgeCount,
      afterRollbackEdgeCount,
      sourceNode: { id: sourceNode.id, name: sourceNode.name },
      hypotheticalEdge: {
        id: newEdgeId,
        source: sourceNode.id,
        predicate: pred,
        targetName: cleanTargetName,
        targetKind,
        validFrom: input.validFrom,
      },
      supersededEdges,
      beforeCausalPath,
      afterCausalPath,
      causalPathChanged,
      downstreamImpacted,
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
    };
  } finally {
    conn.close();
    db.close();
  }
}

/**
 * Executes a read-only Cypher 25 query directly against any committed .rl file via @relate/relate.
 */
export function queryNativeRlFile(
  rlPath: string,
  cypher: string,
): {
  ok: true;
  engine: '@relate/relate';
  store: string;
  rowCount: number;
  columns: string[];
  rows: Record<string, unknown>[];
  elapsedMs: number;
} {
  const resolved = path.resolve(rlPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Relate store not found: ${resolved}`);
  }
  const t0 = performance.now();
  const db = openRelateDatabaseSafely(resolved, { readOnly: true });
  const conn = db.connect();
  try {
    const res = conn.query(cypher);
    const rows = res.rows as Record<string, unknown>[];
    const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
    return {
      ok: true,
      engine: '@relate/relate',
      store: path.relative(process.cwd(), resolved),
      rowCount: rows.length,
      columns,
      rows,
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
    };
  } finally {
    conn.close();
    db.close();
  }
}

/* -------------------------------------------------------------------------- */
/* Live Read-Only 788-ADR Relate Corpus Explorer (data/relate_full_adrs.rl)   */
/* -------------------------------------------------------------------------- */

interface CachedFullAdr {
  id: string;
  slug: string;
  title: string;
  area: string;
  status: string;
  validFrom: string;
  validUntil: string | null;
  tagsCsv: string;
  bm25Text: string;
}

let cachedFullAdrIndex: CachedFullAdr[] | null = null;

function getFullAdrPath(): string {
  const rlPath = path.resolve(process.cwd(), 'data', 'relate_full_adrs.rl');
  if (!fs.existsSync(rlPath)) {
    throw new Error('Missing data/relate_full_adrs.rl. Run "npm run build:store".');
  }
  return rlPath;
}

function getCachedFullAdrIndex(): CachedFullAdr[] {
  if (cachedFullAdrIndex) return cachedFullAdrIndex;
  const db = openRelateDatabaseSafely(getFullAdrPath(), { readOnly: true });
  const conn = db.connect();
  try {
    const rows = conn.query(
      `MATCH (a:ADR)
       RETURN a.id AS id, a.slug AS slug, a.title AS title, a.area AS area,
              a.status AS status, a.valid_from AS validFrom, a.valid_until AS validUntil,
              a.tags_csv AS tagsCsv
       ORDER BY a.id`,
    ).rows;
    cachedFullAdrIndex = rows.map((r) => {
      const id = String(r.id);
      const slug = String(r.slug);
      const title = String(r.title);
      const area = String(r.area);
      const tagsCsv = String(r.tagsCsv ?? '');
      return {
        id,
        slug,
        title,
        area,
        status: String(r.status),
        validFrom: String(r.validFrom),
        validUntil: r.validUntil ? String(r.validUntil) : null,
        tagsCsv,
        bm25Text: `${id} ${slug.replace(/-/g, ' ')} ${title} ${area} ${tagsCsv.replace(/,/g, ' ')}`,
      };
    });
    return cachedFullAdrIndex;
  } finally {
    conn.close();
    db.close();
  }
}

export function warmFullRelateAdrIndex(): number {
  return getCachedFullAdrIndex().length;
}

export interface FullAdrSearchHit {
  id: string;
  title: string;
  area: string;
  status: string;
  validFrom: string;
  validUntil: string | null;
  isStaleAtDate: boolean;
  supersedesId?: string | null;
  referenceCount?: number;
}

export interface FullAdrLiveSearchResult {
  ok: true;
  store: string;
  engine: '@relate/relate';
  tokenizer: 'o200k_base (gpt-tokenizer)';
  query: string;
  validAsOf: string;
  area: string;
  totalCorpusAdrs: number;
  relateQueryMs: number;
  bm25Results: FullAdrSearchHit[];
  filteredBm25Results: FullAdrSearchHit[];
  fkskyoResults: FullAdrSearchHit[];
  supersededResolutions: Array<{ retiredId: string; activeId: string; activeTitle: string }>;
  bm25StaleCount: number;
  filteredBm25StaleCount: number;
  fkskyoStaleCount: number;
  toonTokens: number;
  jsonTokens: number;
  toonSavingsPct: number;
  toonPayload: string;
  executedCypher: string[];
}

/**
 * Live read-only 3-way search over ALL 788 real Neo4j Relate ADRs in data/relate_full_adrs.rl:
 * compares Unfiltered BM25, Metadata-Filtered BM25 (`status != 'superseded'` at validAsOf),
 * and fkskyo's live Cypher 25 bi-temporal + transitive :SUPERSEDES resolution.
 */
export function searchFullRelateAdrs(opts: {
  query: string;
  validAsOf?: string;
  area?: string;
  limit?: number;
}): FullAdrLiveSearchResult {
  const query = opts.query.trim();
  const validAsOf = opts.validAsOf?.trim() || '2026-12-10';
  if (!isValidIsoDate(validAsOf)) {
    throw new Error(`Invalid validAsOf date "${validAsOf}". Expected valid calendar YYYY-MM-DD.`);
  }
  const area = opts.area?.trim().toLowerCase() || 'all';
  const limit = Math.max(1, Math.min(8, opts.limit ?? 5));

  const index = getCachedFullAdrIndex();
  const filteredPool = area === 'all' ? index : index.filter((a) => a.area.toLowerCase() === area);
  const byId = new Map(index.map((a) => [a.id, a]));

  const isStaleAtDate = (a: CachedFullAdr): boolean =>
    a.validUntil !== null && a.validUntil <= validAsOf;

  // 1. Unfiltered Okapi BM25 top-K over all published ADRs
  const allDocs = filteredPool
    .filter((a) => a.validFrom <= validAsOf)
    .map((a) => ({ id: a.id, text: a.bm25Text }));
  const bm25Scores = scoreOkapiBM25(query, allDocs);
  const bm25Top = [...bm25Scores.entries()]
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => byId.get(id)!)
    .filter(Boolean);

  // 2. Metadata-Filtered Okapi BM25 (`status != 'superseded'` as of validAsOf)
  const activeDocs = filteredPool
    .filter((a) => a.validFrom <= validAsOf && !isStaleAtDate(a))
    .map((a) => ({ id: a.id, text: a.bm25Text }));
  const filteredScores = scoreOkapiBM25(query, activeDocs);
  const filteredTop = [...filteredScores.entries()]
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => byId.get(id)!)
    .filter(Boolean);

  // 3. Live @relate/relate C-ABI Cypher 25 bi-temporal resolution + transitive :SUPERSEDES traversal
  const citedAdrIds = Array.from(
    new Set(
      [...query.matchAll(/\bADR[-_\s]?(\d{3,5})\b/gi)].map((m) =>
        `ADR-${m[1].padStart(4, '0')}`,
      ),
    ),
  );
  const allCitedMissing = citedAdrIds.length > 0 && citedAdrIds.every((id) => !byId.has(id));
  const cypherSeeds: CachedFullAdr[] = allCitedMissing
    ? []
    : [
        ...citedAdrIds.map((id) => byId.get(id)).filter((a): a is CachedFullAdr => Boolean(a)),
        ...bm25Top.filter((a) => !citedAdrIds.includes(a.id)),
      ].slice(0, limit);

  const db = openRelateDatabaseSafely(getFullAdrPath(), { readOnly: true });
  const conn = db.connect();
  const t0 = performance.now();
  const resolvedMap = new Map<string, FullAdrSearchHit>();
  const supersededResolutions: Array<{ retiredId: string; activeId: string; activeTitle: string }> = [];

  try {
    for (const candidate of cypherSeeds) {
      const direct = conn.query(
        `MATCH (a:ADR {id: $id})
         WHERE a.valid_from <= $valid
           AND (a.valid_until IS NULL OR a.valid_until > $valid)
         OPTIONAL MATCH (a)-[ref:REFERENCES]->(:ADR)
         RETURN a.id AS id, a.title AS title, a.area AS area, a.status AS status,
                a.valid_from AS validFrom, a.valid_until AS validUntil, count(ref) AS refCount`,
        { id: candidate.id, valid: validAsOf },
      ).rows;

      if (direct.length > 0) {
        const d = direct[0];
        const did = String(d.id);
        if (!resolvedMap.has(did)) {
          resolvedMap.set(did, {
            id: did,
            title: String(d.title),
            area: String(d.area),
            status: String(d.status),
            validFrom: String(d.validFrom),
            validUntil: d.validUntil ? String(d.validUntil) : null,
            isStaleAtDate: false,
            supersedesId: null,
            referenceCount: Number(d.refCount ?? 0),
          });
        }
      } else {
        // Superseded by validAsOf -> traverse bounded :SUPERSEDES*1..6 inside Relate (blocking self/cyclic returns)
        const reps = conn.query(
          `MATCH (old:ADR {id: $id})<-[:SUPERSEDES*1..6]-(curr:ADR)
           WHERE curr.id <> old.id
             AND curr.valid_from <= $valid
             AND (curr.valid_until IS NULL OR curr.valid_until > $valid)
           OPTIONAL MATCH (curr)-[ref:REFERENCES]->(:ADR)
           RETURN DISTINCT curr.id AS id, curr.title AS title, curr.area AS area, curr.status AS status,
                  curr.valid_from AS validFrom, curr.valid_until AS validUntil, count(ref) AS refCount`,
          { id: candidate.id, valid: validAsOf },
        ).rows;

        for (const r of reps) {
          const rid = String(r.id);
          const rTitle = String(r.title);
          supersededResolutions.push({
            retiredId: candidate.id,
            activeId: rid,
            activeTitle: rTitle,
          });
          if (!resolvedMap.has(rid)) {
            resolvedMap.set(rid, {
              id: rid,
              title: rTitle,
              area: String(r.area),
              status: String(r.status),
              validFrom: String(r.validFrom),
              validUntil: r.validUntil ? String(r.validUntil) : null,
              isStaleAtDate: false,
              supersedesId: candidate.id,
              referenceCount: Number(r.refCount ?? 0),
            });
          }
        }
      }
    }
  } finally {
    conn.close();
    db.close();
  }

  const relateQueryMs = Number((performance.now() - t0).toFixed(2));
  const fkskyoResults = Array.from(resolvedMap.values()).slice(0, limit);

  const toonPayload = [
    `valid:${validAsOf} known:${validAsOf}`,
    `facts[${fkskyoResults.length}]{id,area,rel,valid_from,title}:`,
    ...fkskyoResults.map(
      (f) =>
        `${f.id},${f.area},${f.supersedesId ? `SUPERSEDES_${f.supersedesId}` : 'ACTIVE_ADR'},${f.validFrom},${f.title.replace(/,/g, ';')}`,
    ),
  ].join('\n');

  const jsonPayload = JSON.stringify({
    valid: validAsOf,
    known: validAsOf,
    facts: fkskyoResults.map((f) => ({
      id: f.id,
      area: f.area,
      rel: f.supersedesId ? `SUPERSEDES_${f.supersedesId}` : 'ACTIVE_ADR',
      valid_from: f.validFrom,
      title: f.title,
    })),
  });

  const toonTokens = estimateTokenCount(toonPayload);
  const jsonTokens = estimateTokenCount(jsonPayload);
  const toonSavingsPct =
    jsonTokens > 0 ? Math.round(((jsonTokens - toonTokens) / jsonTokens) * 100) : 0;

  const toHit = (a: CachedFullAdr): FullAdrSearchHit => ({
    id: a.id,
    title: a.title,
    area: a.area,
    status: a.status,
    validFrom: a.validFrom,
    validUntil: a.validUntil,
    isStaleAtDate: isStaleAtDate(a),
  });

  const bm25Results = bm25Top.map(toHit);
  const filteredBm25Results = filteredTop.map(toHit);

  const executedCypher: string[] = [
    `// 1. Bi-temporal active check on top lexical seeds (valid_as_of = '${validAsOf}')
MATCH (a:ADR {id: $id})
WHERE a.valid_from <= '${validAsOf}'
  AND (a.valid_until IS NULL OR a.valid_until > '${validAsOf}')
OPTIONAL MATCH (a)-[ref:REFERENCES]->(:ADR)
RETURN a.id, a.title, a.area, a.status, a.valid_from, a.valid_until, count(ref) AS refCount`,
    `// 2. Transitive :SUPERSEDES*1..6 chain resolution for retired seeds
MATCH (old:ADR {id: $id})<-[:SUPERSEDES*1..6]-(curr:ADR)
WHERE curr.valid_from <= '${validAsOf}'
  AND (curr.valid_until IS NULL OR curr.valid_until > '${validAsOf}')
OPTIONAL MATCH (curr)-[ref:REFERENCES]->(:ADR)
RETURN DISTINCT curr.id, curr.title, curr.area, curr.status, curr.valid_from, curr.valid_until, count(ref) AS refCount`,
  ];

  return {
    ok: true,
    store: 'data/relate_full_adrs.rl',
    engine: '@relate/relate',
    tokenizer: 'o200k_base (gpt-tokenizer)',
    query,
    validAsOf,
    area,
    totalCorpusAdrs: index.length,
    relateQueryMs,
    bm25Results,
    filteredBm25Results,
    fkskyoResults,
    supersededResolutions,
    bm25StaleCount: bm25Results.filter((r) => r.isStaleAtDate).length,
    filteredBm25StaleCount: filteredBm25Results.filter((r) => r.isStaleAtDate).length,
    fkskyoStaleCount: fkskyoResults.filter((r) => r.isStaleAtDate).length,
    toonTokens,
    jsonTokens,
    toonSavingsPct,
    toonPayload,
    executedCypher,
  };
}

export interface FullAdrLineageResult {
  ok: true;
  adr: {
    id: string;
    title: string;
    area: string;
    status: string;
    validFrom: string;
    validUntil: string | null;
    tags: string[];
  };
  supersedes: Array<{ id: string; title: string; validFrom: string }>;
  supersededBy: Array<{ id: string; title: string; validFrom: string; status: string }>;
  references: Array<{ id: string; title: string; area: string }>;
  referencedBy: Array<{ id: string; title: string; area: string }>;
  elapsedMs: number;
}

/**
 * Fetches live supersession & :REFERENCES lineage for any of the 788 real Relate ADRs.
 */
export function getFullRelateAdrLineage(adrId: string): FullAdrLineageResult | null {
  const cleanId = adrId.trim().toUpperCase();
  if (!/^ADR-\d{4}$/.test(cleanId)) return null;

  const t0 = performance.now();
  const db = openRelateDatabaseSafely(getFullAdrPath(), { readOnly: true });
  const conn = db.connect();
  try {
    const baseRows = conn.query(
      `MATCH (a:ADR {id: $id})
       RETURN a.id AS id, a.title AS title, a.area AS area, a.status AS status,
              a.valid_from AS validFrom, a.valid_until AS validUntil, a.tags_csv AS tagsCsv`,
      { id: cleanId },
    ).rows;
    if (baseRows.length === 0) return null;
    const base = baseRows[0];

    const supersedesRows = conn.query(
      `MATCH (a:ADR {id: $id})-[:SUPERSEDES]->(old:ADR)
       WHERE old.id <> a.id
       RETURN old.id AS id, old.title AS title, old.valid_from AS validFrom
       ORDER BY old.id`,
      { id: cleanId },
    ).rows;

    const supersededByRows = conn.query(
      `MATCH (a:ADR {id: $id})<-[:SUPERSEDES*1..6]-(curr:ADR)
       WHERE curr.id <> a.id
       RETURN DISTINCT curr.id AS id, curr.title AS title, curr.valid_from AS validFrom, curr.status AS status
       ORDER BY curr.id`,
      { id: cleanId },
    ).rows;

    const refsRows = conn.query(
      `MATCH (a:ADR {id: $id})-[:REFERENCES]->(ref:ADR)
       RETURN DISTINCT ref.id AS id, ref.title AS title, ref.area AS area
       ORDER BY ref.id
       LIMIT 10`,
      { id: cleanId },
    ).rows;

    const refByRows = conn.query(
      `MATCH (caller:ADR)-[:REFERENCES]->(a:ADR {id: $id})
       RETURN DISTINCT caller.id AS id, caller.title AS title, caller.area AS area
       ORDER BY caller.id
       LIMIT 10`,
      { id: cleanId },
    ).rows;

    const tagsCsv = String(base.tagsCsv ?? '');
    return {
      ok: true,
      adr: {
        id: String(base.id),
        title: String(base.title),
        area: String(base.area),
        status: String(base.status),
        validFrom: String(base.validFrom),
        validUntil: base.validUntil ? String(base.validUntil) : null,
        tags: tagsCsv ? tagsCsv.split(',').filter(Boolean) : [],
      },
      supersedes: supersedesRows.map((r) => ({
        id: String(r.id),
        title: String(r.title),
        validFrom: String(r.validFrom),
      })),
      supersededBy: supersededByRows.map((r) => ({
        id: String(r.id),
        title: String(r.title),
        validFrom: String(r.validFrom),
        status: String(r.status),
      })),
      references: refsRows.map((r) => ({
        id: String(r.id),
        title: String(r.title),
        area: String(r.area),
      })),
      referencedBy: refByRows.map((r) => ({
        id: String(r.id),
        title: String(r.title),
        area: String(r.area),
      })),
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
    };
  } finally {
    conn.close();
    db.close();
  }
}

export interface FullAdrWhatIfRollbackResult {
  ok: true;
  engine: '@relate/relate';
  store: string;
  transactionMode: 'BEGIN -> SIMULATE -> ROLLBACK';
  targetAdr: {
    id: string;
    title: string;
    area: string;
    status: string;
    validFrom: string;
  };
  hypotheticalReplacement: {
    id: string;
    title: string;
    validFrom: string;
  };
  beforeEdgeCount: number;
  inTxEdgeCount: number;
  afterRollbackEdgeCount: number;
  rolledBackCleanly: boolean;
  storeSha256Before: string;
  storeSha256After: string;
  storeUntouched: boolean;
  directDependentCount: number;
  impactedActiveAdrs: Array<{ id: string; title: string; area: string; status: string; hops: number }>;
  executedCypher: string[];
  elapsedMs: number;
}

/**
 * Runs a real ACID `BEGIN -> SIMULATE -> ROLLBACK` supersession blast-radius check
 * against an isolated copy of `data/relate_full_adrs.rl` (never mutating the committed store on disk),
 * proving both in-transaction rollback parity and identical SHA-256 of `data/relate_full_adrs.rl`.
 */
export function simulateAdrSupersessionOnFullRl(
  adrId: string,
  replacementTitle?: string,
  asOfDate = '2026-12-10',
): FullAdrWhatIfRollbackResult {
  const cleanId = adrId.trim().toUpperCase();
  if (!/^ADR-\d{4}$/.test(cleanId)) {
    throw new Error('adrId must match ADR-0000 format.');
  }
  if (!isValidIsoDate(asOfDate)) {
    throw new Error(`Invalid asOfDate "${asOfDate}". Expected valid calendar YYYY-MM-DD.`);
  }

  const rlPath = getFullAdrPath();
  const sha256File = (p: string) =>
    crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

  const storeSha256Before = sha256File(rlPath);
  const t0 = performance.now();

  // Copy to isolated temp file so concurrent readers & committed store SHA-256 are 100% untouched
  const tmpRlPath = path.join(
    os.tmpdir(),
    `fkskyo-whatif-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.rl`,
  );
  fs.copyFileSync(rlPath, tmpRlPath);

  const db = openRelateDatabaseSafely(tmpRlPath);
  const conn = db.connect();

  try {
    const targetRows = conn.query(
      `MATCH (a:ADR {id: $id})
       RETURN a.id AS id, a.title AS title, a.area AS area, a.status AS status, a.valid_from AS validFrom`,
      { id: cleanId },
    ).rows;
    if (targetRows.length === 0) {
      throw new Error(`ADR "${cleanId}" not found in data/relate_full_adrs.rl.`);
    }
    const target = targetRows[0];
    const targetTitle = String(target.title);
    const repTitle =
      replacementTitle?.trim() || `Hypothetical replacement superseding ${cleanId}`;
    const repId = 'ADR-9999';

    const beforeNodeCount = Number(
      conn.query('MATCH (n) RETURN count(n) AS c').single().c,
    );
    const beforeEdgeCount = Number(
      conn.query('MATCH ()-[r]->() RETURN count(r) AS c').single().c,
    );

    let inTxEdgeCount = beforeEdgeCount;
    let impactedActiveAdrs: Array<{
      id: string;
      title: string;
      area: string;
      status: string;
      hops: number;
    }> = [];
    let directDependentCount = 0;

    conn.begin();
    try {
      conn.query(
        `MATCH (old:ADR {id: $oldId})
         SET old.status = 'superseded', old.valid_until = $asOf
         CREATE (rep:ADR {
           id: $repId,
           slug: '9999-whatif-simulation',
           title: $repTitle,
           area: old.area,
           status: 'proposed',
           valid_from: $asOf,
           ingested_at: $asOf,
           tags_csv: 'whatif'
         })
         CREATE (rep)-[:SUPERSEDES]->(old)`,
        { oldId: cleanId, repId, repTitle, asOf: asOfDate },
      );

      inTxEdgeCount = Number(
        conn.query('MATCH ()-[r]->() RETURN count(r) AS c').single().c,
      );

      const countRow = conn
        .query(
          `MATCH (dep:ADR)-[:REFERENCES]->(old:ADR {id: $oldId})
           WHERE dep.status <> 'superseded' AND dep.id <> $repId
           RETURN count(DISTINCT dep) AS c`,
          { oldId: cleanId, repId },
        )
        .single();
      directDependentCount = Number(countRow.c);

      const depRows = conn.query(
        `MATCH (dep:ADR)-[:REFERENCES]->(old:ADR {id: $oldId})
         WHERE dep.status <> 'superseded' AND dep.id <> $repId
         RETURN DISTINCT dep.id AS id, dep.title AS title, dep.area AS area, dep.status AS status, 1 AS hops
         ORDER BY dep.id ASC
         LIMIT 20`,
        { oldId: cleanId, repId },
      ).rows;

      impactedActiveAdrs = depRows.map((r) => ({
        id: String(r.id),
        title: String(r.title),
        area: String(r.area),
        status: String(r.status),
        hops: Number(r.hops),
      }));
    } finally {
      conn.rollback();
    }

    const afterRollbackNodeCount = Number(
      conn.query('MATCH (n) RETURN count(n) AS c').single().c,
    );
    const afterRollbackEdgeCount = Number(
      conn.query('MATCH ()-[r]->() RETURN count(r) AS c').single().c,
    );
    const rolledBackCleanly =
      afterRollbackNodeCount === beforeNodeCount &&
      afterRollbackEdgeCount === beforeEdgeCount &&
      inTxEdgeCount === beforeEdgeCount + 1;
    const storeSha256After = sha256File(rlPath);

    const executedCypher = [
      `BEGIN TRANSACTION;`,
      `MATCH (old:ADR {id: '${cleanId}'})
SET old.status = 'superseded', old.valid_until = '${asOfDate}'
CREATE (rep:ADR {id: '${repId}', title: '${repTitle.replace(/'/g, "\\'")}', area: old.area, status: 'proposed', valid_from: '${asOfDate}'})
CREATE (rep)-[:SUPERSEDES]->(old);`,
      `MATCH (dep:ADR)-[:REFERENCES]->(old:ADR {id: '${cleanId}'})
WHERE dep.status <> 'superseded' AND dep.id <> '${repId}'
RETURN DISTINCT dep.id, dep.title, dep.area, dep.status
ORDER BY dep.id ASC LIMIT 20;`,
      `ROLLBACK; -- Verified ${afterRollbackEdgeCount}/${beforeEdgeCount} edges restored`,
    ];

    return {
      ok: true,
      engine: '@relate/relate',
      store: 'data/relate_full_adrs.rl',
      transactionMode: 'BEGIN -> SIMULATE -> ROLLBACK',
      targetAdr: {
        id: String(target.id),
        title: targetTitle,
        area: String(target.area),
        status: String(target.status),
        validFrom: String(target.validFrom),
      },
      hypotheticalReplacement: {
        id: repId,
        title: repTitle,
        validFrom: asOfDate,
      },
      beforeEdgeCount,
      inTxEdgeCount,
      afterRollbackEdgeCount,
      rolledBackCleanly,
      storeSha256Before,
      storeSha256After,
      storeUntouched: storeSha256Before === storeSha256After,
      directDependentCount,
      impactedActiveAdrs,
      executedCypher,
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
    };
  } finally {
    conn.close();
    db.close();
    fs.rmSync(tmpRlPath, { force: true });
    fs.rmSync(`${tmpRlPath}.wal`, { force: true });
  }
}
