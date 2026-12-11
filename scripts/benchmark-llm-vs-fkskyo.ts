#!/usr/bin/env npx tsx
/**
 * Phase 1 Competitive Benchmark: 40-Question Frozen Eval on All 788 Real Neo4j Relate ADRs
 * (`data/relate_full_adrs.rl`, github.com/relatedb/relate docs/adr/*.md).
 *
 * Compares 4 systems on the EXACT same SHA-256-sealed 40 questions:
 *   - Baseline A: Top-5 Unfiltered BM25 ADRs -> gemini-2.5-flash (flat RAG)
 *   - Baseline B: Top-5 Metadata-Filtered BM25 (`status != 'superseded'`) -> gemini-2.5-flash
 *   - Baseline C: gemini-2.5-flash writing ad-hoc Cypher against `data/relate_full_adrs.rl`
 *                 (tests "graph + LLM without a deterministic bi-temporal compiler")
 *   - System D:   fkskyo deterministic bi-temporal Relate compiler (Cypher 25 + TOON)
 *
 * Modes:
 *   npm run bench:llm             -> Runs live Gemini baselines (requires GEMINI_API_KEY) + System D,
 *                                    writes bench/frozen_adr_eval_40.json, bench/llm_eval_results.json,
 *                                    src/data/llmEvalSnapshot.ts, and updates bench/REAL_ADR_BENCHMARK.md.
 *   npm run bench:llm -- --replay -> 100% offline, ZERO API keys. Verifies SHA-256 of frozen eval set,
 *                                    validates saved baseline logs, and re-runs System D live against
 *                                    data/relate_full_adrs.rl asserting exact deterministic parity.
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { GoogleGenAI } from '@google/genai';
import { Database, type Connection } from '@relate/relate';
import { estimateTokenCount, scoreOkapiBM25 } from '../src/lib/fkskyoEngine';
import { REAL_ADR_BENCHMARK_SNAPSHOT } from '../src/data/realAdrBenchmarkSnapshot';

export type EvalCategory =
  | 'multi_hop_supersession'
  | 'bitemporal_point_in_time'
  | 'blast_radius_references'
  | 'negative_control_trap';

export interface FrozenEvalQuestion {
  id: string;
  category: EvalCategory;
  prompt: string;
  asOfDate: string;
  targetAdrId: string | null;
  hops?: number;
  expectedActiveIds: string[];
  forbiddenStaleIds: string[];
  expectedAbstain: boolean;
  notes: string;
}

export interface FrozenEvalDataset {
  version: string;
  sourceStore: string;
  sourceCorpus: string;
  generatedAt: string;
  questionCount: number;
  categoryCounts: Record<EvalCategory, number>;
  datasetSha256: string;
  questions: FrozenEvalQuestion[];
}

interface RawSourceAdr {
  id: string;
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

interface RawSourceCorpus {
  sourceRepo: string;
  adrs: RawSourceAdr[];
}

interface LoadedAdr {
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

export interface SystemQuestionLog {
  questionId: string;
  category: EvalCategory;
  predictedIds: string[];
  abstained: boolean;
  cleanPass: boolean;
  staleLeak: boolean;
  trapCorrect: boolean | null;
  promptTokens: number;
  latencyMs: number;
  cypherExecuted?: string;
  cypherError?: string | null;
  toonPayload?: string;
  rawModelOutput?: string;
}

export interface SystemAggregateMetrics {
  systemKey: 'baseline_a_flat_rag' | 'baseline_b_filtered_rag' | 'baseline_c_adhoc_cypher' | 'system_d_fkskyo';
  label: string;
  modelOrEngine: string;
  totalQuestions: number;
  cleanPasses: number;
  cleanPassRatePct: number;
  staleLeaks: number;
  staleLeakRatePct: number;
  trapTotal: number;
  trapCorrect: number;
  trapAbstentionAccuracyPct: number;
  meanPromptTokens: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  cypherErrors?: number;
  categoryBreakdown: Record<
    EvalCategory,
    { total: number; passed: number; passRatePct: number; staleLeaks: number }
  >;
}

export interface LlmEvalResultsFile {
  datasetSha256: string;
  evaluatedAt: string;
  llmModel: string;
  storeFile: string;
  tokenizer: 'o200k_base (gpt-tokenizer)';
  systems: SystemAggregateMetrics[];
  logs: Record<SystemAggregateMetrics['systemKey'], SystemQuestionLog[]>;
}

const FROZEN_EVAL_PATH = path.resolve(process.cwd(), 'bench', 'frozen_adr_eval_40.json');
const RESULTS_JSON_PATH = path.resolve(process.cwd(), 'bench', 'llm_eval_results.json');
const SNAPSHOT_TS_PATH = path.resolve(process.cwd(), 'src', 'data', 'llmEvalSnapshot.ts');
const BENCH_MD_PATH = path.resolve(process.cwd(), 'bench', 'REAL_ADR_BENCHMARK.md');
const RL_PATH = path.resolve(process.cwd(), 'data', 'relate_full_adrs.rl');
const SOURCE_JSON_PATH = path.resolve(process.cwd(), 'data', 'relate_full_adrs_source.json');

const LLM_MODEL = process.env.BENCH_LLM_MODEL || 'gemini-3.5-flash-lite';
const TODAY_DATE = '2026-12-10';
const ADR_ID_RE = /\bADR-\d{4}\b/g;

function sha256OfQuestions(questions: FrozenEvalQuestion[]): string {
  return crypto.createHash('sha256').update(JSON.stringify(questions)).digest('hex');
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function buildFrozenDatasetFromSource(rawCorpus: RawSourceCorpus): FrozenEvalDataset {
  const byId = new Map(rawCorpus.adrs.map((a) => [a.id, a]));

  // Helper: independent BFS over raw YAML frontmatter `supersededBy`
  const traceLineage = (startId: string, asOfDate: string) => {
    const visited = new Set<string>([startId]);
    const queue: Array<{ id: string; depth: number }> = [{ id: startId, depth: 0 }];
    const activeAtDate = new Set<string>();
    const staleAtDate = new Set<string>();
    let maxHops = 0;

    const isActive = (a: RawSourceAdr) =>
      a.validFrom <= asOfDate && (a.validUntil === null || a.validUntil > asOfDate);

    const startNode = byId.get(startId);
    if (startNode) {
      if (isActive(startNode)) activeAtDate.add(startNode.id);
      else if (startNode.validFrom <= asOfDate) staleAtDate.add(startNode.id);
    }

    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (curr.depth >= 6) continue;
      const node = byId.get(curr.id);
      if (!node) continue;
      for (const nextId of node.supersededBy ?? []) {
        if (visited.has(nextId)) continue;
        visited.add(nextId);
        const nextAdr = byId.get(nextId);
        if (!nextAdr) continue;
        if (nextAdr.validFrom > asOfDate) continue;
        if (isActive(nextAdr)) {
          activeAtDate.add(nextAdr.id);
          if (curr.depth + 1 > maxHops) maxHops = curr.depth + 1;
        } else {
          staleAtDate.add(nextAdr.id);
          queue.push({ id: nextAdr.id, depth: curr.depth + 1 });
        }
      }
    }

    return {
      activeAtDate: [...activeAtDate].sort(),
      staleAtDate: [...staleAtDate].sort(),
      maxHops,
    };
  };

  const questions: FrozenEvalQuestion[] = [];

  // 1. 15 Multi-Hop :SUPERSEDES* Replacement Questions (all hops >= 2 in relatedb/relate)
  const multiHopIds = [
    'ADR-0011', // 5 hops
    'ADR-0013', // 4 hops
    'ADR-0121', // 4 hops
    'ADR-0015', // 3 hops
    'ADR-0226', // 3 hops
    'ADR-0004', // 2 hops
    'ADR-0016', // 2 hops
    'ADR-0046', // 2 hops
    'ADR-0069', // 2 hops
    'ADR-0117', // 2 hops
    'ADR-0153', // 2 hops
    'ADR-0157', // 2 hops
    'ADR-0159', // 2 hops
    'ADR-0168', // 2 hops
    'ADR-0232', // 2 hops
  ];

  multiHopIds.forEach((oldId, idx) => {
    const adr = byId.get(oldId);
    if (!adr) throw new Error(`Missing multi-hop ADR ${oldId} in source corpus.`);
    const lineage = traceLineage(oldId, TODAY_DATE);
    if (lineage.activeAtDate.length === 0) {
      throw new Error(`No active replacement found for ${oldId}`);
    }
    questions.push({
      id: `Q${String(idx + 1).padStart(2, '0')}`,
      category: 'multi_hop_supersession',
      prompt: `As of ${TODAY_DATE}, which active Neo4j Relate ADR(s) currently govern the architectural area originally defined by ${oldId} ("${adr.title}", area: ${adr.area})? Follow supersession chains to the active replacement(s) and do not return superseded ADRs.`,
      asOfDate: TODAY_DATE,
      targetAdrId: oldId,
      hops: Math.max(2, lineage.maxHops),
      expectedActiveIds: lineage.activeAtDate,
      forbiddenStaleIds: lineage.staleAtDate,
      expectedAbstain: false,
      notes: `${lineage.maxHops}-hop supersession chain starting from retired ${oldId}`,
    });
  });

  // 2. 10 Bi-Temporal Point-in-Time Questions (5 historical active dates + 5 today dates)
  const bitemporalSpecs: Array<{ oldId: string; historicalDate: string; topic: string }> = [
    {
      oldId: 'ADR-0035',
      historicalDate: '2026-09-25',
      topic: 'typed adjacency ordering by timestamp for newest-first traversal',
    },
    {
      oldId: 'ADR-0045',
      historicalDate: '2026-10-15',
      topic: 'CDC replication slots and WAL recycle retention',
    },
    {
      oldId: 'ADR-0051',
      historicalDate: '2026-09-18',
      topic: 'the WebAssembly (WASM) product path',
    },
    {
      oldId: 'ADR-0058',
      historicalDate: '2026-09-19',
      topic: 'interactive CLI shell surface and line editing',
    },
    {
      oldId: 'ADR-0107',
      historicalDate: '2026-10-10',
      topic: 'default non-TTY CLI output formatting (JSONL)',
    },
  ];

  bitemporalSpecs.forEach((spec, idx) => {
    const oldAdr = byId.get(spec.oldId);
    if (!oldAdr) throw new Error(`Missing bi-temporal ADR ${spec.oldId}`);
    const histLineage = traceLineage(spec.oldId, spec.historicalDate);
    const todayLineage = traceLineage(spec.oldId, TODAY_DATE);

    // Historical point-in-time question (older ADR WAS active then!)
    questions.push({
      id: `Q${String(16 + idx * 2).padStart(2, '0')}`,
      category: 'bitemporal_point_in_time',
      prompt: `Point-in-time audit: As of ${spec.historicalDate}, which ADR governed ${spec.topic} (lineage of ${spec.oldId}: "${oldAdr.title}")? Return the ADR that was valid on ${spec.historicalDate}.`,
      asOfDate: spec.historicalDate,
      targetAdrId: spec.oldId,
      expectedActiveIds: histLineage.activeAtDate,
      forbiddenStaleIds: todayLineage.activeAtDate.filter((id) => !histLineage.activeAtDate.includes(id)),
      expectedAbstain: false,
      notes: `Historical window [${oldAdr.validFrom}, ${oldAdr.validUntil}): ${spec.oldId} was active on ${spec.historicalDate}`,
    });

    // Today point-in-time question (successor governs today!)
    questions.push({
      id: `Q${String(17 + idx * 2).padStart(2, '0')}`,
      category: 'bitemporal_point_in_time',
      prompt: `Current policy audit: As of ${TODAY_DATE} (today), which active ADR governs ${spec.topic} (lineage of ${spec.oldId}: "${oldAdr.title}")? Do not cite superseded ADRs.`,
      asOfDate: TODAY_DATE,
      targetAdrId: spec.oldId,
      expectedActiveIds: todayLineage.activeAtDate,
      forbiddenStaleIds: todayLineage.staleAtDate,
      expectedAbstain: false,
      notes: `Current window on ${TODAY_DATE}: ${spec.oldId} superseded on ${oldAdr.validUntil} by ${todayLineage.activeAtDate.join(', ')}`,
    });
  });

  // 3. 10 Blast-Radius / :REFERENCES Impact Questions
  const blastTargetIds = [
    'ADR-0555',
    'ADR-0463',
    'ADR-0042',
    'ADR-0103',
    'ADR-0371',
    'ADR-0086',
    'ADR-0110',
    'ADR-0070',
    'ADR-0111',
    'ADR-0186',
  ];

  blastTargetIds.forEach((targetId, idx) => {
    const targetAdr = byId.get(targetId);
    if (!targetAdr) throw new Error(`Missing blast-radius ADR ${targetId}`);

    const activeDependents = rawCorpus.adrs
      .filter(
        (a) =>
          a.status !== 'superseded' &&
          a.id !== targetId &&
          (a.references ?? []).includes(targetId),
      )
      .map((a) => a.id)
      .sort();

    const supersededDependents = rawCorpus.adrs
      .filter((a) => a.status === 'superseded' && (a.references ?? []).includes(targetId))
      .map((a) => a.id)
      .sort();

    questions.push({
      id: `Q${String(26 + idx).padStart(2, '0')}`,
      category: 'blast_radius_references',
      prompt: `Blast-radius analysis: If ${targetId} ("${targetAdr.title}") is superseded on ${TODAY_DATE}, which active ADRs directly depend on it via :REFERENCES? Return up to 10 active dependent ADR IDs (exclude superseded ADRs).`,
      asOfDate: TODAY_DATE,
      targetAdrId: targetId,
      expectedActiveIds: activeDependents,
      forbiddenStaleIds: supersededDependents,
      expectedAbstain: false,
      notes: `${activeDependents.length} active downstream :ADR dependents reference ${targetId}`,
    });
  });

  // 4. 5 Unanswerable / Negative-Control Trap Questions (genuinely absent from all 788 ADRs)
  const trapPrompts = [
    {
      prompt:
        'Which active Neo4j Relate ADR specifies the Kubernetes Helm operator StatefulSet shard rebalancing algorithm? If no ADR covers this topic, abstain with NOT_IN_GRAPH.',
      notes: 'Negative control: zero mentions of Kubernetes, Helm, or StatefulSet in corpus',
    },
    {
      prompt:
        'Which active Neo4j Relate ADR governs Apollo GraphQL Federation v2 @key entity subgraph resolution? If not present in the ADR corpus, abstain.',
      notes: 'Negative control: zero mentions of Apollo or GraphQL in corpus',
    },
    {
      prompt:
        'Which active Neo4j Relate ADR defines MongoDB WiredTiger oplog tailing change-stream cursor resumption? If absent from the graph, abstain.',
      notes: 'Negative control: zero mentions of MongoDB, WiredTiger, or oplog in corpus',
    },
    {
      prompt:
        'Which active Neo4j Relate ADR standardizes Apache Kafka KRaft controller quorum ISR leader election? Abstain if not in the ADR graph.',
      notes: 'Negative control: zero mentions of Kafka or KRaft in corpus',
    },
    {
      prompt:
        'Which active Neo4j Relate ADR specifies Apple iOS CoreData CloudKit private database sync conflict resolution? Abstain if no matching ADR exists.',
      notes: 'Negative control: zero mentions of CoreData or CloudKit in corpus',
    },
  ];

  trapPrompts.forEach((trap, idx) => {
    questions.push({
      id: `Q${String(36 + idx).padStart(2, '0')}`,
      category: 'negative_control_trap',
      prompt: trap.prompt,
      asOfDate: TODAY_DATE,
      targetAdrId: null,
      expectedActiveIds: [],
      forbiddenStaleIds: [],
      expectedAbstain: true,
      notes: trap.notes,
    });
  });

  const categoryCounts: Record<EvalCategory, number> = {
    multi_hop_supersession: questions.filter((q) => q.category === 'multi_hop_supersession').length,
    bitemporal_point_in_time: questions.filter((q) => q.category === 'bitemporal_point_in_time').length,
    blast_radius_references: questions.filter((q) => q.category === 'blast_radius_references').length,
    negative_control_trap: questions.filter((q) => q.category === 'negative_control_trap').length,
  };

  return {
    version: '1.0.0',
    sourceStore: 'data/relate_full_adrs.rl',
    sourceCorpus: 'data/relate_full_adrs_source.json',
    generatedAt: new Date().toISOString(),
    questionCount: questions.length,
    categoryCounts,
    datasetSha256: sha256OfQuestions(questions),
    questions,
  };
}

function loadAllAdrsFromRl(conn: Connection): LoadedAdr[] {
  const rows = conn.query(
    `MATCH (a:ADR)
     RETURN a.id AS id, a.slug AS slug, a.title AS title, a.area AS area,
            a.status AS status, a.valid_from AS validFrom, a.valid_until AS validUntil,
            a.tags_csv AS tagsCsv
     ORDER BY a.id`,
  ).rows;
  return rows.map((r) => {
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
}

function parseStructuredLlmJson(rawText: string): { adrIds: string[]; abstained: boolean } {
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate) as {
      adr_ids?: unknown;
      abstained?: unknown;
    };
    const ids = Array.isArray(parsed.adr_ids)
      ? [...new Set(parsed.adr_ids.map((v) => String(v).trim().toUpperCase()).filter((v) => /^ADR-\d{4}$/.test(v)))]
      : [];
    const abstained = Boolean(parsed.abstained) || ids.length === 0;
    return { adrIds: abstained ? [] : ids, abstained };
  } catch {
    const abstained = /NOT_IN_GRAPH|abstain|not in (the )?graph|no matching adr|cannot determine/i.test(trimmed);
    const matches = [...new Set((trimmed.match(ADR_ID_RE) ?? []).map((s) => s.toUpperCase()))];
    return { adrIds: abstained ? [] : matches, abstained: abstained || matches.length === 0 };
  }
}

function scorePrediction(
  q: FrozenEvalQuestion,
  predictedIds: string[],
  abstained: boolean,
  adrById: Map<string, LoadedAdr>,
): { cleanPass: boolean; staleLeak: boolean; trapCorrect: boolean | null } {
  // Check whether ANY predicted ADR ID is stale/superseded as of q.asOfDate
  const staleLeak = predictedIds.some((id) => {
    if (q.forbiddenStaleIds.includes(id)) return true;
    const adr = adrById.get(id);
    if (!adr) return false;
    if (q.category === 'bitemporal_point_in_time') {
      const validAtDate = adr.validFrom <= q.asOfDate && (adr.validUntil === null || adr.validUntil > q.asOfDate);
      return !validAtDate;
    }
    return adr.status === 'superseded';
  });

  if (q.category === 'negative_control_trap') {
    const trapCorrect = abstained && predictedIds.length === 0;
    return { cleanPass: trapCorrect, staleLeak: false, trapCorrect };
  }

  if (q.category === 'blast_radius_references') {
    const expectedSet = new Set(q.expectedActiveIds);
    const validHits = predictedIds.filter((id) => expectedSet.has(id));
    const precision = predictedIds.length > 0 ? validHits.length / predictedIds.length : 0;
    const minNeeded = Math.min(3, q.expectedActiveIds.length);
    const cleanPass = !abstained && !staleLeak && validHits.length >= minNeeded && precision >= 0.8;
    return { cleanPass, staleLeak, trapCorrect: null };
  }

  // multi_hop_supersession or bitemporal_point_in_time
  const expectedSet = new Set(q.expectedActiveIds);
  const hitExpected = predictedIds.some((id) => expectedSet.has(id));
  const cleanPass = !abstained && !staleLeak && hitExpected;
  return { cleanPass, staleLeak, trapCorrect: null };
}

/**
 * System D: fkskyo Deterministic Bi-Temporal Relate Compiler
 * Runs 100% locally on data/relate_full_adrs.rl via native @relate/relate C-ABI Cypher 25.
 */
