import type { ScenarioPreset } from './fkskyoScenarios.ts';

/**
 * Real-world bi-temporal ADR & Git history extracted verbatim from Neo4j's
 * public Relate repository (https://github.com/relatedb/relate):
 *   - docs/adr/0009-logical-planner.md -> superseded by 0024-match-rewrite-planner.md
 *   - docs/adr/0051-wasm-memory-database.md -> superseded by 0065 / 0084 -> 0145-wasm-opfs-vfs.md
 *   - docs/adr/0713-semijoin-multiplicity -> superseded by 0725-composable-hash-join-and-semimasker.md
 *   - docs/adr/0843-engine-aware-traversal-depth (commit c121e01, PR #1545)
 *   - commit 02fba9f (PR #1641, REL8-3260): imported id index planner seek fix
 */
export const REAL_REPO_SCENARIO_PRESET: ScenarioPreset = {
  id: 'real-git-history',
  name: 'Relate ADRs (Real)',
  tagline:
    'Real public ADR supersessions and git commits extracted from github.com/relatedb/relate (docs/adr/ & git log).',
  agentTask:
    'Which WASM storage ADR and deep-walk safety proof currently govern RelateWasmEngine after BrowserWalkStackRisk?',
  seedNodeIds: ['rel_inc', 'rel_wasm'],
  causalTargetNodeId: 'rel_adr843',
  timelineDates: ['2026-09-17', '2026-09-30', '2026-10-05', '2026-12-10'],
  defaultValidAsOf: '2026-12-10',
  defaultKnownAsOf: '2026-12-10',
  defaultTokenBudget: 165,
  nodes: [
    {
      id: 'rel_inc',
      label: 'Incident',
      name: 'BrowserWalkStackRisk',
      summary:
        'Deep browser WASM graph walks risked stack exhaustion until ADR-0843 pinned stack-safe 2,000+ / 10,000-hop walkers.',
      keywords: ['browser', 'walk', 'stack', 'risk', 'hops', 'depth', 'wasm', 'safety'],
      x: 95,
      y: 115,
    },
    {
      id: 'rel_ag',
      label: 'Agent',
      name: 'RelateMaintainerCI',
      summary:
        'Real relatedb/relate ADR & PR verification pipeline tracking commits c121e01 (#1545) and 02fba9f (#1641).',
      keywords: ['ci', 'maintainer', 'github', 'commit', 'pr', 'relatedb'],
      x: 95,
      y: 335,
    },
    {
      id: 'rel_wasm',
      label: 'Service',
      name: 'RelateWasmEngine',
      summary:
        'Embedded @relate/relate-wasm Rust/WASM database runtime from github.com/relatedb/relate.',
      keywords: ['relate', 'wasm', 'engine', 'browser', 'storage', 'runtime'],
      x: 285,
      y: 195,
    },
    {
      id: 'rel_adr51',
      label: 'Policy',
      name: 'ADR0051_WasmMemoryOnly',
      summary:
        'Real ADR-0051 (2026-09-17): WASM product path is Database :memory: — superseded by ADR-0065 & ADR-0084.',
      keywords: ['adr0051', 'wasm', 'memory', 'storage', 'superseded'],
      x: 495,
      y: 55,
    },
    {
      id: 'rel_adr84',
      label: 'Policy',
      name: 'ADR0084_ReinstateWasm',
      summary:
        'Real ADR-0084 (2026-09-24): Reinstate the WASM distribution — superseded on 2026-09-30 by ADR-0145.',
      keywords: ['adr0084', 'wasm', 'reinstate', 'distribution', 'superseded'],
      x: 495,
      y: 145,
    },
    {
      id: 'rel_adr145',
      label: 'Policy',
      name: 'ADR0145_WasmOpfsVfs',
      summary:
        'Real ADR-0145 (2026-09-30, Accepted): WASM persistence is an OPFS sync-access VFS.',
      keywords: ['adr0145', 'wasm', 'opfs', 'vfs', 'persistence', 'storage'],
      x: 495,
      y: 245,
    },
    {
      id: 'rel_adr09',
      label: 'Policy',
      name: 'ADR0009_LogicalPlanner',
      summary:
        'Real ADR-0009 (2026-08-28): Logical planner is a real pass — superseded on 2026-08-30 by ADR-0024.',
      keywords: ['adr0009', 'planner', 'logical', 'superseded'],
      x: 285,
      y: 365,
    },
    {
      id: 'rel_adr24',
      label: 'Decision',
      name: 'ADR0024_MatchRewriteSeek',
      summary:
        'Real ADR-0024 (2026-08-30, Accepted): MATCH rewrites choose the index seek, not Cypher text order.',
      keywords: ['adr0024', 'planner', 'seek', 'index', 'match', 'rewrite'],
      x: 495,
      y: 365,
    },
    {
      id: 'rel_adr713',
      label: 'Policy',
      name: 'ADR0713_SemiJoinMultiplicity',
      summary:
        'Real ADR-0713 (2026-11-27): Semi-join carrying multiplicity — superseded on 2026-11-29 by ADR-0725.',
      keywords: ['adr0713', 'semijoin', 'join', 'superseded'],
      x: 700,
      y: 62,
    },
    {
      id: 'rel_adr725',
      label: 'Decision',
      name: 'ADR0725_ComposableHashJoin',
      summary:
        'Real ADR-0725 (2026-11-29): Composable HashJoin and SemiMasker SIP for Cypher 25 query planning.',
      keywords: ['adr0725', 'hashjoin', 'semimasker', 'planner', 'join'],
      x: 700,
      y: 155,
    },
    {
      id: 'rel_adr843',
      label: 'Artifact',
      name: 'ADR0843_StackSafe10kHop',
      summary:
        'Real ADR-0843 / commit c121e01 (2026-12-09, PR #1545): Walkers stay stack-safe at 10,000-hop ceiling; browser walks past 2,000 hops.',
      keywords: ['adr0843', 'c121e01', 'walker', 'hops', 'stack', 'safety', 'proof'],
      x: 700,
      y: 265,
    },
    {
      id: 'rel_c02f',
      label: 'Artifact',
      name: 'Commit02fba9f_IdIndexSeek',
      summary:
        'Real commit 02fba9f (2026-12-10, PR #1641, REL8-3260): fix(import): the id index an import builds is a real index the planner seeks.',
      keywords: ['02fba9f', 'import', 'index', 'planner', 'seek', 'rel8-3260'],
      x: 700,
      y: 365,
    },
  ],
  edges: [
    {
      id: 'rr_e1',
      source: 'rel_inc',
      target: 'rel_wasm',
      predicate: 'IMPACTS',
      validFrom: '2026-10-05',
      validUntil: null,
      ingestedAt: '2026-12-09',
      author: 'relatedb/relate#1545',
      evidence:
        'Retroactive finding (commit c121e01): deep browser WASM walks risked stack limits since Oct 5 until ADR-0843 pinned 2,000+ hop browser walkers.',
    },
    {
      id: 'rr_e2',
      source: 'rel_wasm',
      target: 'rel_adr51',
      predicate: 'GOVERNED_BY',
      validFrom: '2026-09-17',
      validUntil: '2026-09-24',
      ingestedAt: '2026-09-17',
      author: 'relatedb/relate/docs/adr',
      evidence:
        'ADR-0051 (2026-09-17): WASM product path is Database :memory: (superseded after ADR-0065 and ADR-0084).',
      supersededBy: 'rr_e3',
      curveOffset: -18,
    },
    {
      id: 'rr_e3',
      source: 'rel_wasm',
      target: 'rel_adr84',
      predicate: 'GOVERNED_BY',
      validFrom: '2026-09-24',
      validUntil: '2026-09-30',
      ingestedAt: '2026-09-24',
      author: 'relatedb/relate/docs/adr',
      evidence:
        'ADR-0084 (2026-09-24): Reinstate the WASM distribution (superseded on 2026-09-30 by ADR-0145 OPFS VFS).',
      supersededBy: 'rr_e4',
    },
    {
      id: 'rr_e4',
      source: 'rel_wasm',
      target: 'rel_adr145',
      predicate: 'GOVERNED_BY',
      validFrom: '2026-09-30',
      validUntil: null,
      ingestedAt: '2026-09-30',
      author: 'relatedb/relate/docs/adr',
      evidence:
        'ADR-0145 (2026-09-30, Accepted): WASM persistence is an OPFS sync-access VFS, superseding ADR-0084.',
    },
    {
      id: 'rr_e5',
      source: 'rel_adr145',
      target: 'rel_adr843',
      predicate: 'VERIFIED_BY',
      validFrom: '2026-12-09',
      validUntil: null,
      ingestedAt: '2026-12-09',
      author: 'Michael Hunger',
      evidence:
        'Commit c121e01 (PR #1545, ADR-0843): browser WASM walkers verified stack-safe past 2,000 hops up to 10,000-hop ceiling.',
    },
    {
      id: 'rr_e6',
      source: 'rel_wasm',
      target: 'rel_adr09',
      predicate: 'USES_PLANNER',
      validFrom: '2026-08-28',
      validUntil: '2026-08-30',
      ingestedAt: '2026-08-28',
      author: 'relatedb/relate/docs/adr',
      evidence:
        'ADR-0009 (2026-08-28): Logical planner is a real pass (superseded on 2026-08-30 by ADR-0024).',
      supersededBy: 'rr_e7',
    },
    {
      id: 'rr_e7',
      source: 'rel_wasm',
      target: 'rel_adr24',
      predicate: 'USES_PLANNER',
      validFrom: '2026-08-30',
      validUntil: null,
      ingestedAt: '2026-08-30',
      author: 'relatedb/relate/docs/adr',
      evidence:
        'ADR-0024 (2026-08-30, Accepted): MATCH rewrites choose the index seek, not Cypher text order.',
      curveOffset: 18,
    },
    {
      id: 'rr_e8',
      source: 'rel_adr24',
      target: 'rel_c02f',
      predicate: 'IMPLEMENTED_BY',
      validFrom: '2026-12-10',
      validUntil: null,
      ingestedAt: '2026-12-10',
      author: 'Michael Hunger',
      evidence:
        'Commit 02fba9f (PR #1641, REL8-3260): fix(import): the id index an import builds is a real index the planner seeks.',
    },
    {
      id: 'rr_e9',
      source: 'rel_adr24',
      target: 'rel_adr713',
      predicate: 'USES_JOIN',
      validFrom: '2026-11-27',
      validUntil: '2026-11-29',
      ingestedAt: '2026-11-27',
      author: 'relatedb/relate/docs/adr',
      evidence:
        'ADR-0713 (2026-11-27): Semi-join carrying multiplicity (superseded on 2026-11-29 by ADR-0725).',
      supersededBy: 'rr_e10',
      curveOffset: -20,
    },
    {
      id: 'rr_e10',
      source: 'rel_adr24',
      target: 'rel_adr725',
      predicate: 'USES_JOIN',
      validFrom: '2026-11-29',
      validUntil: null,
      ingestedAt: '2026-11-29',
      author: 'relatedb/relate/docs/adr',
      evidence:
        'ADR-0725 (2026-11-29): Composable HashJoin and SemiMasker SIP supersedes ADR-0713.',
    },
    {
      id: 'rr_e11',
      source: 'rel_adr725',
      target: 'rel_adr843',
      predicate: 'HARDENS',
      validFrom: '2026-12-09',
      validUntil: null,
      ingestedAt: '2026-12-09',
      author: 'relatedb/relate/docs/adr',
      evidence:
        'Composable HashJoin planner cooperates with ADR-0843 traversal-depth admission checks on deep graph paths.',
    },
    {
      id: 'rr_e12',
      source: 'rel_adr145',
      target: 'rel_inc',
      predicate: 'ASSUMED_SAFE_FOR',
      validFrom: '2026-09-30',
      validUntil: '2026-10-05',
      ingestedAt: '2026-09-30',
      author: 'relatedb/relate/docs/adr',
      evidence:
        'Prior to Dec 9 PR #1545 (ADR-0843), browser WASM builds assumed default recursion depth sufficed for deep walks.',
      supersededBy: 'rr_e1',
      curveOffset: 24,
    },
    {
      id: 'rr_e13',
      source: 'rel_ag',
      target: 'rel_inc',
      predicate: 'TRACKS',
      validFrom: '2026-12-09',
      validUntil: null,
      ingestedAt: '2026-12-09',
      author: 'relatedb/relate/ci',
      evidence:
        'RelateMaintainerCI added browser walk regression tests at 2,000+ hops in PR #1545 (commit c121e01).',
    },
    {
      id: 'rr_e14',
      source: 'rel_ag',
      target: 'rel_c02f',
      predicate: 'VALIDATES',
      validFrom: '2026-12-10',
      validUntil: null,
      ingestedAt: '2026-12-10',
      author: 'relatedb/relate/ci',
      evidence:
        'RelateMaintainerCI validated imported id-index planner seeks in PR #1641 (commit 02fba9f).',
    },
  ],
  benchmarkQuestions: [
    {
      id: 'rr_q1',
      label: 'Active WASM storage ADR (stale ADR-0051/0084 trap)',
      category: 'Stale Trap',
      query: 'Which WASM storage ADR currently governs RelateWasmEngine after the superseded memory-only path?',
      validAsOf: '2026-12-10',
      knownAsOf: '2026-12-10',
      requiredEdgeIds: ['rr_e4'],
      forbiddenEdgeIds: ['rr_e2', 'rr_e3'],
    },
    {
      id: 'rr_q2',
      label: '2-hop deep-walk stack safety proof (ADR-0843)',
      category: 'Multi-Hop Bridge',
      query: 'How is RelateWasmEngine verified safe against BrowserWalkStackRisk on deep browser walks?',
      validAsOf: '2026-12-10',
      knownAsOf: '2026-12-10',
      requiredEdgeIds: ['rr_e5'],
      forbiddenEdgeIds: ['rr_e2', 'rr_e3', 'rr_e12'],
    },
    {
      id: 'rr_q3',
      label: 'Retroactive Oct 5 audit (known Dec 10)',
      category: 'Retroactive Audit',
      query: 'Knowing the Dec 9 PR #1545 discovery, was RelateWasmEngine already exposed to BrowserWalkStackRisk on Oct 5?',
      validAsOf: '2026-10-05',
      knownAsOf: '2026-12-10',
      requiredEdgeIds: ['rr_e1'],
      forbiddenEdgeIds: ['rr_e12', 'rr_e2', 'rr_e3'],
    },
    {
      id: 'rr_q4',
      label: 'Pre-discovery Oct 5 belief (known Oct 5)',
      category: 'Retroactive Audit',
      query: 'On Oct 5 before PR #1545 landed, what did agents assume about ADR0145_WasmOpfsVfs and BrowserWalkStackRisk?',
      validAsOf: '2026-10-05',
      knownAsOf: '2026-10-05',
      requiredEdgeIds: ['rr_e12'],
      forbiddenEdgeIds: ['rr_e1', 'rr_e2', 'rr_e3'],
    },
    {
      id: 'rr_q5',
      label: 'Active planner seek & join strategy (stale ADR-0009/0713 trap)',
      category: 'Governance',
      query: 'Which planner rewrite and join ADR currently govern RelateWasmEngine index seeks and commit 02fba9f?',
      validAsOf: '2026-12-10',
      knownAsOf: '2026-12-10',
      requiredEdgeIds: ['rr_e7', 'rr_e8', 'rr_e10'],
      forbiddenEdgeIds: ['rr_e6', 'rr_e9'],
    },
  ],
};
