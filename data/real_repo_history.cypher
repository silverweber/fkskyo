// fkskyo — Real-World Bi-Temporal ADR & Git History from github.com/relatedb/relate (12 Nodes / 14 Edges)
// Load via Relate CLI: relate query --database real-git-history.rl -f data/real_repo_history.cypher
// Verify active bi-temporal edges:
//   MATCH (s)-[r]->(t) WHERE r.ingested_at <= '2026-12-10' AND r.valid_from <= '2026-12-10'
//   AND (r.valid_until IS NULL OR r.valid_until > '2026-12-10' OR r.invalidated_at > '2026-12-10')
//   RETURN s.name AS src, type(r) AS rel, t.name AS dst

MERGE (rel_inc:Incident {id: 'rel_inc'})
SET rel_inc.name = 'BrowserWalkStackRisk', rel_inc.summary = 'Deep browser WASM graph walks risked stack exhaustion until ADR-0843 pinned stack-safe 2,000+ / 10,000-hop walkers.'
MERGE (rel_ag:Agent {id: 'rel_ag'})
SET rel_ag.name = 'RelateMaintainerCI', rel_ag.summary = 'Real relatedb/relate ADR & PR verification pipeline tracking commits c121e01 (#1545) and 02fba9f (#1641).'
MERGE (rel_wasm:Service {id: 'rel_wasm'})
SET rel_wasm.name = 'RelateWasmEngine', rel_wasm.summary = 'Embedded @relate/relate-wasm Rust/WASM database runtime from github.com/relatedb/relate.'
MERGE (rel_adr51:Policy {id: 'rel_adr51'})
SET rel_adr51.name = 'ADR0051_WasmMemoryOnly', rel_adr51.summary = 'Real ADR-0051 (2026-09-17): WASM product path is Database :memory: — superseded by ADR-0065 & ADR-0084.'
MERGE (rel_adr84:Policy {id: 'rel_adr84'})
SET rel_adr84.name = 'ADR0084_ReinstateWasm', rel_adr84.summary = 'Real ADR-0084 (2026-09-24): Reinstate the WASM distribution — superseded on 2026-09-30 by ADR-0145.'
MERGE (rel_adr145:Policy {id: 'rel_adr145'})
SET rel_adr145.name = 'ADR0145_WasmOpfsVfs', rel_adr145.summary = 'Real ADR-0145 (2026-09-30, Accepted): WASM persistence is an OPFS sync-access VFS.'
MERGE (rel_adr09:Policy {id: 'rel_adr09'})
SET rel_adr09.name = 'ADR0009_LogicalPlanner', rel_adr09.summary = 'Real ADR-0009 (2026-08-28): Logical planner is a real pass — superseded on 2026-08-30 by ADR-0024.'
MERGE (rel_adr24:Decision {id: 'rel_adr24'})
SET rel_adr24.name = 'ADR0024_MatchRewriteSeek', rel_adr24.summary = 'Real ADR-0024 (2026-08-30, Accepted): MATCH rewrites choose the index seek, not Cypher text order.'
MERGE (rel_adr713:Policy {id: 'rel_adr713'})
SET rel_adr713.name = 'ADR0713_SemiJoinMultiplicity', rel_adr713.summary = 'Real ADR-0713 (2026-11-27): Semi-join carrying multiplicity — superseded on 2026-11-29 by ADR-0725.'
MERGE (rel_adr725:Decision {id: 'rel_adr725'})
SET rel_adr725.name = 'ADR0725_ComposableHashJoin', rel_adr725.summary = 'Real ADR-0725 (2026-11-29): Composable HashJoin and SemiMasker SIP for Cypher 25 query planning.'
MERGE (rel_adr843:Artifact {id: 'rel_adr843'})
SET rel_adr843.name = 'ADR0843_StackSafe10kHop', rel_adr843.summary = 'Real ADR-0843 / commit c121e01 (2026-12-09, PR #1545): Walkers stay stack-safe at 10,000-hop ceiling; browser walks past 2,000 hops.'
MERGE (rel_c02f:Artifact {id: 'rel_c02f'})
SET rel_c02f.name = 'Commit02fba9f_IdIndexSeek', rel_c02f.summary = 'Real commit 02fba9f (2026-12-10, PR #1641, REL8-3260): fix(import): the id index an import builds is a real index the planner seeks.'
MERGE (rel_inc)-[r_rr_e1:IMPACTS {id: 'rr_e1'}]->(rel_wasm)
SET r_rr_e1.valid_from = '2026-10-05', r_rr_e1.ingested_at = '2026-12-09', r_rr_e1.author = 'relatedb/relate#1545', r_rr_e1.evidence = 'Retroactive finding (commit c121e01): deep browser WASM walks risked stack limits since Oct 5 until ADR-0843 pinned 2,000+ hop browser walkers.'
MERGE (rel_wasm)-[r_rr_e2:GOVERNED_BY {id: 'rr_e2'}]->(rel_adr51)
SET r_rr_e2.valid_from = '2026-09-17', r_rr_e2.ingested_at = '2026-09-17', r_rr_e2.author = 'relatedb/relate/docs/adr', r_rr_e2.evidence = 'ADR-0051 (2026-09-17): WASM product path is Database :memory: (superseded after ADR-0065 and ADR-0084).', r_rr_e2.valid_until = '2026-09-24', r_rr_e2.invalidated_at = '2026-09-24', r_rr_e2.superseded_by = 'rr_e3'
MERGE (rel_wasm)-[r_rr_e3:GOVERNED_BY {id: 'rr_e3'}]->(rel_adr84)
SET r_rr_e3.valid_from = '2026-09-24', r_rr_e3.ingested_at = '2026-09-24', r_rr_e3.author = 'relatedb/relate/docs/adr', r_rr_e3.evidence = 'ADR-0084 (2026-09-24): Reinstate the WASM distribution (superseded on 2026-09-30 by ADR-0145 OPFS VFS).', r_rr_e3.valid_until = '2026-09-30', r_rr_e3.invalidated_at = '2026-09-30', r_rr_e3.superseded_by = 'rr_e4'
MERGE (rel_wasm)-[r_rr_e4:GOVERNED_BY {id: 'rr_e4'}]->(rel_adr145)
SET r_rr_e4.valid_from = '2026-09-30', r_rr_e4.ingested_at = '2026-09-30', r_rr_e4.author = 'relatedb/relate/docs/adr', r_rr_e4.evidence = 'ADR-0145 (2026-09-30, Accepted): WASM persistence is an OPFS sync-access VFS, superseding ADR-0084.'
MERGE (rel_adr145)-[r_rr_e5:VERIFIED_BY {id: 'rr_e5'}]->(rel_adr843)
SET r_rr_e5.valid_from = '2026-12-09', r_rr_e5.ingested_at = '2026-12-09', r_rr_e5.author = 'Michael Hunger', r_rr_e5.evidence = 'Commit c121e01 (PR #1545, ADR-0843): browser WASM walkers verified stack-safe past 2,000 hops up to 10,000-hop ceiling.'
MERGE (rel_wasm)-[r_rr_e6:USES_PLANNER {id: 'rr_e6'}]->(rel_adr09)
SET r_rr_e6.valid_from = '2026-08-28', r_rr_e6.ingested_at = '2026-08-28', r_rr_e6.author = 'relatedb/relate/docs/adr', r_rr_e6.evidence = 'ADR-0009 (2026-08-28): Logical planner is a real pass (superseded on 2026-08-30 by ADR-0024).', r_rr_e6.valid_until = '2026-08-30', r_rr_e6.invalidated_at = '2026-08-30', r_rr_e6.superseded_by = 'rr_e7'
MERGE (rel_wasm)-[r_rr_e7:USES_PLANNER {id: 'rr_e7'}]->(rel_adr24)
SET r_rr_e7.valid_from = '2026-08-30', r_rr_e7.ingested_at = '2026-08-30', r_rr_e7.author = 'relatedb/relate/docs/adr', r_rr_e7.evidence = 'ADR-0024 (2026-08-30, Accepted): MATCH rewrites choose the index seek, not Cypher text order.'
MERGE (rel_adr24)-[r_rr_e8:IMPLEMENTED_BY {id: 'rr_e8'}]->(rel_c02f)
SET r_rr_e8.valid_from = '2026-12-10', r_rr_e8.ingested_at = '2026-12-10', r_rr_e8.author = 'Michael Hunger', r_rr_e8.evidence = 'Commit 02fba9f (PR #1641, REL8-3260): fix(import): the id index an import builds is a real index the planner seeks.'
MERGE (rel_adr24)-[r_rr_e9:USES_JOIN {id: 'rr_e9'}]->(rel_adr713)
SET r_rr_e9.valid_from = '2026-11-27', r_rr_e9.ingested_at = '2026-11-27', r_rr_e9.author = 'relatedb/relate/docs/adr', r_rr_e9.evidence = 'ADR-0713 (2026-11-27): Semi-join carrying multiplicity (superseded on 2026-11-29 by ADR-0725).', r_rr_e9.valid_until = '2026-11-29', r_rr_e9.invalidated_at = '2026-11-29', r_rr_e9.superseded_by = 'rr_e10'
MERGE (rel_adr24)-[r_rr_e10:USES_JOIN {id: 'rr_e10'}]->(rel_adr725)
SET r_rr_e10.valid_from = '2026-11-29', r_rr_e10.ingested_at = '2026-11-29', r_rr_e10.author = 'relatedb/relate/docs/adr', r_rr_e10.evidence = 'ADR-0725 (2026-11-29): Composable HashJoin and SemiMasker SIP supersedes ADR-0713.'
MERGE (rel_adr725)-[r_rr_e11:HARDENS {id: 'rr_e11'}]->(rel_adr843)
SET r_rr_e11.valid_from = '2026-12-09', r_rr_e11.ingested_at = '2026-12-09', r_rr_e11.author = 'relatedb/relate/docs/adr', r_rr_e11.evidence = 'Composable HashJoin planner cooperates with ADR-0843 traversal-depth admission checks on deep graph paths.'
MERGE (rel_adr145)-[r_rr_e12:ASSUMED_SAFE_FOR {id: 'rr_e12'}]->(rel_inc)
SET r_rr_e12.valid_from = '2026-09-30', r_rr_e12.ingested_at = '2026-09-30', r_rr_e12.author = 'relatedb/relate/docs/adr', r_rr_e12.evidence = 'Prior to Dec 9 PR #1545 (ADR-0843), browser WASM builds assumed default recursion depth sufficed for deep walks.', r_rr_e12.valid_until = '2026-10-05', r_rr_e12.invalidated_at = '2026-12-09', r_rr_e12.superseded_by = 'rr_e1'
MERGE (rel_ag)-[r_rr_e13:TRACKS {id: 'rr_e13'}]->(rel_inc)
SET r_rr_e13.valid_from = '2026-12-09', r_rr_e13.ingested_at = '2026-12-09', r_rr_e13.author = 'relatedb/relate/ci', r_rr_e13.evidence = 'RelateMaintainerCI added browser walk regression tests at 2,000+ hops in PR #1545 (commit c121e01).'
MERGE (rel_ag)-[r_rr_e14:VALIDATES {id: 'rr_e14'}]->(rel_c02f)
SET r_rr_e14.valid_from = '2026-12-10', r_rr_e14.ingested_at = '2026-12-10', r_rr_e14.author = 'relatedb/relate/ci', r_rr_e14.evidence = 'RelateMaintainerCI validated imported id-index planner seeks in PR #1641 (commit 02fba9f).'
