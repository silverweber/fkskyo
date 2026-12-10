import type { TemporalEdge, TemporalNode } from '../data/fkskyoScenarios';
import { compileAgentContext } from './fkskyoEngine';

export interface SeedBenchmarkRow {
  seed: number;
  scenarios: number;
  avgNodes: number;
  avgEdges: number;
  fkskyoCleanPass: number;
  bm25CleanPass: number;
  fkskyoStaleLeaks: number;
  bm25StaleLeaks: number;
  fkskyoBridgeRecall: number;
  bm25BridgeRecall: number;
  avgToonSavingsPct: number;
}

export interface StressBenchmarkReport {
  engineSource: 'relate-wasm' | 'local-bootstrap';
  totalScenarios: number;
  elapsedMs: number;
  fkskyoCleanRatePct: number;
  bm25CleanRatePct: number;
  fkskyoStaleRatePct: number;
  bm25StaleRatePct: number;
  fkskyoBridgeRatePct: number;
  bm25BridgeRatePct: number;
  avgToonSavingsPct: number;
  rows: SeedBenchmarkRow[];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface SyntheticCase {
  nodes: TemporalNode[];
  edges: TemporalEdge[];
  query: string;
  seedIds: string[];
  validAsOf: string;
  knownAsOf: string;
  requiredBridgeEdgeId: string;
  forbiddenEdgeIds: string[];
  tokenBudget: number;
}

const SERVICES = ['OrderGateway', 'BillingCore', 'LedgerRouter', 'AuthBroker', 'VaultSigner', 'RiskScorer'];
const OLD_POLICIES = ['LegacyCacheV1', 'StaticRateCap', 'SyncLockPolicy', 'BasicRetryV1', 'FlatThrottle'];
const NEW_POLICIES = ['AdaptiveEdgeCache', 'DynamicBurstCap', 'AsyncCommitV2', 'JitteredBackoff', 'TokenBucketV3'];
const RUNBOOKS = ['DrainQueuePlaybook', 'HSMFailoverGuide', 'ShardRebalanceRunbook', 'CircuitResetSOP', 'ShadowModeSwitch'];

export function generateSyntheticBiTemporalCase(seed: number, index: number): SyntheticCase {
  const rand = mulberry32(seed * 9973 + index * 313 + 17);
  const pick = <T,>(arr: T[]) => arr[Math.floor(rand() * arr.length)];

  const clusters = 3 + Math.floor(rand() * 3); // 3..5 clusters -> 18..30 nodes
  const nodes: TemporalNode[] = [];
  const edges: TemporalEdge[] = [];

  const primarySvc = `${pick(SERVICES)}_${index}`;
  const primaryInc = `LatencySpike_${index}`;
  const primaryOld = `${pick(OLD_POLICIES)}_${index}`;
  const primaryNew = `${pick(NEW_POLICIES)}_${index}`;
  const primaryDb = `PrimaryStore_${index}`;
  const primaryDec = `AutoGuardDecision_${index}`;
  const primaryRb = `${pick(RUNBOOKS)}_${index}`;

  const isRetroMode = rand() < 0.35;
  const validAsOf = isRetroMode ? '2026-12-05' : '2026-12-08';
  const knownAsOf = '2026-12-08';

  // Primary cluster (7 nodes, 8 edges)
  nodes.push(
    { id: 'c0_inc', label: 'Incident', name: primaryInc, summary: `High latency incident on ${primarySvc}.`, keywords: ['incident', 'latency', primarySvc.toLowerCase()], x: 80, y: 100 },
    { id: 'c0_svc', label: 'Service', name: primarySvc, summary: `Core service affected by ${primaryInc}.`, keywords: ['service', primarySvc.toLowerCase()], x: 240, y: 100 },
    { id: 'c0_old', label: 'Policy', name: primaryOld, summary: `Retired policy for ${primarySvc}.`, keywords: ['policy', 'legacy'], x: 400, y: 60 },
    { id: 'c0_new', label: 'Policy', name: primaryNew, summary: `Active replacement policy for ${primarySvc}.`, keywords: ['policy', 'active'], x: 400, y: 150 },
    { id: 'c0_dec', label: 'Decision', name: primaryDec, summary: `ADR decision governing ${primarySvc}.`, keywords: ['decision', 'adr'], x: 400, y: 240 },
    { id: 'c0_db', label: 'Service', name: primaryDb, summary: `Stateful database behind ${primarySvc}.`, keywords: ['database', 'store'], x: 580, y: 120 },
    { id: 'c0_rb', label: 'Artifact', name: primaryRb, summary: `SRE mitigation playbook for ${primaryDb}.`, keywords: ['runbook', 'mitigate'], x: 740, y: 180 },
  );

  // Genuine PRNG-driven scenario variation (produces natural variance across seeds)
  const staleSharesIncident = rand() < 0.75;
  const bridgeMentionsMitigate = rand() < 0.33;

  edges.push(
    {
      id: 'e_imp',
      source: 'c0_inc',
      target: 'c0_svc',
      predicate: 'IMPACTS',
      validFrom: '2026-12-04',
      validUntil: null,
      ingestedAt: '2026-12-04',
      author: 'TriageBot',
      evidence: `${primaryInc} raised ${primarySvc} p99 latency 8x.`,
    },
    {
      id: 'e_old_pol',
      source: 'c0_svc',
      target: 'c0_old',
      predicate: 'USES_POLICY',
      validFrom: '2026-11-10',
      validUntil: '2026-12-03',
      ingestedAt: '2026-11-10',
      author: 'PlatformSeed',
      evidence: staleSharesIncident
        ? `${primarySvc} used ${primaryOld} before Dec 3 cutover during ${primaryInc} baseline.`
        : `Prior ${primaryOld} setting applied before Dec 3 cutover.`,
      supersededBy: 'e_new_pol',
    },
    {
      id: 'e_new_pol',
      source: 'c0_svc',
      target: 'c0_new',
      predicate: 'USES_POLICY',
      validFrom: '2026-12-03',
      validUntil: null,
      ingestedAt: '2026-12-03',
      author: 'ReleaseBot',
      evidence: `Rollout replaced ${primaryOld} with ${primaryNew} on ${primarySvc}.`,
    },
    {
      id: 'e_old_sh',
      source: 'c0_old',
      target: 'c0_db',
      predicate: 'SHIELDS',
      validFrom: '2026-11-10',
      validUntil: '2026-12-03',
      ingestedAt: '2026-11-10',
      author: 'PlatformSeed',
      evidence: staleSharesIncident
        ? `${primaryOld} shielded ${primaryDb} from ${primarySvc} retry load before Dec 3.`
        : `Historical shield buffer expired Dec 3.`,
      supersededBy: 'e_sat',
    },
    {
      id: 'e_sat',
      source: 'c0_new',
      target: 'c0_db',
      predicate: 'SATURATES',
      validFrom: '2026-12-03',
      validUntil: null,
      ingestedAt: isRetroMode ? '2026-12-08' : '2026-12-06',
      author: 'TraceBot',
      evidence: `${primaryNew} burst traffic saturated ${primaryDb} IOPS starting Dec 3.`,
    },
    {
      id: 'e_gov',
      source: 'c0_svc',
      target: 'c0_dec',
      predicate: 'GOVERNED_BY',
      validFrom: '2026-12-04',
      validUntil: null,
      ingestedAt: '2026-12-04',
      author: 'ArchBot',
      evidence: `ADR enforces ${primaryDec} when queue depth spikes.`,
    },
    {
      id: 'e_act',
      source: 'c0_dec',
      target: 'c0_rb',
      predicate: 'ACTIVATES',
      validFrom: '2026-12-04',
      validUntil: null,
      ingestedAt: '2026-12-04',
      author: 'SREBot',
      evidence: bridgeMentionsMitigate
        ? `SRE should mitigate via ${primaryDec} triggering ${primaryRb}.`
        : `${primaryDec} triggers ${primaryRb} automatically.`,
    },
    {
      id: 'e_mit',
      source: 'c0_db',
      target: 'c0_rb',
      predicate: 'MITIGATED_BY',
      validFrom: '2026-12-04',
      validUntil: null,
      ingestedAt: '2026-12-04',
      author: 'SREBot',
      evidence: `${primaryRb} drains ${primaryDb} backlog safely.`,
    },
  );

  // Add noisy distractor clusters so BM25 faces realistic corpus competition
  for (let c = 1; c < clusters; c++) {
    const pfx = `c${c}`;
    const dSvc = `${pick(SERVICES)}Aux_${index}_${c}`;
    const dOld = `${pick(OLD_POLICIES)}Aux_${index}_${c}`;
    const dNew = `${pick(NEW_POLICIES)}Aux_${index}_${c}`;
    const dDb = `AuxDB_${index}_${c}`;
    const dRb = `${pick(RUNBOOKS)}Aux_${index}_${c}`;

    nodes.push(
      { id: `${pfx}_svc`, label: 'Service', name: dSvc, summary: `Auxiliary service ${dSvc}.`, keywords: ['aux', dSvc.toLowerCase()], x: 120, y: 260 },
      { id: `${pfx}_old`, label: 'Policy', name: dOld, summary: `Retired aux policy ${dOld}.`, keywords: ['legacy'], x: 260, y: 260 },
      { id: `${pfx}_new`, label: 'Policy', name: dNew, summary: `Active aux policy ${dNew}.`, keywords: ['policy'], x: 400, y: 310 },
      { id: `${pfx}_db`, label: 'Service', name: dDb, summary: `Auxiliary store ${dDb}.`, keywords: ['store'], x: 560, y: 310 },
      { id: `${pfx}_rb`, label: 'Artifact', name: dRb, summary: `Auxiliary runbook ${dRb}.`, keywords: ['runbook'], x: 700, y: 310 },
    );

    edges.push(
      {
        id: `${pfx}_e1`,
        source: `${pfx}_svc`,
        target: `${pfx}_old`,
        predicate: 'USES_POLICY',
        validFrom: '2026-11-05',
        validUntil: '2026-12-01',
        ingestedAt: '2026-11-05',
        author: 'PlatformSeed',
        evidence: `${dSvc} legacy latency policy ${dOld} retired before ${primaryInc}.`,
        supersededBy: `${pfx}_e2`,
      },
      {
        id: `${pfx}_e2`,
        source: `${pfx}_svc`,
        target: `${pfx}_new`,
        predicate: 'USES_POLICY',
        validFrom: '2026-12-01',
        validUntil: null,
        ingestedAt: '2026-12-01',
        author: 'ReleaseBot',
        evidence: `${dSvc} migrated to ${dNew}.`,
      },
      {
        id: `${pfx}_e3`,
        source: `${pfx}_new`,
        target: `${pfx}_db`,
        predicate: 'WRITES_TO',
        validFrom: '2026-12-01',
        validUntil: null,
        ingestedAt: '2026-12-01',
        author: 'ReleaseBot',
        evidence: `${dNew} persists state to ${dDb}.`,
      },
      {
        id: `${pfx}_e4`,
        source: `${pfx}_db`,
        target: `${pfx}_rb`,
        predicate: 'MITIGATED_BY',
        validFrom: '2026-12-01',
        validUntil: null,
        ingestedAt: '2026-12-01',
        author: 'SREBot',
        evidence: `${dRb} recovers ${dDb} latency.`,
      },
    );
  }

  return {
    nodes,
    edges,
    query: `Why did ${primaryInc} hit ${primarySvc} latency and how should SRE mitigate it?`,
    seedIds: ['c0_inc', 'c0_svc'],
    validAsOf,
    knownAsOf,
    requiredBridgeEdgeId: 'e_act',
    forbiddenEdgeIds: ['e_old_pol', 'e_old_sh'],
    tokenBudget: 165,
  };
}

/**
 * Runs a deterministic seeded multi-scenario stress benchmark comparing
 * Okapi BM25 Flat RAG vs. fkskyo (Bi-Temporal + Directed PPR + TOON).
 */
export function runSeededStressBenchmark(
  seeds: number[] = [7, 11, 202],
  casesPerSeed = 40,
): StressBenchmarkReport {
  const started = performance.now();
  const rows: SeedBenchmarkRow[] = [];

  let totalScenarios = 0;
  let totalFkClean = 0;
  let totalBm25Clean = 0;
  let totalFkStale = 0;
  let totalBm25Stale = 0;
  let totalFkBridge = 0;
  let totalBm25Bridge = 0;
  let totalSavings = 0;

  for (const seed of seeds) {
    let nodesSum = 0;
    let edgesSum = 0;
    let fkClean = 0;
    let bmClean = 0;
    let fkStale = 0;
    let bmStale = 0;
    let fkBridge = 0;
    let bmBridge = 0;
    let savingsSum = 0;

    for (let i = 0; i < casesPerSeed; i++) {
      const sc = generateSyntheticBiTemporalCase(seed, i);
      nodesSum += sc.nodes.length;
      edgesSum += sc.edges.length;

      const compiled = compileAgentContext({
        nodes: sc.nodes,
        edges: sc.edges,
        taskQuery: sc.query,
        fallbackSeedIds: sc.seedIds,
        validAsOf: sc.validAsOf,
        knownAsOf: sc.knownAsOf,
        tokenBudget: sc.tokenBudget,
      });

      const fkEdgeIds = new Set(compiled.packedFacts.map((f) => f.edge.id));
      const bmEdgeIds = new Set(compiled.flatRagBaseline.facts.map((f) => f.edge.id));

      const fkHasStale = sc.forbiddenEdgeIds.some((id) => fkEdgeIds.has(id));
      const bmHasStale = sc.forbiddenEdgeIds.some((id) => bmEdgeIds.has(id));

      const fkHasBridge = fkEdgeIds.has(sc.requiredBridgeEdgeId) || fkEdgeIds.has('e_mit');
      const bmHasBridge = bmEdgeIds.has(sc.requiredBridgeEdgeId) || bmEdgeIds.has('e_mit');

      if (fkHasStale) fkStale += 1;
      if (bmHasStale) bmStale += 1;
      if (fkHasBridge) fkBridge += 1;
      if (bmHasBridge) bmBridge += 1;
      if (!fkHasStale && fkHasBridge) fkClean += 1;
      if (!bmHasStale && bmHasBridge) bmClean += 1;
      savingsSum += compiled.formatSavingsPercent;
    }

    rows.push({
      seed,
      scenarios: casesPerSeed,
      avgNodes: Number((nodesSum / casesPerSeed).toFixed(1)),
      avgEdges: Number((edgesSum / casesPerSeed).toFixed(1)),
      fkskyoCleanPass: fkClean,
      bm25CleanPass: bmClean,
      fkskyoStaleLeaks: fkStale,
      bm25StaleLeaks: bmStale,
      fkskyoBridgeRecall: fkBridge,
      bm25BridgeRecall: bmBridge,
      avgToonSavingsPct: Math.round(savingsSum / casesPerSeed),
    });

    totalScenarios += casesPerSeed;
    totalFkClean += fkClean;
    totalBm25Clean += bmClean;
    totalFkStale += fkStale;
    totalBm25Stale += bmStale;
    totalFkBridge += fkBridge;
    totalBm25Bridge += bmBridge;
    totalSavings += savingsSum;
  }

  return {
    engineSource: 'local-bootstrap',
    totalScenarios,
    elapsedMs: Number((performance.now() - started).toFixed(1)),
    fkskyoCleanRatePct: Math.round((totalFkClean / Math.max(1, totalScenarios)) * 100),
    bm25CleanRatePct: Math.round((totalBm25Clean / Math.max(1, totalScenarios)) * 100),
    fkskyoStaleRatePct: Math.round((totalFkStale / Math.max(1, totalScenarios)) * 100),
    bm25StaleRatePct: Math.round((totalBm25Stale / Math.max(1, totalScenarios)) * 100),
    fkskyoBridgeRatePct: Math.round((totalFkBridge / Math.max(1, totalScenarios)) * 100),
    bm25BridgeRatePct: Math.round((totalBm25Bridge / Math.max(1, totalScenarios)) * 100),
    avgToonSavingsPct: Math.round(totalSavings / Math.max(1, totalScenarios)),
    rows,
  };
}

export type ActiveEdgeResolver = (
  nodes: TemporalNode[],
  edges: TemporalEdge[],
  validAsOf: string,
  knownAsOf: string,
) => Promise<TemporalEdge[]>;

/**
 * Runs the 120-scenario seeded benchmark where EVERY scenario is synced and queried
 * directly through `@relate/relate-wasm` (`engineSource === 'relate-wasm'`),
 * passing Cypher-materialized relationship rows directly into Directed PPR.
 */
export async function runSeededStressBenchmarkWithRelate(
  resolveActiveEdges: ActiveEdgeResolver,
  seeds: number[] = [7, 11, 202],
  casesPerSeed = 40,
): Promise<StressBenchmarkReport> {
  const started = performance.now();
  const rows: SeedBenchmarkRow[] = [];

  let totalScenarios = 0;
  let totalFkClean = 0;
  let totalBm25Clean = 0;
  let totalFkStale = 0;
  let totalBm25Stale = 0;
  let totalFkBridge = 0;
  let totalBm25Bridge = 0;
  let totalSavings = 0;

  for (const seed of seeds) {
    let nodesSum = 0;
    let edgesSum = 0;
    let fkClean = 0;
    let bmClean = 0;
    let fkStale = 0;
    let bmStale = 0;
    let fkBridge = 0;
    let bmBridge = 0;
    let savingsSum = 0;

    for (let i = 0; i < casesPerSeed; i++) {
      const sc = generateSyntheticBiTemporalCase(seed, i);
      nodesSum += sc.nodes.length;
      edgesSum += sc.edges.length;

      const wasmActiveEdges = await resolveActiveEdges(
        sc.nodes,
        sc.edges,
        sc.validAsOf,
        sc.knownAsOf,
      );

      const compiled = compileAgentContext({
        nodes: sc.nodes,
        edges: sc.edges,
        taskQuery: sc.query,
        fallbackSeedIds: sc.seedIds,
        validAsOf: sc.validAsOf,
        knownAsOf: sc.knownAsOf,
        tokenBudget: sc.tokenBudget,
        wasmActiveEdges,
      });

      if (compiled.engineSource !== 'relate-wasm') {
        throw new Error(`Expected relate-wasm engineSource on seed ${seed} case ${i}`);
      }

      const fkEdgeIds = new Set(compiled.packedFacts.map((f) => f.edge.id));
      const bmEdgeIds = new Set(compiled.flatRagBaseline.facts.map((f) => f.edge.id));

      const fkHasStale = sc.forbiddenEdgeIds.some((id) => fkEdgeIds.has(id));
      const bmHasStale = sc.forbiddenEdgeIds.some((id) => bmEdgeIds.has(id));

      const fkHasBridge = fkEdgeIds.has(sc.requiredBridgeEdgeId) || fkEdgeIds.has('e_mit');
      const bmHasBridge = bmEdgeIds.has(sc.requiredBridgeEdgeId) || bmEdgeIds.has('e_mit');

      if (fkHasStale) fkStale += 1;
      if (bmHasStale) bmStale += 1;
      if (fkHasBridge) fkBridge += 1;
      if (bmHasBridge) bmBridge += 1;
      if (!fkHasStale && fkHasBridge) fkClean += 1;
      if (!bmHasStale && bmHasBridge) bmClean += 1;
      savingsSum += compiled.formatSavingsPercent;
    }

    rows.push({
      seed,
      scenarios: casesPerSeed,
      avgNodes: Number((nodesSum / casesPerSeed).toFixed(1)),
      avgEdges: Number((edgesSum / casesPerSeed).toFixed(1)),
      fkskyoCleanPass: fkClean,
      bm25CleanPass: bmClean,
      fkskyoStaleLeaks: fkStale,
      bm25StaleLeaks: bmStale,
      fkskyoBridgeRecall: fkBridge,
      bm25BridgeRecall: bmBridge,
      avgToonSavingsPct: Math.round(savingsSum / casesPerSeed),
    });

    totalScenarios += casesPerSeed;
    totalFkClean += fkClean;
    totalBm25Clean += bmClean;
    totalFkStale += fkStale;
    totalBm25Stale += bmStale;
    totalFkBridge += fkBridge;
    totalBm25Bridge += bmBridge;
    totalSavings += savingsSum;
  }

  return {
    engineSource: 'relate-wasm',
    totalScenarios,
    elapsedMs: Number((performance.now() - started).toFixed(1)),
    fkskyoCleanRatePct: Math.round((totalFkClean / Math.max(1, totalScenarios)) * 100),
    bm25CleanRatePct: Math.round((totalBm25Clean / Math.max(1, totalScenarios)) * 100),
    fkskyoStaleRatePct: Math.round((totalFkStale / Math.max(1, totalScenarios)) * 100),
    bm25StaleRatePct: Math.round((totalBm25Stale / Math.max(1, totalScenarios)) * 100),
    fkskyoBridgeRatePct: Math.round((totalFkBridge / Math.max(1, totalScenarios)) * 100),
    bm25BridgeRatePct: Math.round((totalBm25Bridge / Math.max(1, totalScenarios)) * 100),
    avgToonSavingsPct: Math.round(totalSavings / Math.max(1, totalScenarios)),
    rows,
  };
}