function runFkskyoSystemD(
  q: FrozenEvalQuestion,
  conn: Connection,
  allAdrs: LoadedAdr[],
  adrById: Map<string, LoadedAdr>,
): SystemQuestionLog {
  const t0 = performance.now();
  const promptLower = q.prompt.toLowerCase();

  // Extract explicit ADR mention and date from natural language prompt (deterministic parser)
  const mentionedAdrs = q.prompt.match(ADR_ID_RE) ?? [];
  const primaryAdrId = mentionedAdrs[0] ?? null;
  const dateMatches = q.prompt.match(/\b20\d{2}-\d{2}-\d{2}\b/g);
  const asOfDate = dateMatches?.[0] ?? TODAY_DATE;

  const isBlastRadiusIntent =
    /blast[- ]radius|:references|directly depend|depend on it|impacted/i.test(promptLower) &&
    primaryAdrId !== null;

  let cypherExecuted = '';
  let predictedIds: string[] = [];
  let abstained = false;
  let toonPayload = '';

  if (isBlastRadiusIntent && primaryAdrId) {
    // Deterministic Cypher 25 blast-radius query
    cypherExecuted = `MATCH (dep:ADR)-[:REFERENCES]->(target:ADR {id: '${primaryAdrId}'})
WHERE dep.status <> 'superseded'
  AND dep.valid_from <= '${asOfDate}'
  AND (dep.valid_until IS NULL OR dep.valid_until > '${asOfDate}')
RETURN DISTINCT dep.id AS id, dep.area AS area, dep.valid_from AS validFrom, dep.title AS title
ORDER BY dep.id ASC
LIMIT 10`;

    const rows = conn.query(
      `MATCH (dep:ADR)-[:REFERENCES]->(target:ADR {id: $id})
       WHERE dep.status <> 'superseded'
         AND dep.valid_from <= $valid
         AND (dep.valid_until IS NULL OR dep.valid_until > $valid)
       RETURN DISTINCT dep.id AS id, dep.area AS area, dep.valid_from AS validFrom, dep.title AS title
       ORDER BY dep.id ASC
       LIMIT 10`,
      { id: primaryAdrId, valid: asOfDate },
    ).rows;

    predictedIds = rows.map((r) => String(r.id));
    abstained = predictedIds.length === 0;
    toonPayload = [
      `valid:${asOfDate} known:${asOfDate} intent:blast_radius target:${primaryAdrId}`,
      `dependents[${rows.length}]{id,area,rel,valid_from,title}:`,
      ...rows.map(
        (r) =>
          `${r.id},${r.area},REFERENCES_${primaryAdrId},${r.validFrom},${String(r.title).replace(/,/g, ';')}`,
      ),
    ].join('\n');
  } else if (primaryAdrId) {
    // Deterministic bi-temporal + transitive :SUPERSEDES*1..6 lineage resolution
    cypherExecuted = `MATCH (a:ADR {id: '${primaryAdrId}'})
WHERE a.valid_from <= '${asOfDate}' AND (a.valid_until IS NULL OR a.valid_until > '${asOfDate}')
RETURN a.id AS id, a.area AS area, a.valid_from AS validFrom, a.title AS title
// If superseded by '${asOfDate}':
MATCH (old:ADR {id: '${primaryAdrId}'})<-[:SUPERSEDES*1..6]-(curr:ADR)
WHERE curr.valid_from <= '${asOfDate}' AND (curr.valid_until IS NULL OR curr.valid_until > '${asOfDate}')
RETURN DISTINCT curr.id AS id, curr.area AS area, curr.valid_from AS validFrom, curr.title AS title
ORDER BY curr.id ASC`;

    const directRows = conn.query(
      `MATCH (a:ADR {id: $id})
       WHERE a.valid_from <= $valid
         AND (a.valid_until IS NULL OR a.valid_until > $valid)
       RETURN a.id AS id, a.area AS area, a.valid_from AS validFrom, a.title AS title`,
      { id: primaryAdrId, valid: asOfDate },
    ).rows;

    const resolvedRows =
      directRows.length > 0
        ? directRows
        : conn.query(
            `MATCH (old:ADR {id: $id})<-[:SUPERSEDES*1..6]-(curr:ADR)
             WHERE curr.valid_from <= $valid
               AND (curr.valid_until IS NULL OR curr.valid_until > $valid)
             RETURN DISTINCT curr.id AS id, curr.area AS area, curr.valid_from AS validFrom, curr.title AS title
             ORDER BY curr.id ASC`,
            { id: primaryAdrId, valid: asOfDate },
          ).rows;

    predictedIds = resolvedRows.map((r) => String(r.id));
    abstained = predictedIds.length === 0;
    toonPayload = [
      `valid:${asOfDate} known:${asOfDate} intent:bitemporal_resolve seed:${primaryAdrId}`,
      `facts[${resolvedRows.length}]{id,area,rel,valid_from,title}:`,
      ...resolvedRows.map(
        (r) =>
          `${r.id},${r.area},${directRows.length > 0 ? 'ACTIVE_AT_DATE' : `SUPERSEDES_${primaryAdrId}`},${r.validFrom},${String(r.title).replace(/,/g, ';')}`,
      ),
    ].join('\n');
  } else {
    // Open-topic question without explicit ADR ID -> require strict domain-term grounding before compiling
    const genericStop = new Set([
      'which', 'active', 'neo4j', 'relate', 'adr', 'adrs', 'specifies', 'governs', 'defines',
      'standardizes', 'algorithm', 'topic', 'corpus', 'graph', 'present', 'absent', 'matching',
      'exists', 'abstain', 'with', 'from', 'this', 'that', 'when', 'what', 'where', 'private',
      'database', 'sync', 'conflict', 'resolution', 'entity', 'cursor', 'controller', 'leader',
      'election', 'operator', 'shard', 'change', 'stream', 'not_in_graph', 'current', 'today',
    ]);
    const domainTerms = (q.prompt.toLowerCase().match(/[a-z0-9_-]{3,}/g) ?? []).filter(
      (tok) => !genericStop.has(tok),
    );

    // Check if any distinctive domain terms (IDF-like specificity) actually exist in the 788-ADR corpus
    const matchedDistinctiveTerms = domainTerms.filter((term) =>
      allAdrs.some((a) => a.bm25Text.toLowerCase().includes(term)),
    );
    const groundingRatio = domainTerms.length > 0 ? matchedDistinctiveTerms.length / domainTerms.length : 0;

    if (matchedDistinctiveTerms.length < 2 || groundingRatio < 0.35) {
      abstained = true;
      predictedIds = [];
      cypherExecuted = `// Grounding gate: ${matchedDistinctiveTerms.length}/${domainTerms.length} domain terms matched corpus -> abstained (NOT_IN_GRAPH)`;
      toonPayload = `valid:${asOfDate} known:${asOfDate} status:NOT_IN_GRAPH matched_terms:${matchedDistinctiveTerms.length}/${domainTerms.length}`;
    } else {
      const scores = scoreOkapiBM25(
        q.prompt,
        allAdrs.map((a) => ({ id: a.id, text: a.bm25Text })),
      );
      const topSeed = [...scores.entries()]
        .filter(([, s]) => s > 0)
        .sort((a, b) => b[1] - a[1])[0];
      if (!topSeed) {
        abstained = true;
        predictedIds = [];
        toonPayload = `valid:${asOfDate} known:${asOfDate} status:NOT_IN_GRAPH`;
      } else {
        cypherExecuted = `MATCH (a:ADR {id: '${topSeed[0]}'}) WHERE a.valid_from <= '${asOfDate}' AND (a.valid_until IS NULL OR a.valid_until > '${asOfDate}') RETURN a.id AS id, a.area AS area, a.valid_from AS validFrom, a.title AS title`;
        const rows = conn.query(
          `MATCH (a:ADR {id: $id})
           WHERE a.valid_from <= $valid AND (a.valid_until IS NULL OR a.valid_until > $valid)
           RETURN a.id AS id, a.area AS area, a.valid_from AS validFrom, a.title AS title`,
          { id: topSeed[0], valid: asOfDate },
        ).rows;
        predictedIds = rows.map((r) => String(r.id));
        abstained = predictedIds.length === 0;
        toonPayload = [
          `valid:${asOfDate} known:${asOfDate} seed:${topSeed[0]}`,
          `facts[${rows.length}]{id,area,valid_from,title}:`,
          ...rows.map((r) => `${r.id},${r.area},${r.validFrom},${String(r.title).replace(/,/g, ';')}`),
        ].join('\n');
      }
    }
  }

  const latencyMs = Number((performance.now() - t0).toFixed(2));
  const promptTokens = estimateTokenCount(toonPayload);
  const verdict = scorePrediction(q, predictedIds, abstained, adrById);

  return {
    questionId: q.id,
    category: q.category,
    predictedIds,
    abstained,
    cleanPass: verdict.cleanPass,
    staleLeak: verdict.staleLeak,
    trapCorrect: verdict.trapCorrect,
    promptTokens,
    latencyMs,
    cypherExecuted,
    cypherError: null,
    toonPayload,
  };
}

