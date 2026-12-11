import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { test } from 'node:test';
import { Database } from '@relate/relate';
import {
  compileAgentContext,
  evaluateEdgesBiTemporal,
  ingestFactEpisode,
} from './fkskyoEngine';
import { ingestGitOrAdrHistory, parseGitOrAdrText } from './gitAdrImporter';
import {
  buildSeedCypherForWasm,
  initRelateWasmSync,
  queryActiveEdgeIdsFromRelate,
  syncGraphToRelate,
} from './relateWasm';
import {
  appendFactToRlFile,
  getFullRelateAdrLineage,
  openRelateDatabaseSafely,
  RelateStoreLockError,
  runTransactionalWhatIfOnRl,
  SAFE_PREDICATE_RE,
  saveGraphToRlFile,
  searchFullRelateAdrs,
  simulateAdrSupersessionOnFullRl,
} from './relateNativeStore';
import type { TemporalEdge, TemporalNode } from '../data/fkskyoScenarios';

const FULL_RELATE_ADRS_RL_PATH = path.resolve(process.cwd(), 'data/relate_full_adrs.rl');
const wasmPath = path.resolve(process.cwd(), 'node_modules/@relate/relate-wasm/relate_bg.wasm');
const wasmBytes = fs.readFileSync(wasmPath);

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// ============================================================================
// LAYER 1: CLEAN-ROOM EDGE-CASE UNIT TESTS
// ============================================================================

