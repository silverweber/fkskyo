#!/usr/bin/env npx tsx
/**
 * Deterministically builds and verifies native single-file Relate (.rl) stores
 * committed in data/ using Neo4j's official @relate/relate Node.js client:
 *   1. data/fkskyo_enterprise.rl   (from data/fkskyo_enterprise.cypher — 60N / 96E)
 *   2. data/real_repo_history.rl   (from data/real_repo_history.cypher — real relatedb/relate ADRs & commits)
 *
 * Run via: npm run build:store
 */
import fs from 'node:fs';
import path from 'node:path';
import { Database } from '@relate/relate';
import { REAL_REPO_SCENARIO_PRESET } from '../src/data/realRepoScenario';
import type { ScenarioPreset } from '../src/data/fkskyoScenarios';

function esc(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function generateSeedCypher(scenario: ScenarioPreset, headerComment: string): string {
  const edgeById = new Map(scenario.edges.map((e) => [e.id, e]));
  const lines: string[] = [
    `// ${headerComment}`,
    `// Load via Relate CLI: relate query --database ${scenario.id}.rl -f data/real_repo_history.cypher`,
    `// Verify active bi-temporal edges:`,
    `//   MATCH (s)-[r]->(t) WHERE r.ingested_at <= '${scenario.defaultKnownAsOf}' AND r.valid_from <= '${scenario.defaultValidAsOf}'`,
    `//   AND (r.valid_until IS NULL OR r.valid_until > '${scenario.defaultValidAsOf}' OR r.invalidated_at > '${scenario.defaultKnownAsOf}')`,
    `//   RETURN s.name AS src, type(r) AS rel, t.name AS dst`,
    '',
  ];

  for (const n of scenario.nodes) {
    lines.push(`MERGE (${n.id}:${n.label} {id: '${esc(n.id)}'})`);
    lines.push(`SET ${n.id}.name = '${esc(n.name)}', ${n.id}.summary = '${esc(n.summary)}'`);
  }

  for (const e of scenario.edges) {
    const relAlias = `r_${e.id}`;
    const superseding = e.supersededBy ? edgeById.get(e.supersededBy) : undefined;
    const invalidatedAt = e.validUntil ? (superseding?.ingestedAt ?? e.validUntil) : null;
    const untilClause = e.validUntil ? `, ${relAlias}.valid_until = '${esc(e.validUntil)}'` : '';
    const invClause = invalidatedAt ? `, ${relAlias}.invalidated_at = '${esc(invalidatedAt)}'` : '';
    const supClause = e.supersededBy ? `, ${relAlias}.superseded_by = '${esc(e.supersededBy)}'` : '';

    lines.push(`MERGE (${e.source})-[${relAlias}:${e.predicate} {id: '${esc(e.id)}'}]->(${e.target})`);
    lines.push(
      `SET ${relAlias}.valid_from = '${esc(e.validFrom)}', ${relAlias}.ingested_at = '${esc(e.ingestedAt)}', ${relAlias}.author = '${esc(e.author)}', ${relAlias}.evidence = '${esc(e.evidence)}'${untilClause}${invClause}${supClause}`,
    );
  }

  return `${lines.join('\n')}\n`;
}

function buildAndVerifyStore(opts: {
  name: string;
  cypherPath: string;
  rlPath: string;
  expectedNodes: number;
  expectedEdges: number;
  srcId: string;
  dstId: string;
  validAsOf: string;
  knownAsOf: string;
}) {
  const cypher = fs.readFileSync(opts.cypherPath, 'utf8');
  fs.rmSync(opts.rlPath, { force: true });

  const db = Database.open(opts.rlPath);
  const conn = db.connect();
  try {
    conn.query(cypher);
    db.checkpoint();
  } finally {
    conn.close();
    db.close();
  }
  try {
    fs.chmodSync(opts.rlPath, 0o644);
  } catch {
    // Ignore on platforms where POSIX chmod is a no-op
  }

  // Reopen strictly read-only to prove durable on-disk persistence
  const verifyDb = Database.open(opts.rlPath, { readOnly: true });
  const verifyConn = verifyDb.connect();
  try {
    const counts = verifyConn
      .query(
        'MATCH (n) WITH count(n) AS nodes OPTIONAL MATCH ()-[r]->() RETURN nodes, count(r) AS edges',
      )
      .single();
    const nodeCount = Number(counts.nodes);
    const edgeCount = Number(counts.edges);
    if (nodeCount !== opts.expectedNodes || edgeCount !== opts.expectedEdges) {
      throw new Error(
        `${opts.name}: expected ${opts.expectedNodes}N / ${opts.expectedEdges}E, got ${nodeCount}N / ${edgeCount}E`,
      );
    }

    const activeRes = verifyConn
      .query(
        `MATCH (s)-[r]->(t)
         WHERE r.ingested_at <= $known
           AND r.valid_from <= $valid
           AND (r.valid_until IS NULL OR r.valid_until > $valid OR r.invalidated_at > $known)
         RETURN count(r) AS activeCount`,
        { valid: opts.validAsOf, known: opts.knownAsOf },
      )
      .single();

    const pathRes = verifyConn.query(
      `MATCH p = SHORTEST 1 (a {id: $src}) (()-[r WHERE r.ingested_at <= $known AND r.valid_from <= $valid AND (r.valid_until IS NULL OR r.valid_until > $valid OR r.invalidated_at > $known)]->()){1,5} (b {id: $dst})
       RETURN [n IN nodes(p) | n.name] AS chain, [rel IN relationships(p) | type(rel)] AS predicates`,
      { src: opts.srcId, dst: opts.dstId, valid: opts.validAsOf, known: opts.knownAsOf },
    );

    if (pathRes.rows.length === 0) {
      throw new Error(`${opts.name}: expected active SHORTEST 1 causal path from ${opts.srcId} to ${opts.dstId}`);
    }

    const bytes = fs.statSync(opts.rlPath).size;
    console.log(
      JSON.stringify({
        store: path.relative(process.cwd(), opts.rlPath),
        bytes,
        nodes: nodeCount,
        edges: edgeCount,
        activeEdges: Number(activeRes.activeCount),
        shortestPath: pathRes.rows[0].chain,
        predicates: pathRes.rows[0].predicates,
      }),
    );
  } finally {
    verifyConn.close();
    verifyDb.close();
  }
}

interface FullAdrRecord {
  id: string;
  num: string;
  slug: string;
  title: string;
  area: string;
  status: string;
  validFrom: string;
  validUntil: string | null;
  ingestedAt: string;
  invalidatedAt: string | null;
  supersededBy: string[];
  tags: string[];
  references: string[];
}

interface FullAdrSourceFile {
  sourceRepo: string;
  sourcePath: string;
  extractedAt: string;
  adrCount: number;
  supersededCount: number;
  supersedesEdgeCount: number;
  referencesEdgeCount: number;
  adrs: FullAdrRecord[];
}

function buildFullRelateAdrsStore(sourcePath: string, rlPath: string) {
  const source = JSON.parse(fs.readFileSync(sourcePath, 'utf8')) as FullAdrSourceFile;
  fs.rmSync(rlPath, { force: true });

  const adrRows = source.adrs.map((a) => ({
    id: a.id,
    num: a.num,
    slug: a.slug,
    title: a.title,
    area: a.area,
    status: a.status,
    valid_from: a.validFrom,
    valid_until: a.validUntil,
    ingested_at: a.ingestedAt,
    invalidated_at: a.invalidatedAt,
    superseded_by: a.supersededBy.length > 0 ? a.supersededBy.join(',') : null,
    tags_csv: a.tags.join(','),
  }));

  const areaRows = Array.from(new Set(source.adrs.map((a) => a.area).filter(Boolean)))
    .sort()
    .map((name) => ({ name }));

  const tagRows = Array.from(new Set(source.adrs.flatMap((a) => a.tags).filter(Boolean)))
    .sort()
    .map((name) => ({ name }));

  const adrById = new Map(source.adrs.map((a) => [a.id, a]));
  const supersedesRows: Array<{
    newer_id: string;
    older_id: string;
    valid_from: string;
    ingested_at: string;
  }> = [];
  const referencesRows: Array<{ src_id: string; dst_id: string }> = [];
  const inAreaRows: Array<{ adr_id: string; area: string }> = [];
  const taggedRows: Array<{ adr_id: string; tag: string }> = [];

  for (const adr of source.adrs) {
    if (adr.area) {
      inAreaRows.push({ adr_id: adr.id, area: adr.area });
    }
    for (const tag of adr.tags) {
      if (tag) taggedRows.push({ adr_id: adr.id, tag });
    }
    for (const newerId of adr.supersededBy) {
      const newer = adrById.get(newerId);
      if (newer) {
        supersedesRows.push({
          newer_id: newerId,
          older_id: adr.id,
          valid_from: newer.validFrom,
          ingested_at: newer.ingestedAt,
        });
      }
    }
    for (const refId of adr.references) {
      if (adrById.has(refId)) {
        referencesRows.push({ src_id: adr.id, dst_id: refId });
      }
    }
  }

  const db = Database.open(rlPath);
  const conn = db.connect();
  try {
    conn.query('CREATE INDEX adr_id_idx FOR (n:ADR) ON (n.id)');
    conn.query('CREATE INDEX area_name_idx FOR (n:Area) ON (n.name)');
    conn.query('CREATE INDEX tag_name_idx FOR (n:Tag) ON (n.name)');

    conn.begin();
    try {
      conn.query(
        `UNWIND $rows AS row
         CREATE (:ADR {
           id: row.id,
           num: row.num,
           slug: row.slug,
           title: row.title,
           area: row.area,
           status: row.status,
           valid_from: row.valid_from,
           valid_until: row.valid_until,
           ingested_at: row.ingested_at,
           invalidated_at: row.invalidated_at,
           superseded_by: row.superseded_by,
           tags_csv: row.tags_csv
         })`,
        { rows: adrRows },
      );

      conn.query(
        `UNWIND $rows AS row
         CREATE (:Area {name: row.name})`,
        { rows: areaRows },
      );

      conn.query(
        `UNWIND $rows AS row
         CREATE (:Tag {name: row.name})`,
        { rows: tagRows },
      );

      conn.query(
        `UNWIND $rows AS row
         MATCH (newer:ADR {id: row.newer_id}), (older:ADR {id: row.older_id})
         CREATE (newer)-[:SUPERSEDES {valid_from: row.valid_from, ingested_at: row.ingested_at}]->(older)`,
        { rows: supersedesRows },
      );

      conn.query(
        `UNWIND $rows AS row
         MATCH (a:ADR {id: row.src_id}), (b:ADR {id: row.dst_id})
         CREATE (a)-[:REFERENCES]->(b)`,
        { rows: referencesRows },
      );

      conn.query(
        `UNWIND $rows AS row
         MATCH (a:ADR {id: row.adr_id}), (ar:Area {name: row.area})
         CREATE (a)-[:IN_AREA]->(ar)`,
        { rows: inAreaRows },
      );

      conn.query(
        `UNWIND $rows AS row
         MATCH (a:ADR {id: row.adr_id}), (t:Tag {name: row.tag})
         CREATE (a)-[:TAGGED_WITH]->(t)`,
        { rows: taggedRows },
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

  try {
    fs.chmodSync(rlPath, 0o644);
  } catch {
    // Ignore on platforms where POSIX chmod is a no-op
  }

  // Reopen strictly read-only to prove durable persistence and transitive supersession traversal
  const verifyDb = Database.open(rlPath, { readOnly: true });
  const verifyConn = verifyDb.connect();
  try {
    const adrCount = Number(verifyConn.query('MATCH (a:ADR) RETURN count(a) AS c').single().c);
    const areaCount = Number(verifyConn.query('MATCH (a:Area) RETURN count(a) AS c').single().c);
    const tagCount = Number(verifyConn.query('MATCH (t:Tag) RETURN count(t) AS c').single().c);
    const supCount = Number(
      verifyConn.query('MATCH ()-[r:SUPERSEDES]->() RETURN count(r) AS c').single().c,
    );
    const refCount = Number(
      verifyConn.query('MATCH ()-[r:REFERENCES]->() RETURN count(r) AS c').single().c,
    );
    const totalEdges = Number(verifyConn.query('MATCH ()-[r]->() RETURN count(r) AS c').single().c);

    if (adrCount !== source.adrCount) {
      throw new Error(`relate_full_adrs.rl: expected ${source.adrCount} ADRs, got ${adrCount}`);
    }
    if (supCount !== source.supersedesEdgeCount) {
      throw new Error(
        `relate_full_adrs.rl: expected ${source.supersedesEdgeCount} SUPERSEDES edges, got ${supCount}`,
      );
    }
    if (refCount !== source.referencesEdgeCount) {
      throw new Error(
        `relate_full_adrs.rl: expected ${source.referencesEdgeCount} REFERENCES edges, got ${refCount}`,
      );
    }

    // Verify transitive supersession resolution directly in Cypher 25
    const chain0051 = verifyConn.query(
      `MATCH (old:ADR {id: 'ADR-0051'})<-[:SUPERSEDES*1..5]-(curr:ADR)
       WHERE curr.status <> 'superseded'
       RETURN DISTINCT curr.id AS id, curr.title AS title`,
    );
    if (chain0051.rows.length === 0) {
      throw new Error('relate_full_adrs.rl: expected active successor for ADR-0051');
    }

    const bytes = fs.statSync(rlPath).size;
    console.log(
      JSON.stringify({
        store: path.relative(process.cwd(), rlPath),
        bytes,
        adrs: adrCount,
        areas: areaCount,
        tags: tagCount,
        supersedesEdges: supCount,
        referencesEdges: refCount,
        totalEdges,
        sampleTransitiveResolution: {
          retired: 'ADR-0051',
          activeSuccessors: chain0051.rows.map((r) => String(r.id)),
        },
      }),
    );
  } finally {
    verifyConn.close();
    verifyDb.close();
  }
}

function main() {
  const dataDir = path.resolve(process.cwd(), 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  // 1. Export real-world github.com/relatedb/relate ADR + commit history Cypher seed
  const realCypherPath = path.join(dataDir, 'real_repo_history.cypher');
  const realCypher = generateSeedCypher(
    REAL_REPO_SCENARIO_PRESET,
    `fkskyo — Real-World Bi-Temporal ADR & Git History from github.com/relatedb/relate (${REAL_REPO_SCENARIO_PRESET.nodes.length} Nodes / ${REAL_REPO_SCENARIO_PRESET.edges.length} Edges)`,
  );
  fs.writeFileSync(realCypherPath, realCypher, 'utf8');

  // 2. Build & verify persistent data/fkskyo_enterprise.rl
  buildAndVerifyStore({
    name: 'fkskyo_enterprise.rl',
    cypherPath: path.join(dataDir, 'fkskyo_enterprise.cypher'),
    rlPath: path.join(dataDir, 'fkskyo_enterprise.rl'),
    expectedNodes: 60,
    expectedEdges: 96,
    srcId: 'ent_pay_inc',
    dstId: 'ent_pay_rb',
    validAsOf: '2026-12-08',
    knownAsOf: '2026-12-08',
  });

  // 3. Build & verify persistent data/real_repo_history.rl
  buildAndVerifyStore({
    name: 'real_repo_history.rl',
    cypherPath: realCypherPath,
    rlPath: path.join(dataDir, 'real_repo_history.rl'),
    expectedNodes: REAL_REPO_SCENARIO_PRESET.nodes.length,
    expectedEdges: REAL_REPO_SCENARIO_PRESET.edges.length,
    srcId: REAL_REPO_SCENARIO_PRESET.seedNodeIds[0],
    dstId: REAL_REPO_SCENARIO_PRESET.causalTargetNodeId,
    validAsOf: REAL_REPO_SCENARIO_PRESET.defaultValidAsOf,
    knownAsOf: REAL_REPO_SCENARIO_PRESET.defaultKnownAsOf,
  });

  // 4. Build & verify persistent data/relate_full_adrs.rl (all 788 real relatedb/relate ADRs)
  const fullAdrsSourcePath = path.join(dataDir, 'relate_full_adrs_source.json');
  if (fs.existsSync(fullAdrsSourcePath)) {
    buildFullRelateAdrsStore(fullAdrsSourcePath, path.join(dataDir, 'relate_full_adrs.rl'));
  }
}

main();