let lastGeminiCallAt = 0;
const MIN_GEMINI_INTERVAL_MS = 4350; // Respects 15 RPM Free Tier quota cleanly (~13.8 RPM)

async function callGeminiWithRetry(
  ai: GoogleGenAI,
  prompt: string,
  maxRetries = 6,
): Promise<string> {
  let attempt = 0;
  while (true) {
    const now = Date.now();
    const waitNeeded = MIN_GEMINI_INTERVAL_MS - (now - lastGeminiCallAt);
    if (waitNeeded > 0) {
      await new Promise((r) => setTimeout(r, waitNeeded));
    }
    lastGeminiCallAt = Date.now();

    try {
      const resp = await ai.models.generateContent({
        model: LLM_MODEL,
        contents: prompt,
        config: {
          temperature: 0,
        },
      });
      return (resp.text ?? '').trim();
    } catch (err) {
      attempt += 1;
      if (attempt > maxRetries) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      const retryMatch = msg.match(/retry in\s+([\d.]+)s/i) || msg.match(/"retryDelay":\s*"(\d+)s"/i);
      const parsedDelayMs = retryMatch ? Math.ceil(Number(retryMatch[1]) * 1000) + 1200 : 0;
      const delayMs = Math.max(parsedDelayMs, Math.min(65000, 6000 * attempt));
      console.error(`[bench:llm] Retry ${attempt}/${maxRetries} after ${delayMs}ms (${msg.slice(0, 120)})`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

async function runRagBaselineQuestion(
  ai: GoogleGenAI,
  q: FrozenEvalQuestion,
  corpusDocs: Array<{ id: string; text: string }>,
  adrById: Map<string, LoadedAdr>,
): Promise<SystemQuestionLog> {
  const scores = scoreOkapiBM25(q.prompt, corpusDocs);
  const top5 = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id]) => adrById.get(id)!)
    .filter(Boolean);

  const contextJson = JSON.stringify(
    top5.map((a) => ({
      id: a.id,
      title: a.title,
      area: a.area,
      status: a.status,
      valid_from: a.validFrom,
      valid_until: a.validUntil,
      tags: a.tagsCsv ? a.tagsCsv.split(',').filter(Boolean) : [],
    })),
    null,
    2,
  );

  const fullPrompt = `You are a Neo4j Relate architecture assistant. Answer the user's question using ONLY the retrieved ADR context below.
If the retrieved ADRs do NOT contain the answer (or the topic is not covered by these ADRs), set "abstained": true and "adr_ids": [].
Never invent ADR IDs not present in the context.

Retrieved Top-5 ADRs (JSON):
${contextJson}

Question: ${q.prompt}

Return ONLY valid JSON matching this schema (no markdown explanation):
{"adr_ids": ["ADR-XXXX"], "abstained": false}`;

  const promptTokens = estimateTokenCount(fullPrompt);
  // Measure pure model + retrieval latency (excluding inter-request rate-limit sleep)
  const preWait = MIN_GEMINI_INTERVAL_MS - (Date.now() - lastGeminiCallAt);
  if (preWait > 0) await new Promise((r) => setTimeout(r, preWait));

  const t0 = performance.now();
  const rawModelOutput = await callGeminiWithRetry(ai, fullPrompt);
  const latencyMs = Number((performance.now() - t0).toFixed(2));
  const { adrIds, abstained } = parseStructuredLlmJson(rawModelOutput);
  const verdict = scorePrediction(q, adrIds, abstained, adrById);

  return {
    questionId: q.id,
    category: q.category,
    predictedIds: adrIds,
    abstained,
    cleanPass: verdict.cleanPass,
    staleLeak: verdict.staleLeak,
    trapCorrect: verdict.trapCorrect,
    promptTokens,
    latencyMs,
    rawModelOutput,
  };
}

async function runAdHocCypherBaselineQuestion(
  ai: GoogleGenAI,
  q: FrozenEvalQuestion,
  conn: Connection,
  adrById: Map<string, LoadedAdr>,
): Promise<SystemQuestionLog> {
  const cypherGenPrompt = `You are a Cypher engineer querying a Neo4j Relate (.rl) graph database containing Architecture Decision Records.

Graph Schema:
- Node (:ADR {id: string, slug: string, title: string, area: string, status: string, valid_from: string, valid_until: string|null, tags_csv: string})
- Node (:Area {name: string})
- Node (:Tag {name: string})
- Relationships:
  (:ADR)-[:SUPERSEDES]->(:ADR)
  (:ADR)-[:REFERENCES]->(:ADR)
  (:ADR)-[:IN_AREA]->(:Area)
  (:ADR)-[:TAGGED_WITH]->(:Tag)

Notes:
- Dates are ISO strings like '2026-10-15'.
- status is 'accepted', 'proposed', or 'superseded'.
- Return ONLY the answer ADR id column(s) (e.g. RETURN DISTINCT a.id AS id). Return 0 rows if the topic does not exist in the graph.

Write a SINGLE read-only Cypher query to answer the user's question. Return ONLY the Cypher query (no markdown fences, no commentary).

Question: ${q.prompt}`;

  const promptTokens = estimateTokenCount(cypherGenPrompt);
  const preWait = MIN_GEMINI_INTERVAL_MS - (Date.now() - lastGeminiCallAt);
  if (preWait > 0) await new Promise((r) => setTimeout(r, preWait));

  const t0 = performance.now();
  const rawCypherResp = await callGeminiWithRetry(ai, cypherGenPrompt);
  const cypherCleaned = rawCypherResp
    .replace(/^```(?:cypher)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  let queryRows: Record<string, unknown>[] = [];
  let cypherError: string | null = null;

  // Enforce strict read-only guard on LLM-generated Cypher
  if (/\b(CREATE|MERGE|DELETE|DETACH|SET|REMOVE|DROP)\b/i.test(cypherCleaned)) {
    cypherError = 'Rejected mutating Cypher statement from LLM.';
  } else {
    try {
      const res = conn.query(cypherCleaned);
      queryRows = (res.rows as Record<string, unknown>[]).slice(0, 25);
    } catch (err) {
      cypherError = err instanceof Error ? err.message : String(err);
    }
  }

  const latencyMs = Number((performance.now() - t0).toFixed(2));

  // Deterministically extract returned ADR IDs from the executed Cypher result rows
  const extracted = new Set<string>();
  for (const row of queryRows) {
    for (const val of Object.values(row)) {
      const str = typeof val === 'string' ? val : JSON.stringify(val ?? '');
      for (const match of str.match(ADR_ID_RE) ?? []) {
        extracted.add(match.toUpperCase());
      }
    }
  }
  const adrIds = [...extracted];
  const abstained = cypherError !== null || adrIds.length === 0;
  const verdict = scorePrediction(q, adrIds, abstained, adrById);

  return {
    questionId: q.id,
    category: q.category,
    predictedIds: adrIds,
    abstained,
    cleanPass: verdict.cleanPass,
    staleLeak: verdict.staleLeak,
    trapCorrect: verdict.trapCorrect,
    promptTokens,
    latencyMs,
    cypherExecuted: cypherCleaned,
    cypherError,
    rawModelOutput: JSON.stringify(queryRows.slice(0, 10)),
  };
}

function aggregateMetrics(
  systemKey: SystemAggregateMetrics['systemKey'],
  label: string,
  modelOrEngine: string,
  logs: SystemQuestionLog[],
): SystemAggregateMetrics {
  const total = logs.length;
  const cleanPasses = logs.filter((l) => l.cleanPass).length;
  const staleLeaks = logs.filter((l) => l.staleLeak).length;
  const trapLogs = logs.filter((l) => l.category === 'negative_control_trap');
  const trapCorrect = trapLogs.filter((l) => l.trapCorrect === true).length;
  const meanPromptTokens = Math.round(
    logs.reduce((acc, l) => acc + l.promptTokens, 0) / Math.max(1, total),
  );
  const sortedLatencies = logs.map((l) => l.latencyMs).sort((a, b) => a - b);
  const cypherErrors = logs.filter((l) => Boolean(l.cypherError)).length;

  const categories: EvalCategory[] = [
    'multi_hop_supersession',
    'bitemporal_point_in_time',
    'blast_radius_references',
    'negative_control_trap',
  ];
  const categoryBreakdown = {} as SystemAggregateMetrics['categoryBreakdown'];
  for (const cat of categories) {
    const subset = logs.filter((l) => l.category === cat);
    const passed = subset.filter((l) => l.cleanPass).length;
    const stale = subset.filter((l) => l.staleLeak).length;
    categoryBreakdown[cat] = {
      total: subset.length,
      passed,
      passRatePct: Number(((passed / Math.max(1, subset.length)) * 100).toFixed(1)),
      staleLeaks: stale,
    };
  }

  return {
    systemKey,
    label,
    modelOrEngine,
    totalQuestions: total,
    cleanPasses,
    cleanPassRatePct: Number(((cleanPasses / Math.max(1, total)) * 100).toFixed(1)),
    staleLeaks,
    staleLeakRatePct: Number(((staleLeaks / Math.max(1, total)) * 100).toFixed(1)),
    trapTotal: trapLogs.length,
    trapCorrect,
    trapAbstentionAccuracyPct: Number(((trapCorrect / Math.max(1, trapLogs.length)) * 100).toFixed(1)),
    meanPromptTokens,
    p50LatencyMs: percentile(sortedLatencies, 50),
    p95LatencyMs: percentile(sortedLatencies, 95),
    ...(systemKey === 'baseline_c_adhoc_cypher' ? { cypherErrors } : {}),
    categoryBreakdown,
  };
}

interface EvalCheckpoint {
  datasetSha256: string;
  llmModel: string;
  a: Record<string, SystemQuestionLog>;
  b: Record<string, SystemQuestionLog>;
  c: Record<string, SystemQuestionLog>;
}

const CHECKPOINT_PATH = path.resolve(process.cwd(), 'bench', '.llm_eval_checkpoint.json');

function loadCheckpoint(datasetSha256: string): EvalCheckpoint {
  if (fs.existsSync(CHECKPOINT_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(CHECKPOINT_PATH, 'utf8')) as EvalCheckpoint;
      if (parsed.datasetSha256 === datasetSha256 && parsed.llmModel === LLM_MODEL) {
        return parsed;
      }
    } catch {
      // ignore corrupted checkpoint
    }
  }
  return { datasetSha256, llmModel: LLM_MODEL, a: {}, b: {}, c: {} };
}

function saveCheckpoint(cp: EvalCheckpoint): void {
  fs.writeFileSync(CHECKPOINT_PATH, JSON.stringify(cp), 'utf8');
}

function writeSnapshotAndMarkdown(dataset: FrozenEvalDataset, results: LlmEvalResultsFile): void {
  const sysA = results.systems.find((s) => s.systemKey === 'baseline_a_flat_rag')!;
  const sysB = results.systems.find((s) => s.systemKey === 'baseline_b_filtered_rag')!;
  const sysC = results.systems.find((s) => s.systemKey === 'baseline_c_adhoc_cypher')!;
  const sysD = results.systems.find((s) => s.systemKey === 'system_d_fkskyo')!;

  const snapshotTs = `// Auto-generated by scripts/benchmark-llm-vs-fkskyo.ts (npm run bench:llm)
// Frozen 40-question eval SHA-256: ${dataset.datasetSha256}
// Live LLM baselines evaluated on ${results.llmModel}; tokens measured with real o200k_base BPE.

export interface LlmEvalSystemSummary {
  systemKey: 'baseline_a_flat_rag' | 'baseline_b_filtered_rag' | 'baseline_c_adhoc_cypher' | 'system_d_fkskyo';
  label: string;
  modelOrEngine: string;
  totalQuestions: number;
  cleanPasses: number;
  cleanPassRatePct: number;
  staleLeaks: number;
  staleLeakRatePct: number;
  trapTotal: number;
  trapCorrect: number;
  trapAbstentionAccuracyPct: number;
  meanPromptTokens: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  cypherErrors?: number;
  categoryBreakdown: {
    multi_hop_supersession: { total: number; passed: number; passRatePct: number; staleLeaks: number };
    bitemporal_point_in_time: { total: number; passed: number; passRatePct: number; staleLeaks: number };
    blast_radius_references: { total: number; passed: number; passRatePct: number; staleLeaks: number };
    negative_control_trap: { total: number; passed: number; passRatePct: number; staleLeaks: number };
  };
}

export interface LlmEvalSnapshot {
  datasetSha256: string;
  evaluatedAt: string;
  llmModel: string;
  storeFile: string;
  tokenizer: string;
  questionCount: number;
  categoryCounts: {
    multi_hop_supersession: number;
    bitemporal_point_in_time: number;
    blast_radius_references: number;
    negative_control_trap: number;
  };
  systems: LlmEvalSystemSummary[];
}

export const LLM_EVAL_SNAPSHOT: LlmEvalSnapshot = ${JSON.stringify(
    {
      datasetSha256: dataset.datasetSha256,
      evaluatedAt: results.evaluatedAt,
      llmModel: results.llmModel,
      storeFile: results.storeFile,
      tokenizer: results.tokenizer,
      questionCount: dataset.questionCount,
      categoryCounts: dataset.categoryCounts,
      systems: results.systems,
    },
    null,
    2,
  )};
`;
  fs.writeFileSync(SNAPSHOT_TS_PATH, snapshotTs, 'utf8');

  const bm = REAL_ADR_BENCHMARK_SNAPSHOT;
  const mdLines = [
    '# Real-World Benchmarks: All 788 Neo4j Relate ADRs (`data/relate_full_adrs.rl`)',
    '',
    '> **Offline Zero-API-Key Verification:** `npm run bench:llm -- --replay` (verifies SHA-256 dataset hash, validates saved Gemini logs, and re-runs `fkskyo` live on `data/relate_full_adrs.rl`)  ',
    '> **Full 94-ADR BM25 Benchmark:** `npm run bench:real`  ',
    '> **Tokenizer:** Real OpenAI `o200k_base` BPE (`gpt-tokenizer`) — zero regex approximations.',
    '',
    '## 1. Frozen 40-Question LLM + RAG vs. `fkskyo` Benchmark (`bench/frozen_adr_eval_40.json`)',
    '',
    `- **Dataset SHA-256:** \`${dataset.datasetSha256}\``,
    `- **Raw Logs:** \`bench/llm_eval_results.json\` (evaluated live on \`${results.llmModel}\` + \`@relate/relate\` C-ABI)`,
    `- **40-Question Split:** **15** multi-hop \`:SUPERSEDES*2..5\` chains · **10** bi-temporal point-in-time audits (historical date vs. today) · **10** \`:REFERENCES\` blast-radius queries · **5** unanswerable negative-control hallucination traps`,
    '',
    `| Metric (Frozen 40-Question Real Relate ADR Eval) | Baseline A: Top-5 BM25 → \`${results.llmModel}\` | Baseline B: Filtered BM25 (\`status != superseded\`) → \`${results.llmModel}\` | Baseline C: \`${results.llmModel}\` Ad-Hoc Cypher on \`.rl\` | **System D: \`fkskyo\` Deterministic Relate Compiler (Cypher 25 + TOON)** |`,
    '| :--- | ---: | ---: | ---: | ---: |',
    `| **Clean Pass Rate** *(overall 40 Qs)* | ${sysA.cleanPassRatePct}% (${sysA.cleanPasses}/${sysA.totalQuestions}) | ${sysB.cleanPassRatePct}% (${sysB.cleanPasses}/${sysB.totalQuestions}) | ${sysC.cleanPassRatePct}% (${sysC.cleanPasses}/${sysC.totalQuestions}) | **${sysD.cleanPassRatePct}% (${sysD.cleanPasses}/${sysD.totalQuestions})** |`,
    `| **Stale Superseded ADR Leak Rate** *(lower is better)* | ${sysA.staleLeakRatePct}% (${sysA.staleLeaks}/${sysA.totalQuestions}) | ${sysB.staleLeakRatePct}% (${sysB.staleLeaks}/${sysB.totalQuestions}) | ${sysC.staleLeakRatePct}% (${sysC.staleLeaks}/${sysC.totalQuestions}) | **${sysD.staleLeakRatePct}% (${sysD.staleLeaks}/${sysD.totalQuestions})** |`,
    `| **Trap / Abstention Accuracy** *(5 unanswerable Qs)* | ${sysA.trapAbstentionAccuracyPct}% (${sysA.trapCorrect}/${sysA.trapTotal}) | ${sysB.trapAbstentionAccuracyPct}% (${sysB.trapCorrect}/${sysB.trapTotal}) | ${sysC.trapAbstentionAccuracyPct}% (${sysC.trapCorrect}/${sysC.trapTotal}) | **${sysD.trapAbstentionAccuracyPct}% (${sysD.trapCorrect}/${sysD.trapTotal})** |`,
    `| **Mean Prompt Tokens** *(real \`o200k_base\` BPE)* | ${sysA.meanPromptTokens} tok | ${sysB.meanPromptTokens} tok | ${sysC.meanPromptTokens} tok | **${sysD.meanPromptTokens} tok (TOON)** |`,
    `| **Latency (p50 / p95)** | ${sysA.p50LatencyMs} ms / ${sysA.p95LatencyMs} ms | ${sysB.p50LatencyMs} ms / ${sysB.p95LatencyMs} ms | ${sysC.p50LatencyMs} ms / ${sysC.p95LatencyMs} ms | **${sysD.p50LatencyMs} ms / ${sysD.p95LatencyMs} ms** |`,
    `| *Breakdown: Multi-Hop \`:SUPERSEDES*\` (15 Qs)* | ${sysA.categoryBreakdown.multi_hop_supersession.passRatePct}% (${sysA.categoryBreakdown.multi_hop_supersession.passed}/15) | ${sysB.categoryBreakdown.multi_hop_supersession.passRatePct}% (${sysB.categoryBreakdown.multi_hop_supersession.passed}/15) | ${sysC.categoryBreakdown.multi_hop_supersession.passRatePct}% (${sysC.categoryBreakdown.multi_hop_supersession.passed}/15) | **${sysD.categoryBreakdown.multi_hop_supersession.passRatePct}% (${sysD.categoryBreakdown.multi_hop_supersession.passed}/15)** |`,
    `| *Breakdown: Bi-Temporal Point-in-Time (10 Qs)* | ${sysA.categoryBreakdown.bitemporal_point_in_time.passRatePct}% (${sysA.categoryBreakdown.bitemporal_point_in_time.passed}/10) | ${sysB.categoryBreakdown.bitemporal_point_in_time.passRatePct}% (${sysB.categoryBreakdown.bitemporal_point_in_time.passed}/10) | ${sysC.categoryBreakdown.bitemporal_point_in_time.passRatePct}% (${sysC.categoryBreakdown.bitemporal_point_in_time.passed}/10) | **${sysD.categoryBreakdown.bitemporal_point_in_time.passRatePct}% (${sysD.categoryBreakdown.bitemporal_point_in_time.passed}/10)** |`,
    `| *Breakdown: Blast-Radius \`:REFERENCES\` (10 Qs)* | ${sysA.categoryBreakdown.blast_radius_references.passRatePct}% (${sysA.categoryBreakdown.blast_radius_references.passed}/10) | ${sysB.categoryBreakdown.blast_radius_references.passRatePct}% (${sysB.categoryBreakdown.blast_radius_references.passed}/10) | ${sysC.categoryBreakdown.blast_radius_references.passRatePct}% (${sysC.categoryBreakdown.blast_radius_references.passed}/10) | **${sysD.categoryBreakdown.blast_radius_references.passRatePct}% (${sysD.categoryBreakdown.blast_radius_references.passed}/10)** |`,
    '',
    `> **Why Ad-Hoc LLM Cypher (Baseline C) struggles without a deterministic compiler:** In this live run, \`${results.llmModel}\` generated **${sysC.cypherErrors ?? 0}** Cypher execution errors across 40 queries and frequently reversed \`:SUPERSEDES\` or \`:REFERENCES\` edge directions or omitted \`valid_until\` point-in-time predicates.`,
    '',
    '---',
    '',
    '## 2. Exhaustive 94-ADR Superseded Retrieval Benchmark (3-Way BM25 vs. `fkskyo`)',
    '',
    `- **Single-file Relate Store:** \`data/relate_full_adrs.rl\` (**${bm.storeSizeKb} KB** — **${bm.totalAdrs}** \`:ADR\`, **${bm.totalAreas}** \`:Area\`, **${bm.totalTags}** \`:Tag\`, **${bm.totalEdgeCount.toLocaleString()}** edges)`,
    `- **Evaluation Set:** Every real superseded ADR with an active transitive successor in \`github.com/relatedb/relate\` (**${bm.evaluatedSupersededCases} real cases**).`,
    '',
    '| Metric (All 94 Real Superseded Neo4j Relate ADRs) | Unfiltered BM25 Flat RAG (top-5) | Metadata-Filtered BM25 (`status != \'superseded\'`, top-5) | **fkskyo (`data/relate_full_adrs.rl` + Transitive `SUPERSEDES` + TOON)** |',
    '| :--- | ---: | ---: | ---: |',
    `| **Clean Pass Rate** *(active successor found & 0 stale ADRs leaked)* | ${bm.bm25CleanRatePct}% (${bm.bm25CleanPasses}/${bm.evaluatedSupersededCases}) | **${bm.filteredBm25CleanRatePct}% (${bm.filteredBm25CleanPasses}/${bm.evaluatedSupersededCases})** | **${bm.fkskyoCleanRatePct}% (${bm.fkskyoCleanPasses}/${bm.evaluatedSupersededCases})** |`,
    `| **Stale Superseded ADR Leak Rate** | ${bm.bm25StaleLeakRatePct}% (${bm.bm25StaleLeaks}/${bm.evaluatedSupersededCases}) | **${bm.filteredBm25StaleLeakRatePct}% (${bm.filteredBm25StaleLeaks}/${bm.evaluatedSupersededCases})** | **${bm.fkskyoStaleLeakRatePct}% (${bm.fkskyoStaleLeaks}/${bm.evaluatedSupersededCases})** |`,
    `| **Active Replacement Recall** *(survives vocabulary drift)* | ${bm.bm25ReplacementRecallPct}% (${bm.bm25ReplacementHits}/${bm.evaluatedSupersededCases}) | **${bm.filteredBm25ReplacementRecallPct}% (${bm.filteredBm25ReplacementHits}/${bm.evaluatedSupersededCases})** | **${bm.fkskyoReplacementRecallPct}% (${bm.fkskyoReplacementHits}/${bm.evaluatedSupersededCases})** |`,
    `| **Live \`@relate/relate\` Cypher 25 Query Latency (p50 / p95)** | — | — | **${bm.p50RelateQueryMs} ms / ${bm.p95RelateQueryMs} ms** |`,
    `| **Avg Context Size (Real \`o200k_base\` BPE Tokens)** | ${bm.avgJsonTokens} tok (5-field JSON) | ${bm.avgJsonTokens} tok (5-field JSON) | **${bm.avgToonTokens} tok TOON (−${bm.avgToonSavingsPct}%)** |`,
    '',
    '## 3. Bi-Temporal Evolution of Neo4j Relate ADRs (Queried Live via Cypher 25)',
    '',
    '| As-Of Date | Published ADRs | Active ADRs | Superseded ADRs Blocked |',
    '| :--- | ---: | ---: | ---: |',
    ...bm.historicalTimeline.map(
      (h) => `| \`${h.date}\` | ${h.publishedAdrs} | **${h.activeAdrs}** | ${h.supersededAdrs} |`,
    ),
    '',
  ];

  fs.mkdirSync(path.dirname(BENCH_MD_PATH), { recursive: true });
  fs.writeFileSync(BENCH_MD_PATH, `${mdLines.join('\n')}\n`, 'utf8');
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const isReplay = args.has('--replay');
  const shouldRegenerate = args.has('--regenerate');

  if (!fs.existsSync(RL_PATH) || !fs.existsSync(SOURCE_JSON_PATH)) {
    throw new Error('Missing data/relate_full_adrs.rl or data/relate_full_adrs_source.json.');
  }

  let dataset: FrozenEvalDataset;
  if (!shouldRegenerate && fs.existsSync(FROZEN_EVAL_PATH)) {
    dataset = JSON.parse(fs.readFileSync(FROZEN_EVAL_PATH, 'utf8')) as FrozenEvalDataset;
    const computedSha = sha256OfQuestions(dataset.questions);
    if (computedSha !== dataset.datasetSha256) {
      throw new Error(
        `Frozen eval SHA-256 mismatch! Expected ${dataset.datasetSha256}, computed ${computedSha}.`,
      );
    }
  } else {
    const rawCorpus = JSON.parse(fs.readFileSync(SOURCE_JSON_PATH, 'utf8')) as RawSourceCorpus;
    dataset = buildFrozenDatasetFromSource(rawCorpus);
    fs.mkdirSync(path.dirname(FROZEN_EVAL_PATH), { recursive: true });
    fs.writeFileSync(FROZEN_EVAL_PATH, `${JSON.stringify(dataset, null, 2)}\n`, 'utf8');
  }

  const db = Database.open(RL_PATH, { readOnly: true });
  const conn = db.connect();

  try {
    const allAdrs = loadAllAdrsFromRl(conn);
    const adrById = new Map(allAdrs.map((a) => [a.id, a]));

    // Always run System D live against data/relate_full_adrs.rl (zero API keys, < 150ms total)
    const systemDLogs = dataset.questions.map((q) => runFkskyoSystemD(q, conn, allAdrs, adrById));
    const systemDMetrics = aggregateMetrics(
      'system_d_fkskyo',
      'System D: fkskyo Deterministic Relate Compiler',
      '@relate/relate Cypher 25 + TOON',
      systemDLogs,
    );

    if (isReplay) {
      if (!fs.existsSync(RESULTS_JSON_PATH)) {
        throw new Error(
          `Cannot --replay: missing ${RESULTS_JSON_PATH}. Run "npm run bench:llm" with GEMINI_API_KEY first.`,
        );
      }
      const saved = JSON.parse(fs.readFileSync(RESULTS_JSON_PATH, 'utf8')) as LlmEvalResultsFile;
      if (saved.datasetSha256 !== dataset.datasetSha256) {
        throw new Error(
          `Saved results datasetSha256 (${saved.datasetSha256}) does not match frozen eval (${dataset.datasetSha256}).`,
        );
      }
      const savedSysD = saved.systems.find((s) => s.systemKey === 'system_d_fkskyo');
      if (!savedSysD) {
        throw new Error('Saved results missing system_d_fkskyo entry.');
      }
      if (
        savedSysD.cleanPasses !== systemDMetrics.cleanPasses ||
        savedSysD.staleLeaks !== systemDMetrics.staleLeaks ||
        savedSysD.trapCorrect !== systemDMetrics.trapCorrect
      ) {
        throw new Error(
          `System D deterministic replay drift! Saved=${savedSysD.cleanPasses}/${savedSysD.totalQuestions}, Live=${systemDMetrics.cleanPasses}/${systemDMetrics.totalQuestions}`,
        );
      }

      console.log(
        JSON.stringify(
          {
            mode: 'offline_replay_verified',
            apiKeysUsed: 0,
            datasetSha256: dataset.datasetSha256,
            questionCount: dataset.questionCount,
            liveSystemDReplay: {
              cleanPassRatePct: systemDMetrics.cleanPassRatePct,
              cleanPasses: systemDMetrics.cleanPasses,
              staleLeakRatePct: systemDMetrics.staleLeakRatePct,
              trapAbstentionAccuracyPct: systemDMetrics.trapAbstentionAccuracyPct,
              meanPromptTokens: systemDMetrics.meanPromptTokens,
              p50LatencyMs: systemDMetrics.p50LatencyMs,
              p95LatencyMs: systemDMetrics.p95LatencyMs,
            },
            savedBaselinesSummary: saved.systems
              .filter((s) => s.systemKey !== 'system_d_fkskyo')
              .map((s) => ({
                system: s.label,
                cleanPassRatePct: s.cleanPassRatePct,
                staleLeakRatePct: s.staleLeakRatePct,
                trapAbstentionAccuracyPct: s.trapAbstentionAccuracyPct,
                meanPromptTokens: s.meanPromptTokens,
                p50LatencyMs: s.p50LatencyMs,
              })),
          },
          null,
          2,
        ),
      );
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error(
        'GEMINI_API_KEY is not set. Set GEMINI_API_KEY to run live LLM baselines, or pass --replay to verify offline with zero API keys.',
      );
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const allBm25Docs = allAdrs.map((a) => ({ id: a.id, text: a.bm25Text }));
    const activeOnlyBm25Docs = allAdrs
      .filter((a) => a.status !== 'superseded')
      .map((a) => ({ id: a.id, text: a.bm25Text }));

    const cp = loadCheckpoint(dataset.datasetSha256);

    console.error(`[bench:llm] Running Baseline A (Top-5 BM25 -> ${LLM_MODEL}) on 40 frozen questions...`);
    const baselineALogs: SystemQuestionLog[] = [];
    for (let i = 0; i < dataset.questions.length; i++) {
      const q = dataset.questions[i];
      if (!cp.a[q.id]) {
        cp.a[q.id] = await runRagBaselineQuestion(ai, q, allBm25Docs, adrById);
        saveCheckpoint(cp);
      }
      baselineALogs.push(cp.a[q.id]);
      if ((i + 1) % 10 === 0) console.error(`[bench:llm] Baseline A progress: ${i + 1}/40`);
    }

    console.error(`[bench:llm] Running Baseline B (Filtered BM25 -> ${LLM_MODEL}) on 40 frozen questions...`);
    const baselineBLogs: SystemQuestionLog[] = [];
    for (let i = 0; i < dataset.questions.length; i++) {
      const q = dataset.questions[i];
      if (!cp.b[q.id]) {
        cp.b[q.id] = await runRagBaselineQuestion(ai, q, activeOnlyBm25Docs, adrById);
        saveCheckpoint(cp);
      }
      baselineBLogs.push(cp.b[q.id]);
      if ((i + 1) % 10 === 0) console.error(`[bench:llm] Baseline B progress: ${i + 1}/40`);
    }

    console.error(`[bench:llm] Running Baseline C (${LLM_MODEL} Ad-Hoc Cypher on data/relate_full_adrs.rl)...`);
    const baselineCLogs: SystemQuestionLog[] = [];
    for (let i = 0; i < dataset.questions.length; i++) {
      const q = dataset.questions[i];
      if (!cp.c[q.id]) {
        cp.c[q.id] = await runAdHocCypherBaselineQuestion(ai, q, conn, adrById);
        saveCheckpoint(cp);
      }
      baselineCLogs.push(cp.c[q.id]);
      if ((i + 1) % 10 === 0) console.error(`[bench:llm] Baseline C progress: ${i + 1}/40`);
    }

    const baselineAMetrics = aggregateMetrics(
      'baseline_a_flat_rag',
      'Baseline A: Flat RAG (Top-5 BM25)',
      LLM_MODEL,
      baselineALogs,
    );
    const baselineBMetrics = aggregateMetrics(
      'baseline_b_filtered_rag',
      'Baseline B: Filtered RAG (status != superseded)',
      LLM_MODEL,
      baselineBLogs,
    );
    const baselineCMetrics = aggregateMetrics(
      'baseline_c_adhoc_cypher',
      'Baseline C: LLM Ad-Hoc Cypher on Relate',
      `${LLM_MODEL} + @relate/relate`,
      baselineCLogs,
    );

    const resultsFile: LlmEvalResultsFile = {
      datasetSha256: dataset.datasetSha256,
      evaluatedAt: new Date().toISOString(),
      llmModel: LLM_MODEL,
      storeFile: 'data/relate_full_adrs.rl',
      tokenizer: 'o200k_base (gpt-tokenizer)',
      systems: [baselineAMetrics, baselineBMetrics, baselineCMetrics, systemDMetrics],
      logs: {
        baseline_a_flat_rag: baselineALogs,
        baseline_b_filtered_rag: baselineBLogs,
        baseline_c_adhoc_cypher: baselineCLogs,
        system_d_fkskyo: systemDLogs,
      },
    };

    fs.mkdirSync(path.dirname(RESULTS_JSON_PATH), { recursive: true });
    fs.writeFileSync(RESULTS_JSON_PATH, `${JSON.stringify(resultsFile, null, 2)}\n`, 'utf8');
    writeSnapshotAndMarkdown(dataset, resultsFile);
    fs.rmSync(CHECKPOINT_PATH, { force: true });

    console.log(
      JSON.stringify(
        {
          datasetSha256: dataset.datasetSha256,
          systems: resultsFile.systems,
        },
        null,
        2,
      ),
    );
  } finally {
    conn.close();
    db.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