test('Layer 1a: cyclic and self-referential :SUPERSEDES edges terminate without infinite recursion', () => {
  // 1) Importer drops self-referential Supersedes: ADR-0001
  const selfLoopInput = `
### ADR-0001: Self Loop Check
Date: 2026-10-01
Status: Superseded
Supersedes: ADR-0001
Context: Self-referential ADR header must not create a self-loop edge.
`;
  const parsed = parseGitOrAdrText(selfLoopInput, '2026-10-01');
  const selfSupersedeFacts = parsed.facts.filter((f) => f.predicate === 'SUPERSEDES_ADR');
  assert.equal(selfSupersedeFacts.length, 0, 'parseGitOrAdrText must block self-referential SUPERSEDES_ADR');

  const imported = ingestGitOrAdrHistory([], [], selfLoopInput, '2026-10-01');
  assert.equal(
    imported.edges.filter((e) => e.source === e.target).length,
    0,
    'ingestGitOrAdrHistory must never produce self-referential edges',
  );

  // 2) Native @relate/relate temp .rl store with a 2-node cycle (ADR-0001 <-> ADR-0002) and self-loop (ADR-0003 -> ADR-0003)
  const tmpDir = makeTempDir('fkskyo-qa-cycle-');
  const tmpRl = path.join(tmpDir, 'cyclic.rl');
  try {
    const db = Database.open(tmpRl);
    try {
      const conn = db.connect();
      conn.query(`
        CREATE (a1:ADR {id: 'ADR-0001', title: 'Cycle Alpha', status: 'superseded', valid_from: '2026-09-01', valid_until: '2026-09-10', area: 'wasm'})
        CREATE (a2:ADR {id: 'ADR-0002', title: 'Cycle Beta', status: 'superseded', valid_from: '2026-09-10', valid_until: '2026-09-15', area: 'wasm'})
        CREATE (a3:ADR {id: 'ADR-0003', title: 'Self Loop Gamma', status: 'accepted', valid_from: '2026-09-20', area: 'wasm'})
        CREATE (a2)-[:SUPERSEDES]->(a1)
        CREATE (a1)-[:SUPERSEDES]->(a2)
        CREATE (a3)-[:SUPERSEDES]->(a3)
      `);

      // Execute the exact bounded :SUPERSEDES*1..6 cycle-guarded query used by relateNativeStore
      const t0 = performance.now();
      const cycleReps = conn.query(
        `MATCH (old:ADR {id: $id})<-[:SUPERSEDES*1..6]-(curr:ADR)
         WHERE curr.id <> old.id
           AND curr.valid_from <= $valid
           AND (curr.valid_until IS NULL OR curr.valid_until > $valid)
         RETURN DISTINCT curr.id AS id`,
        { id: 'ADR-0001', valid: '2026-12-10' },
      ).rows;
      const elapsedMs = performance.now() - t0;

      assert.ok(elapsedMs < 2000, `Cyclic :SUPERSEDES*1..6 query must terminate quickly (${elapsedMs}ms)`);
      assert.equal(cycleReps.length, 0, 'Closed 2-node superseded cycle must not falsely emit active replacements');

      const selfLineage = conn.query(
        `MATCH (a:ADR {id: $id})<-[:SUPERSEDES*1..6]-(curr:ADR)
         WHERE curr.id <> a.id
         RETURN DISTINCT curr.id AS id`,
        { id: 'ADR-0003' },
      ).rows;
      assert.equal(selfLineage.length, 0, 'Self-loop guard curr.id <> a.id must exclude self-reference');
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 3) Cyclic graph in Directed PPR compiler terminates cleanly
  const cycNodes: TemporalNode[] = [
    { id: 'n1', label: 'Service', name: 'AlphaSvc', summary: 'Alpha', keywords: ['alpha'], x: 0, y: 0 },
    { id: 'n2', label: 'Policy', name: 'BetaPol', summary: 'Beta', keywords: ['beta'], x: 100, y: 0 },
  ];
  const cycEdges: TemporalEdge[] = [
    { id: 'e1', source: 'n1', target: 'n2', predicate: 'SUPERSEDES', validFrom: '2026-09-01', validUntil: null, ingestedAt: '2026-09-01', author: 'qa', evidence: 'e1' },
    { id: 'e2', source: 'n2', target: 'n1', predicate: 'SUPERSEDES', validFrom: '2026-09-02', validUntil: null, ingestedAt: '2026-09-02', author: 'qa', evidence: 'e2' },
    { id: 'e3', source: 'n1', target: 'n1', predicate: 'SUPERSEDES', validFrom: '2026-09-03', validUntil: null, ingestedAt: '2026-09-03', author: 'qa', evidence: 'e3' },
  ];
  const compiled = compileAgentContext({
    nodes: cycNodes,
    edges: cycEdges,
    fallbackSeedIds: ['n1'],
    taskQuery: 'AlphaSvc BetaPol',
    validAsOf: '2026-12-10',
    knownAsOf: '2026-12-10',
    tokenBudget: 165,
  });
  assert.ok(compiled.packedFacts.length > 0, 'PPR on cyclic graph must converge cleanly');
});

test('Layer 1b: missing/malformed timestamps fail-closed and exact boundary dates [validFrom, validUntil) hold in TS & Relate WASM', async () => {
  const nodes: TemporalNode[] = [
    { id: 'svc', label: 'Service', name: 'Gateway', summary: 'API', keywords: ['gateway'], x: 0, y: 0 },
    { id: 'p1', label: 'Policy', name: 'PolicyV1', summary: 'Old', keywords: ['policy'], x: 100, y: 0 },
    { id: 'p2', label: 'Policy', name: 'PolicyV2', summary: 'New', keywords: ['policy'], x: 200, y: 0 },
  ];

  const edges: TemporalEdge[] = [
    // Valid half-open interval [2026-10-01, 2026-10-15)
    {
      id: 'e_valid',
      source: 'svc',
      target: 'p1',
      predicate: 'GOVERNED_BY',
      validFrom: '2026-10-01',
      validUntil: '2026-10-15',
      ingestedAt: '2026-10-01',
      author: 'qa',
      evidence: 'v1 active Oct 1..14',
      supersededBy: 'e_v2',
    },
    {
      id: 'e_v2',
      source: 'svc',
      target: 'p2',
      predicate: 'GOVERNED_BY',
      validFrom: '2026-10-15',
      validUntil: null,
      ingestedAt: '2026-10-15',
      author: 'qa',
      evidence: 'v2 active from Oct 15',
    },
    // Malformed timestamps: must fail closed
    {
      id: 'e_missing_from',
      source: 'svc',
      target: 'p1',
      predicate: 'GOVERNED_BY',
      validFrom: '',
      validUntil: null,
      ingestedAt: '2026-10-01',
      author: 'qa',
      evidence: 'missing validFrom',
    },
    {
      id: 'e_bad_from',
      source: 'svc',
      target: 'p1',
      predicate: 'GOVERNED_BY',
      validFrom: '2026-02-30',
      validUntil: null,
      ingestedAt: '2026-10-01',
      author: 'qa',
      evidence: 'impossible calendar date',
    },
    {
      id: 'e_bad_until',
      source: 'svc',
      target: 'p1',
      predicate: 'GOVERNED_BY',
      validFrom: '2026-10-01',
      validUntil: 'not-a-date',
      ingestedAt: '2026-10-01',
      author: 'qa',
      evidence: 'malformed validUntil',
    },
    {
      id: 'e_inverted',
      source: 'svc',
      target: 'p1',
      predicate: 'GOVERNED_BY',
      validFrom: '2026-10-20',
      validUntil: '2026-10-05',
      ingestedAt: '2026-10-01',
      author: 'qa',
      evidence: 'inverted interval',
    },
  ];

  // Exact start boundary: valid_at === valid_from ('2026-10-01')
  const atStart = evaluateEdgesBiTemporal(edges, '2026-10-01', '2026-10-01');
  const byIdStart = new Map(atStart.map((e) => [e.id, e.temporalState]));
  assert.equal(byIdStart.get('e_valid'), 'active', 'valid_at === valid_from MUST be active');
  assert.equal(byIdStart.get('e_v2'), 'unrecorded');
  assert.equal(byIdStart.get('e_missing_from'), 'unrecorded', 'missing validFrom must fail closed');
  assert.equal(byIdStart.get('e_bad_from'), 'unrecorded', 'impossible calendar date 2026-02-30 must fail closed');
  assert.equal(byIdStart.get('e_bad_until'), 'superseded', 'malformed validUntil must fail closed');
  assert.equal(byIdStart.get('e_inverted'), 'superseded', 'inverted interval must fail closed');

  // Exact end boundary: valid_at === valid_until ('2026-10-15')
  const atEnd = evaluateEdgesBiTemporal(edges, '2026-10-15', '2026-10-15');
  const byIdEnd = new Map(atEnd.map((e) => [e.id, e.temporalState]));
  assert.equal(byIdEnd.get('e_valid'), 'superseded', 'valid_at === valid_until MUST be superseded (half-open)');
  assert.equal(byIdEnd.get('e_v2'), 'active', 'successor valid_at === valid_from MUST be active');

  // Malformed query date fails closed completely
  const badQuery = evaluateEdgesBiTemporal(edges, '2026-02-30', '2026-10-15');
  assert.ok(badQuery.every((e) => e.temporalState === 'unrecorded'), 'malformed query date must yield 0 active edges');

  // Verify exact same boundary semantics inside live @relate/relate-wasm
  initRelateWasmSync(wasmBytes);
  const validOnlyEdges = edges.slice(0, 2);
  const syncRes = await syncGraphToRelate(nodes, validOnlyEdges);
  assert.equal(syncRes.ok, true);

  const wasmAtStart = await queryActiveEdgeIdsFromRelate('2026-10-01', '2026-10-01');
  assert.deepEqual(wasmAtStart?.edgeIds, ['e_valid'], 'Relate WASM: valid_at === valid_from must be active');

  const wasmAtEnd = await queryActiveEdgeIdsFromRelate('2026-10-15', '2026-10-15');
  assert.deepEqual(wasmAtEnd?.edgeIds, ['e_v2'], 'Relate WASM: valid_at === valid_until must be excluded');

  // Importer fallback on malformed calendar date
  const badDateAdr = parseGitOrAdrText(
    `### ADR-0099: Bad Date Test\nDate: 2026-02-30\nStatus: Accepted\nContext: Should fall back cleanly.\n`,
    '2026-11-01',
  );
  assert.equal(badDateAdr.facts[0]?.validFrom, '2026-11-01', 'Importer must reject impossible calendar date 2026-02-30');
});

test('Layer 1c: Cypher injection via malicious predicates, titles, and tags is blocked or safely parameterized', async () => {
  const maliciousPred = 'USES_CACHE]->(x) MATCH (n) DETACH DELETE n //';
  assert.equal(SAFE_PREDICATE_RE.test(maliciousPred), false);

  const baseNodes: TemporalNode[] = [
    {
      id: 'n_safe',
      label: 'Service',
      name: "Normal' }) MATCH (n) DETACH DELETE n //",
      summary: "Malicious title '; DROP TABLE; MATCH (x) DETACH DELETE x //",
      keywords: ["tag' OR 1=1 //", '"); MATCH (n) DETACH DELETE n //'],
      x: 10,
      y: 20,
    },
    {
      id: 'n_target',
      label: 'Policy',
      name: 'SafePolicy',
      summary: 'Survivor node',
      keywords: ['safe'],
      x: 100,
      y: 20,
    },
  ];
  const baseEdges: TemporalEdge[] = [
    {
      id: 'e_safe',
      source: 'n_safe',
      target: 'n_target',
      predicate: 'GOVERNED_BY',
      validFrom: '2026-10-01',
      validUntil: null,
      ingestedAt: '2026-10-01',
      author: "evil' }) DETACH DELETE n //",
      evidence: "evidence' RETURN 1 //",
    },
  ];

  // 1) ingestFactEpisode rejects Cypher metacharacters in predicate
  const injIngest = ingestFactEpisode(baseNodes, baseEdges, {
    sourceId: 'n_safe',
    predicate: maliciousPred,
    targetName: 'Injected',
    targetKind: 'Policy',
    validFrom: '2026-10-05',
    ingestedAt: '2026-10-05',
    author: 'attacker',
    evidence: 'injection attempt',
  });
  assert.equal(injIngest.ok, false, 'ingestFactEpisode must reject Cypher injection predicates');
  assert.match(injIngest.error ?? '', /disallowed characters|UPPER_SNAKE_CASE/i);

  // 2) buildSeedCypherForWasm & syncGraphToRelate reject malicious predicate
  assert.throws(
    () =>
      buildSeedCypherForWasm(baseNodes, [
        { ...baseEdges[0], predicate: maliciousPred },
      ]),
    /Invalid Cypher relationship type/i,
  );

  initRelateWasmSync(wasmBytes);
  const wasmBadPred = await syncGraphToRelate(baseNodes, [
    { ...baseEdges[0], predicate: maliciousPred },
  ]);
  assert.equal(wasmBadPred.ok, false, 'syncGraphToRelate must reject malicious predicate');

  // 3) Parameterized $rows stores malicious titles/tags/evidence literally in BOTH Relate WASM and native @relate/relate
  const wasmSafe = await syncGraphToRelate(baseNodes, baseEdges);
  assert.equal(wasmSafe.ok, true);
  assert.equal(wasmSafe.nodesCreated, 2, 'Parameterized $rows in WASM must keep all 2 nodes intact');

  const tmpDir = makeTempDir('fkskyo-qa-inj-');
  const tmpRl = path.join(tmpDir, 'inj.rl');
  try {
    // Reject malicious predicate on native saveGraphToRlFile
    assert.throws(
      () =>
        saveGraphToRlFile(tmpRl, 'injection-test', baseNodes, [
          { ...baseEdges[0], predicate: maliciousPred },
        ]),
      /Invalid Cypher relationship type/i,
    );

    // Reject malicious predicate on runTransactionalWhatIfOnRl
    assert.throws(
      () =>
        runTransactionalWhatIfOnRl({
          nodes: baseNodes,
          edges: baseEdges,
          sourceId: 'n_safe',
          predicate: maliciousPred,
          targetName: 'InjectedTarget',
          targetKind: 'Policy',
          validFrom: '2026-10-05',
          ingestedAt: '2026-10-05',
          validAsOf: '2026-10-05',
          knownAsOf: '2026-10-05',
        }),
      /Invalid Cypher relationship type/i,
    );

    // Save malicious titles/tags/evidence via parameterized $rows and verify literal preservation
    saveGraphToRlFile(tmpRl, 'injection-test', baseNodes, baseEdges);

    const db = Database.open(tmpRl, { readOnly: true });
    try {
      const res = db.connect().query(`MATCH (n:Service {id: 'n_safe'}) RETURN n.name AS name, n.summary AS summary`);
      assert.equal(res.rows.length, 1);
      assert.equal(res.rows[0].name, baseNodes[0].name, 'Malicious node name must be stored verbatim via $rows');
      assert.equal(res.rows[0].summary, baseNodes[0].summary, 'Malicious summary must be stored verbatim via $rows');
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Layer 1d: negative-control queries (unknown ADR IDs & pre-epoch dates) abstain cleanly', () => {
  // Unknown ADR ID
  const unknownLineage = getFullRelateAdrLineage('ADR-9999');
  assert.equal(unknownLineage, null, 'Unknown ADR-9999 lineage must return null');

  const unknownSearch = searchFullRelateAdrs({
    query: 'ADR-9999 nonexistent quantum teleportation cache',
    validAsOf: '2026-12-10',
  });
  assert.equal(unknownSearch.fkskyoResults.length, 0, 'Unknown ADR query must abstain with 0 results');

  // Date before earliest ADR (earliest ADR in relatedb/relate is 2026-08-26)
  const preEpoch = searchFullRelateAdrs({
    query: 'WASM OPFS VFS Parquet snapshots',
    validAsOf: '2020-01-01',
  });
  assert.equal(preEpoch.fkskyoResults.length, 0, 'Date before earliest ADR must return 0 active ADRs');
  assert.equal(preEpoch.bm25Results.length, 0, 'BM25 pool at 2020-01-01 must also be empty');

  // Invalid calendar date throws crisp validation error instead of silently leaking
  assert.throws(
    () => searchFullRelateAdrs({ query: 'WASM', validAsOf: '2026-02-30' }),
    /Invalid validAsOf date/i,
  );
});

// ============================================================================
// LAYER 2: ACID TRANSACTION & PERSISTENCE INTEGRITY (NATIVE @relate/relate)
// ============================================================================

test('Layer 2a: ACID ROLLBACK leaves data/relate_full_adrs.rl SHA-256 and exact node/edge counts untouched', () => {
  const hashBefore = sha256File(FULL_RELATE_ADRS_RL_PATH);
  const readCounts = () => {
    const db = Database.open(FULL_RELATE_ADRS_RL_PATH, { readOnly: true });
    try {
      const conn = db.connect();
      const n = Number(conn.query('MATCH (n) RETURN count(n) AS c').rows[0]?.c ?? 0);
      const e = Number(conn.query('MATCH ()-[r]->() RETURN count(r) AS c').rows[0]?.c ?? 0);
      return { n, e };
    } finally {
      db.close();
    }
  };
  const before = readCounts();
  assert.equal(before.n, 893, 'Expected 893 nodes in data/relate_full_adrs.rl');
  assert.equal(before.e, 4899, 'Expected 4899 edges in data/relate_full_adrs.rl');

  const sim = simulateAdrSupersessionOnFullRl('ADR-0555', 'Proposed ADR-9999 Hostile QA Check', '2026-12-10');
  assert.equal(sim.rolledBackCleanly, true);
  assert.equal(sim.beforeEdgeCount, before.e);
  assert.equal(sim.inTxEdgeCount, before.e + 1);
  assert.equal(sim.afterRollbackEdgeCount, before.e);
  assert.equal(sim.storeSha256Before, hashBefore);
  assert.equal(sim.storeSha256After, hashBefore);
  assert.equal(sim.storeUntouched, true);

  const after = readCounts();
  const hashAfter = sha256File(FULL_RELATE_ADRS_RL_PATH);
  assert.equal(after.n, before.n, 'Node count in data/relate_full_adrs.rl must be identical after ROLLBACK');
  assert.equal(after.e, before.e, 'Edge count in data/relate_full_adrs.rl must be identical after ROLLBACK');
  assert.equal(hashAfter, hashBefore, 'Exact SHA-256 of data/relate_full_adrs.rl must be unchanged after ROLLBACK');
});

test('Layer 2b: cross-process persistence (ingest-repo -> separate read-only Node process verification)', () => {
  const tmpDir = makeTempDir('fkskyo-qa-xproc-');
  const fixtureDir = path.join(tmpDir, 'adrs');
  const outRl = path.join(tmpDir, 'repo_persisted.rl');
  fs.mkdirSync(fixtureDir, { recursive: true });

  fs.writeFileSync(
    path.join(fixtureDir, '0001-memory-cache.md'),
    `# ADR-0001: In-Memory Ephemeral Cache\n\nDate: 2026-08-01\nStatus: Superseded\nService: CacheCore\nPredicate: USES_CACHE\nDecision: InMemoryEphemeralCache\n\nInitial cache design using ephemeral RAM.\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(fixtureDir, '0002-disk-lru.md'),
    `# ADR-0002: Disk-Backed LRU Cache\n\nDate: 2026-09-01\nStatus: Superseded\nSupersedes: ADR-0001\nService: CacheCore\nPredicate: USES_CACHE\nDecision: DiskBackedLruCache\n\nReplaces ADR-0001 with disk-backed LRU.\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(fixtureDir, '0003-opfs-sync-pool.md'),
    `# ADR-0003: OPFS Sync Access Pool\n\nDate: 2026-10-15\nStatus: Accepted\nSupersedes: ADR-0002\nService: CacheCore\nPredicate: USES_CACHE\nDecision: OpfsSyncAccessPool\n\nReplaces ADR-0002 with zero-copy OPFS pool.\n`,
    'utf8',
  );

  try {
    // Process 1: ingest-repo CLI writes native .rl store and exits
    const cliStdout = execFileSync(
      'npx',
      ['tsx', 'scripts/fkskyo-cli.ts', 'ingest-repo', fixtureDir, '--out', outRl],
      { cwd: process.cwd(), encoding: 'utf8', timeout: 30_000 },
    );
    assert.ok(fs.existsSync(outRl), `ingest-repo must create persistent .rl file. stdout: ${cliStdout}`);

    // Process 2: completely separate Node process opens .rl read-only and checks nodes, chain, and bi-temporal dates
    const verifyScript = `
      import { Database } from '@relate/relate';
      const db = Database.open(process.argv[1], { readOnly: true });
      try {
        const conn = db.connect();
        const nodes = conn.query('MATCH (n) WHERE NOT n:FkskyoMeta RETURN n.id AS id, n.name AS name ORDER BY n.id').rows;
        const supersessions = conn.query('MATCH (s)-[r:SUPERSEDES_ADR]->(t) RETURN s.name AS src, t.name AS dst, r.valid_from AS vf ORDER BY r.valid_from').rows;
        const activeAtSept15 = conn.query("MATCH (s)-[r:USES_CACHE]->(t) WHERE r.valid_from <= '2026-09-15' AND (r.valid_until IS NULL OR r.valid_until > '2026-09-15') RETURN t.name AS dst").rows;
        const activeAtNov01 = conn.query("MATCH (s)-[r:USES_CACHE]->(t) WHERE r.valid_from <= '2026-11-01' AND (r.valid_until IS NULL OR r.valid_until > '2026-11-01') RETURN t.name AS dst").rows;
        console.log(JSON.stringify({ nodes, supersessions, activeAtSept15, activeAtNov01 }));
      } finally {
        db.close();
      }
    `;
    const childOut = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', verifyScript, outRl],
      { cwd: process.cwd(), encoding: 'utf8', timeout: 20_000 },
    );
    const verified = JSON.parse(childOut.trim()) as {
      nodes: Array<{ id: string; name: string }>;
      supersessions: Array<{ src: string; dst: string; vf: string }>;
      activeAtSept15: Array<{ dst: string }>;
      activeAtNov01: Array<{ dst: string }>;
    };

    assert.ok(verified.nodes.length >= 4, `Expected >= 4 nodes across processes, got ${verified.nodes.length}`);
    assert.equal(verified.supersessions.length, 2, 'Expected 2 SUPERSEDES_ADR links across 3-ADR chain');
    assert.deepEqual(
      verified.activeAtSept15.map((r) => r.dst),
      ['DiskBackedLruCache'],
      'As of 2026-09-15, ONLY DiskBackedLruCache must be active',
    );
    assert.deepEqual(
      verified.activeAtNov01.map((r) => r.dst),
      ['OpfsSyncAccessPool'],
      'As of 2026-11-01, ONLY OpfsSyncAccessPool must be active',
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Layer 2c: concurrent-lock contention raises clear RelateStoreLockError instead of unhandled crash', () => {
  const tmpDir = makeTempDir('fkskyo-qa-lock-');
  const tmpRl = path.join(tmpDir, 'locked.rl');

  const n1: TemporalNode = { id: 'a', label: 'Service', name: 'SvcA', summary: 'A', keywords: ['a'], x: 0, y: 0 };
  const n2: TemporalNode = { id: 'b', label: 'Policy', name: 'PolB', summary: 'B', keywords: ['b'], x: 100, y: 0 };
  const n3: TemporalNode = { id: 'c', label: 'Policy', name: 'PolC', summary: 'C', keywords: ['c'], x: 200, y: 0 };
  const e1: TemporalEdge = {
    id: 'e1',
    source: 'a',
    target: 'b',
    predicate: 'GOVERNED_BY',
    validFrom: '2026-10-01',
    validUntil: null,
    ingestedAt: '2026-10-01',
    author: 'qa',
    evidence: 'initial',
  };
  const e2: TemporalEdge = {
    id: 'e2',
    source: 'a',
    target: 'c',
    predicate: 'GOVERNED_BY',
    validFrom: '2026-10-05',
    validUntil: null,
    ingestedAt: '2026-10-05',
    author: 'qa',
    evidence: 'contended write',
  };

  try {
    saveGraphToRlFile(tmpRl, 'lock-test', [n1, n2], [e1]);
    const writerLock = Database.open(tmpRl);
    try {
      assert.throws(
        () => openRelateDatabaseSafely(tmpRl),
        (err: unknown) =>
          err instanceof RelateStoreLockError &&
          /locked by another active writer/i.test(err.message),
        'openRelateDatabaseSafely must throw actionable RelateStoreLockError on lock contention',
      );

      assert.throws(
        () =>
          appendFactToRlFile(tmpRl, {
            scenarioId: 'lock-test',
            allNodesForInit: [n1, n2, n3],
            allEdgesForInit: [e1, e2],
            targetNode: n3,
            newEdge: e2,
            supersededEdgeIds: ['e1'],
          }),
        (err: unknown) => err instanceof RelateStoreLockError,
        'appendFactToRlFile must surface RelateStoreLockError cleanly when store is locked',
      );
    } finally {
      writerLock.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// LAYER 3: STDIO MCP SERVER PROTOCOL AUDIT (scripts/fkskyo-mcp.ts)
// ============================================================================

test('Layer 3: stdio MCP server JSON-RPC 2.0 audit across all 7 tools + error envelopes + clean stdout', async () => {
  const child = spawn('npx', ['tsx', 'scripts/fkskyo-mcp.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, FKSKYO_SCENARIO: 'real-git-history' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let rawStdout = '';
  let rawStderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    rawStdout += chunk;
  });
  child.stderr.on('data', (chunk: string) => {
    rawStderr += chunk;
  });

  const requests: string[] = [
    // 1. initialize
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    // 2. tools/list
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    // 3..9. Valid calls for ALL 7 tools
    JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'compile_bitemporal_context',
        arguments: {
          task_query: 'Which WASM storage ADR currently governs RelateWasmEngine?',
          valid_as_of: '2026-12-10',
          known_as_of: '2026-12-10',
          token_budget: 165,
        },
      },
    }),
    JSON.stringify({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'shortest_causal_path',
        arguments: {
          src_id: 'rel_inc',
          dst_id: 'rel_adr843',
          valid_as_of: '2026-12-10',
          known_as_of: '2026-12-10',
        },
      },
    }),
    JSON.stringify({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'counterfactual_truth_flip_diff',
        arguments: {
          valid_as_of: '2026-10-05',
          earlier_known: '2026-10-05',
          later_known: '2026-12-10',
        },
      },
    }),
    JSON.stringify({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'prove_minimal_causal_witness',
        arguments: {
          src_id: 'rel_inc',
          dst_id: 'rel_adr843',
          valid_as_of: '2026-12-10',
          known_as_of: '2026-12-10',
        },
      },
    }),
    JSON.stringify({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'simulate_what_if_supersession',
        arguments: {
          source_id: 'rel_wasm',
          predicate: 'GOVERNED_BY',
          target_name: 'ADR0999_ZeroCopyPool',
          target_kind: 'Policy',
          valid_from: '2026-12-10',
        },
      },
    }),
    JSON.stringify({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: {
        name: 'ingest_fact_with_supersession',
        arguments: {
          source_id: 'rel_wasm',
          predicate: 'GOVERNED_BY',
          target_name: 'ADR0900_SharedOpfsPool',
          target_kind: 'Policy',
          valid_from: '2026-12-10',
          ingested_at: '2026-12-10',
          evidence: 'Hostile QA supersession check',
        },
      },
    }),
    JSON.stringify({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: {
        name: 'import_git_adr_history',
        arguments: {
          raw_text:
            '### ADR-0901: Strict Audit Mode\nDate: 2026-12-10\nStatus: Accepted\nContext: Enforce strict audit checks.\n',
          default_date: '2026-12-10',
        },
      },
    }),
    // 10. Malformed JSON -> -32700
    '{malformed json payload',
    // 11. Valid JSON but invalid JSON-RPC request -> -32600
    JSON.stringify({ hello: 'not-json-rpc' }),
    // 12. Unknown tool -> -32601
    JSON.stringify({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'unknown_tool_xyz', arguments: {} },
    }),
    // 13. Invalid params (missing task_query) -> -32602
    JSON.stringify({
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: { name: 'compile_bitemporal_context', arguments: { task_query: '' } },
    }),
    // 14. Invalid params (impossible calendar date 2026-02-30) -> -32602
    JSON.stringify({
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: {
        name: 'compile_bitemporal_context',
        arguments: { task_query: 'check', valid_as_of: '2026-02-30' },
      },
    }),
    // 15. Invalid params (malicious predicate injection on simulate_what_if_supersession) -> -32602
    JSON.stringify({
      jsonrpc: '2.0',
      id: 15,
      method: 'tools/call',
      params: {
        name: 'simulate_what_if_supersession',
        arguments: {
          source_id: 'rel_wasm',
          predicate: 'EVIL]->(x) DETACH DELETE x //',
          target_name: 'BadNode',
        },
      },
    }),
    // 16. Invalid params (missing raw_text on import_git_adr_history) -> -32602
    JSON.stringify({
      jsonrpc: '2.0',
      id: 16,
      method: 'tools/call',
      params: { name: 'import_git_adr_history', arguments: { raw_text: '   ' } },
    }),
  ];

  const exitCode: number = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('MCP stdio server timed out after 30s'));
    }, 30_000);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve(code ?? -1);
    });

    child.stdin.write(requests.join('\n') + '\n');
    child.stdin.end();
  });

  assert.equal(exitCode, 0, `MCP stdio process exited with ${exitCode}. stderr: ${rawStderr}`);

  const lines = rawStdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  assert.equal(
    lines.length,
    requests.length,
    `Expected exactly ${requests.length} JSON-RPC lines on stdout (zero pollution), got ${lines.length}`,
  );

  const parsed = lines.map((line, idx) => {
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      assert.fail(`Stdout line ${idx + 1} is non-JSON pollution: ${line}`);
    }
    assert.equal(obj.jsonrpc, '2.0', `Line ${idx + 1} must include jsonrpc: "2.0"`);
    return obj;
  });

  // Verify initialize
  assert.equal(parsed[0].id, 1);
  assert.ok((parsed[0].result as Record<string, unknown>)?.protocolVersion);

  // Verify tools/list returns all 7 tools
  assert.equal(parsed[1].id, 2);
  const tools = ((parsed[1].result as Record<string, unknown>)?.tools as Array<{ name: string }>) ?? [];
  assert.equal(tools.length, 7, 'MCP server must advertise exactly 7 tools');

  // Verify all 7 tool calls succeeded cleanly
  for (let i = 2; i <= 8; i += 1) {
    assert.equal(
      parsed[i].error,
      undefined,
      `Tool call id=${i + 1} returned unexpected error: ${JSON.stringify(parsed[i].error)}`,
    );
    const content = ((parsed[i].result as Record<string, unknown>)?.content as Array<{ text: string }>) ?? [];
    assert.ok(content.length > 0 && content[0].text.length > 2, `Tool call id=${i + 1} must return non-empty content`);
  }

  // Verify ACID rollback flag on tool call 7 (simulate_what_if_supersession)
  const simPayload = JSON.parse(
    (((parsed[6].result as Record<string, unknown>).content as Array<{ text: string }>)[0].text),
  ) as { rolledBackCleanly: boolean };
  assert.equal(simPayload.rolledBackCleanly, true, 'MCP simulate_what_if_supersession must verify ACID ROLLBACK');

  // Verify error envelopes
  assert.equal((parsed[9].error as { code: number })?.code, -32700, 'Malformed JSON must return -32700');
  assert.equal((parsed[10].error as { code: number })?.code, -32600, 'Non-RPC JSON object must return -32600');
  assert.equal((parsed[11].error as { code: number })?.code, -32601, 'Unknown tool must return -32601');
  assert.equal((parsed[12].error as { code: number })?.code, -32602, 'Empty task_query must return -32602');
  assert.equal((parsed[13].error as { code: number })?.code, -32602, 'Bad calendar date must return -32602');
  assert.equal((parsed[14].error as { code: number })?.code, -32602, 'Malicious predicate must return -32602');
  assert.equal((parsed[15].error as { code: number })?.code, -32602, 'Empty raw_text must return -32602');
});
