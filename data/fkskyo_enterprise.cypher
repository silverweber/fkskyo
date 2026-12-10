// fkskyo — Single-Statement Idempotent Bi-Temporal Graph Seed (60 Nodes / 96 Edges)
// Load via Relate CLI: relate query --database fkskyo_enterprise.rl -f data/fkskyo_enterprise.cypher
// Verify active bi-temporal edges:
//   MATCH (s)-[r]->(t) WHERE r.ingested_at <= '2026-12-08' AND r.valid_from <= '2026-12-08'
//   AND (r.valid_until IS NULL OR r.valid_until > '2026-12-08' OR r.invalidated_at > '2026-12-08')
//   RETURN s.name AS src, type(r) AS rel, t.name AS dst LIMIT 16

MERGE (ent_pay_inc:Incident {id: 'ent_pay_inc'})
SET ent_pay_inc.name = 'RegionFailoverAlert', ent_pay_inc.summary = 'RegionFailoverAlert observed on PaymentOrchestrator during Dec 7 traffic surge.'
MERGE (ent_pay_ag:Agent {id: 'ent_pay_ag'})
SET ent_pay_ag.name = 'PaymentsSREBot', ent_pay_ag.summary = 'Autonomous agent monitoring PaymentOrchestrator via Relate MCP.'
MERGE (ent_pay_svc:Service {id: 'ent_pay_svc'})
SET ent_pay_svc.name = 'PaymentOrchestrator', ent_pay_svc.summary = 'Production microservice handling payments signing failover.'
MERGE (ent_pay_old:Policy {id: 'ent_pay_old'})
SET ent_pay_old.name = 'LegacySignerV1', ent_pay_old.summary = 'Retired policy superseded on Dec 3 (PaymentOrchestrator).'
MERGE (ent_pay_new:Policy {id: 'ent_pay_new'})
SET ent_pay_new.name = 'RegionalKMSV3', ent_pay_new.summary = 'Active replacement policy for PaymentOrchestrator rolled out Dec 3.'
MERGE (ent_pay_dec:Decision {id: 'ent_pay_dec'})
SET ent_pay_dec.name = 'EnforceHSMQuorum', ent_pay_dec.summary = 'ADR decision governing PaymentOrchestrator failover behavior.'
MERGE (ent_pay_db:Service {id: 'ent_pay_db'})
SET ent_pay_db.name = 'HardwareHSMCluster', ent_pay_db.summary = 'Downstream stateful dependency of PaymentOrchestrator.'
MERGE (ent_pay_rb:Artifact {id: 'ent_pay_rb'})
SET ent_pay_rb.name = 'ZeroDowntimeFailoverRunbook', ent_pay_rb.summary = 'Approved SRE runbook mitigating HardwareHSMCluster degradation.'
MERGE (ent_pay_aud:Policy {id: 'ent_pay_aud'})
SET ent_pay_aud.name = 'SOC2KeyRotationRule', ent_pay_aud.summary = 'Compliance audit requirement enforced on RegionalKMSV3.'
MERGE (ent_pay_mon:Artifact {id: 'ent_pay_mon'})
SET ent_pay_mon.name = 'KMSSignatureProbe', ent_pay_mon.summary = 'Continuous telemetry probe watching PaymentOrchestrator.'
MERGE (ent_iam_inc:Incident {id: 'ent_iam_inc'})
SET ent_iam_inc.name = 'TokenRefreshStorm', ent_iam_inc.summary = 'TokenRefreshStorm observed on IdentityBroker during Dec 7 traffic surge.'
MERGE (ent_iam_ag:Agent {id: 'ent_iam_ag'})
SET ent_iam_ag.name = 'IAMPolicyAgent', ent_iam_ag.summary = 'Autonomous agent monitoring IdentityBroker via Relate MCP.'
MERGE (ent_iam_svc:Service {id: 'ent_iam_svc'})
SET ent_iam_svc.name = 'IdentityBroker', ent_iam_svc.summary = 'Production microservice handling identity token refresh.'
MERGE (ent_iam_old:Policy {id: 'ent_iam_old'})
SET ent_iam_old.name = 'StaticJWTSecret', ent_iam_old.summary = 'Retired policy superseded on Dec 3 (IdentityBroker).'
MERGE (ent_iam_new:Policy {id: 'ent_iam_new'})
SET ent_iam_new.name = 'RotatingOIDCKeys', ent_iam_new.summary = 'Active replacement policy for IdentityBroker rolled out Dec 3.'
MERGE (ent_iam_dec:Decision {id: 'ent_iam_dec'})
SET ent_iam_dec.name = 'ThrottleRefreshBurst', ent_iam_dec.summary = 'ADR decision governing IdentityBroker failover behavior.'
MERGE (ent_iam_db:Service {id: 'ent_iam_db'})
SET ent_iam_db.name = 'SessionRedisCluster', ent_iam_db.summary = 'Downstream stateful dependency of IdentityBroker.'
MERGE (ent_iam_rb:Artifact {id: 'ent_iam_rb'})
SET ent_iam_rb.name = 'OIDCKeyRolloverPlaybook', ent_iam_rb.summary = 'Approved SRE runbook mitigating SessionRedisCluster degradation.'
MERGE (ent_iam_aud:Policy {id: 'ent_iam_aud'})
SET ent_iam_aud.name = 'ZeroTrustTokenRule', ent_iam_aud.summary = 'Compliance audit requirement enforced on RotatingOIDCKeys.'
MERGE (ent_iam_mon:Artifact {id: 'ent_iam_mon'})
SET ent_iam_mon.name = 'AuthLatencyMonitor', ent_iam_mon.summary = 'Continuous telemetry probe watching IdentityBroker.'
MERGE (ent_ldg_inc:Incident {id: 'ent_ldg_inc'})
SET ent_ldg_inc.name = 'ReplicationLagWarn', ent_ldg_inc.summary = 'ReplicationLagWarn observed on SettlementLedger during Dec 7 traffic surge.'
MERGE (ent_ldg_ag:Agent {id: 'ent_ldg_ag'})
SET ent_ldg_ag.name = 'LedgerAuditBot', ent_ldg_ag.summary = 'Autonomous agent monitoring SettlementLedger via Relate MCP.'
MERGE (ent_ldg_svc:Service {id: 'ent_ldg_svc'})
SET ent_ldg_svc.name = 'SettlementLedger', ent_ldg_svc.summary = 'Production microservice handling ledger settlement replication.'
MERGE (ent_ldg_old:Policy {id: 'ent_ldg_old'})
SET ent_ldg_old.name = 'SyncWriteLockV1', ent_ldg_old.summary = 'Retired policy superseded on Dec 3 (SettlementLedger).'
MERGE (ent_ldg_new:Policy {id: 'ent_ldg_new'})
SET ent_ldg_new.name = 'AsyncBatchCommitV2', ent_ldg_new.summary = 'Active replacement policy for SettlementLedger rolled out Dec 3.'
MERGE (ent_ldg_dec:Decision {id: 'ent_ldg_dec'})
SET ent_ldg_dec.name = 'CapBatchWindow50ms', ent_ldg_dec.summary = 'ADR decision governing SettlementLedger failover behavior.'
MERGE (ent_ldg_db:Service {id: 'ent_ldg_db'})
SET ent_ldg_db.name = 'ReplicaWALStore', ent_ldg_db.summary = 'Downstream stateful dependency of SettlementLedger.'
MERGE (ent_ldg_rb:Artifact {id: 'ent_ldg_rb'})
SET ent_ldg_rb.name = 'LedgerLagRecoveryGuide', ent_ldg_rb.summary = 'Approved SRE runbook mitigating ReplicaWALStore degradation.'
MERGE (ent_ldg_aud:Policy {id: 'ent_ldg_aud'})
SET ent_ldg_aud.name = 'SOXIdempotencyRule', ent_ldg_aud.summary = 'Compliance audit requirement enforced on AsyncBatchCommitV2.'
MERGE (ent_ldg_mon:Artifact {id: 'ent_ldg_mon'})
SET ent_ldg_mon.name = 'WALReplicaProbe', ent_ldg_mon.summary = 'Continuous telemetry probe watching SettlementLedger.'
MERGE (ent_frd_inc:Incident {id: 'ent_frd_inc'})
SET ent_frd_inc.name = 'FeatureDriftSpike', ent_frd_inc.summary = 'FeatureDriftSpike observed on RiskScoringEngine during Dec 7 traffic surge.'
MERGE (ent_frd_ag:Agent {id: 'ent_frd_ag'})
SET ent_frd_ag.name = 'FraudModelAgent', ent_frd_ag.summary = 'Autonomous agent monitoring RiskScoringEngine via Relate MCP.'
MERGE (ent_frd_svc:Service {id: 'ent_frd_svc'})
SET ent_frd_svc.name = 'RiskScoringEngine', ent_frd_svc.summary = 'Production microservice handling fraud scoring drift.'
MERGE (ent_frd_old:Policy {id: 'ent_frd_old'})
SET ent_frd_old.name = 'BatchVelocityRules', ent_frd_old.summary = 'Retired policy superseded on Dec 3 (RiskScoringEngine).'
MERGE (ent_frd_new:Policy {id: 'ent_frd_new'})
SET ent_frd_new.name = 'StreamGraphScorer', ent_frd_new.summary = 'Active replacement policy for RiskScoringEngine rolled out Dec 3.'
MERGE (ent_frd_dec:Decision {id: 'ent_frd_dec'})
SET ent_frd_dec.name = 'PinModelShadowMode', ent_frd_dec.summary = 'ADR decision governing RiskScoringEngine failover behavior.'
MERGE (ent_frd_db:Service {id: 'ent_frd_db'})
SET ent_frd_db.name = 'FeatureVectorStore', ent_frd_db.summary = 'Downstream stateful dependency of RiskScoringEngine.'
MERGE (ent_frd_rb:Artifact {id: 'ent_frd_rb'})
SET ent_frd_rb.name = 'ModelRollbackRunbook', ent_frd_rb.summary = 'Approved SRE runbook mitigating FeatureVectorStore degradation.'
MERGE (ent_frd_aud:Policy {id: 'ent_frd_aud'})
SET ent_frd_aud.name = 'FCRAExplainabilityRule', ent_frd_aud.summary = 'Compliance audit requirement enforced on StreamGraphScorer.'
MERGE (ent_frd_mon:Artifact {id: 'ent_frd_mon'})
SET ent_frd_mon.name = 'ScoreDriftWatchdog', ent_frd_mon.summary = 'Continuous telemetry probe watching RiskScoringEngine.'
MERGE (ent_chk_inc:Incident {id: 'ent_chk_inc'})
SET ent_chk_inc.name = 'EdgeTimeoutBurst', ent_chk_inc.summary = 'EdgeTimeoutBurst observed on CartCheckoutEdge during Dec 7 traffic surge.'
MERGE (ent_chk_ag:Agent {id: 'ent_chk_ag'})
SET ent_chk_ag.name = 'EdgeTriageBot', ent_chk_ag.summary = 'Autonomous agent monitoring CartCheckoutEdge via Relate MCP.'
MERGE (ent_chk_svc:Service {id: 'ent_chk_svc'})
SET ent_chk_svc.name = 'CartCheckoutEdge', ent_chk_svc.summary = 'Production microservice handling checkout edge timeouts.'
MERGE (ent_chk_old:Policy {id: 'ent_chk_old'})
SET ent_chk_old.name = 'RetryWithoutJitter', ent_chk_old.summary = 'Retired policy superseded on Dec 3 (CartCheckoutEdge).'
MERGE (ent_chk_new:Policy {id: 'ent_chk_new'})
SET ent_chk_new.name = 'AdaptiveBackoffV2', ent_chk_new.summary = 'Active replacement policy for CartCheckoutEdge rolled out Dec 3.'
MERGE (ent_chk_dec:Decision {id: 'ent_chk_dec'})
SET ent_chk_dec.name = 'EnableCircuitBreaker', ent_chk_dec.summary = 'ADR decision governing CartCheckoutEdge failover behavior.'
MERGE (ent_chk_db:Service {id: 'ent_chk_db'})
SET ent_chk_db.name = 'InventoryReservationDB', ent_chk_db.summary = 'Downstream stateful dependency of CartCheckoutEdge.'
MERGE (ent_chk_rb:Artifact {id: 'ent_chk_rb'})
SET ent_chk_rb.name = 'CircuitBreakerPlaybook', ent_chk_rb.summary = 'Approved SRE runbook mitigating InventoryReservationDB degradation.'
MERGE (ent_chk_aud:Policy {id: 'ent_chk_aud'})
SET ent_chk_aud.name = 'SLAAvailabilityPolicy', ent_chk_aud.summary = 'Compliance audit requirement enforced on AdaptiveBackoffV2.'
MERGE (ent_chk_mon:Artifact {id: 'ent_chk_mon'})
SET ent_chk_mon.name = 'EdgeP99Watcher', ent_chk_mon.summary = 'Continuous telemetry probe watching CartCheckoutEdge.'
MERGE (ent_dat_inc:Incident {id: 'ent_dat_inc'})
SET ent_dat_inc.name = 'SchemaMismatchDrop', ent_dat_inc.summary = 'SchemaMismatchDrop observed on EventIngestPipeline during Dec 7 traffic surge.'
MERGE (ent_dat_ag:Agent {id: 'ent_dat_ag'})
SET ent_dat_ag.name = 'DataOpsAgent', ent_dat_ag.summary = 'Autonomous agent monitoring EventIngestPipeline via Relate MCP.'
MERGE (ent_dat_svc:Service {id: 'ent_dat_svc'})
SET ent_dat_svc.name = 'EventIngestPipeline', ent_dat_svc.summary = 'Production microservice handling event schema pipeline.'
MERGE (ent_dat_old:Policy {id: 'ent_dat_old'})
SET ent_dat_old.name = 'PermissiveJSONIngest', ent_dat_old.summary = 'Retired policy superseded on Dec 3 (EventIngestPipeline).'
MERGE (ent_dat_new:Policy {id: 'ent_dat_new'})
SET ent_dat_new.name = 'StrictAvroRegistry', ent_dat_new.summary = 'Active replacement policy for EventIngestPipeline rolled out Dec 3.'
MERGE (ent_dat_dec:Decision {id: 'ent_dat_dec'})
SET ent_dat_dec.name = 'QuarantineDeadLetters', ent_dat_dec.summary = 'ADR decision governing EventIngestPipeline failover behavior.'
MERGE (ent_dat_db:Service {id: 'ent_dat_db'})
SET ent_dat_db.name = 'AnalyticsLakehouse', ent_dat_db.summary = 'Downstream stateful dependency of EventIngestPipeline.'
MERGE (ent_dat_rb:Artifact {id: 'ent_dat_rb'})
SET ent_dat_rb.name = 'DeadLetterReplayGuide', ent_dat_rb.summary = 'Approved SRE runbook mitigating AnalyticsLakehouse degradation.'
MERGE (ent_dat_aud:Policy {id: 'ent_dat_aud'})
SET ent_dat_aud.name = 'GDPRRetentionPolicy', ent_dat_aud.summary = 'Compliance audit requirement enforced on StrictAvroRegistry.'
MERGE (ent_dat_mon:Artifact {id: 'ent_dat_mon'})
SET ent_dat_mon.name = 'TopicLagCollector', ent_dat_mon.summary = 'Continuous telemetry probe watching EventIngestPipeline.'
MERGE (ent_pay_inc)-[r_ee_pay_imp:IMPACTS {id: 'ee_pay_imp'}]->(ent_pay_svc)
SET r_ee_pay_imp.valid_from = '2026-12-07', r_ee_pay_imp.ingested_at = '2026-12-07', r_ee_pay_imp.author = 'PaymentsSREBot', r_ee_pay_imp.evidence = 'Alert triggered: RegionFailoverAlert degraded PaymentOrchestrator error budget by 9x.'
MERGE (ent_pay_ag)-[r_ee_pay_inv:INVESTIGATES {id: 'ee_pay_inv'}]->(ent_pay_inc)
SET r_ee_pay_inv.valid_from = '2026-12-07', r_ee_pay_inv.ingested_at = '2026-12-07', r_ee_pay_inv.author = 'PaymentsSREBot', r_ee_pay_inv.evidence = 'PaymentsSREBot opened triage episode for RegionFailoverAlert in shared Relate store.'
MERGE (ent_pay_svc)-[r_ee_pay_oldpol:USES_POLICY {id: 'ee_pay_oldpol'}]->(ent_pay_old)
SET r_ee_pay_oldpol.valid_from = '2026-11-10', r_ee_pay_oldpol.ingested_at = '2026-11-10', r_ee_pay_oldpol.author = 'PlatformSeed', r_ee_pay_oldpol.evidence = 'Legacy LegacySignerV1 governed PaymentOrchestrator prior to Dec 3 migration.', r_ee_pay_oldpol.valid_until = '2026-12-03', r_ee_pay_oldpol.invalidated_at = '2026-12-03', r_ee_pay_oldpol.superseded_by = 'ee_pay_newpol'
MERGE (ent_pay_svc)-[r_ee_pay_newpol:USES_POLICY {id: 'ee_pay_newpol'}]->(ent_pay_new)
SET r_ee_pay_newpol.valid_from = '2026-12-03', r_ee_pay_newpol.ingested_at = '2026-12-03', r_ee_pay_newpol.author = 'ReleaseBot', r_ee_pay_newpol.evidence = 'PR #900 replaced LegacySignerV1 with RegionalKMSV3 on PaymentOrchestrator.'
MERGE (ent_pay_old)-[r_ee_pay_oldsh:SHIELDS {id: 'ee_pay_oldsh'}]->(ent_pay_db)
SET r_ee_pay_oldsh.valid_from = '2026-11-10', r_ee_pay_oldsh.ingested_at = '2026-11-10', r_ee_pay_oldsh.author = 'PlatformSeed', r_ee_pay_oldsh.evidence = 'LegacySignerV1 buffered HardwareHSMCluster before Dec 3 cutover.', r_ee_pay_oldsh.valid_until = '2026-12-03', r_ee_pay_oldsh.invalidated_at = '2026-12-08', r_ee_pay_oldsh.superseded_by = 'ee_pay_sat'
MERGE (ent_pay_new)-[r_ee_pay_sat:SATURATES {id: 'ee_pay_sat'}]->(ent_pay_db)
SET r_ee_pay_sat.valid_from = '2026-12-03', r_ee_pay_sat.ingested_at = '2026-12-08', r_ee_pay_sat.author = 'PaymentsSREBot', r_ee_pay_sat.evidence = 'Postmortem confirmed RegionalKMSV3 saturated HardwareHSMCluster starting Dec 3 (discovered Dec 8).'
MERGE (ent_pay_db)-[r_ee_pay_mit:MITIGATED_BY {id: 'ee_pay_mit'}]->(ent_pay_rb)
SET r_ee_pay_mit.valid_from = '2026-12-06', r_ee_pay_mit.ingested_at = '2026-12-06', r_ee_pay_mit.author = 'SRELead', r_ee_pay_mit.evidence = 'ZeroDowntimeFailoverRunbook shifts traffic cleanly off HardwareHSMCluster without dropping requests.'
MERGE (ent_pay_svc)-[r_ee_pay_gov:GOVERNED_BY {id: 'ee_pay_gov'}]->(ent_pay_dec)
SET r_ee_pay_gov.valid_from = '2026-12-05', r_ee_pay_gov.ingested_at = '2026-12-05', r_ee_pay_gov.author = 'ArchReviewBot', r_ee_pay_gov.evidence = 'ADR-40 enforces EnforceHSMQuorum whenever PaymentOrchestrator p99 exceeds SLA.'
MERGE (ent_pay_dec)-[r_ee_pay_act:ACTIVATES {id: 'ee_pay_act'}]->(ent_pay_rb)
SET r_ee_pay_act.valid_from = '2026-12-06', r_ee_pay_act.ingested_at = '2026-12-06', r_ee_pay_act.author = 'SRELead', r_ee_pay_act.evidence = 'EnforceHSMQuorum automatically invokes ZeroDowntimeFailoverRunbook during failover.'
MERGE (ent_pay_new)-[r_ee_pay_aud:SATISFIES {id: 'ee_pay_aud'}]->(ent_pay_aud)
SET r_ee_pay_aud.valid_from = '2026-12-03', r_ee_pay_aud.ingested_at = '2026-12-03', r_ee_pay_aud.author = 'ComplianceBot', r_ee_pay_aud.evidence = 'RegionalKMSV3 satisfies SOC2KeyRotationRule attestation controls.'
MERGE (ent_pay_mon)-[r_ee_pay_mon:OBSERVES {id: 'ee_pay_mon'}]->(ent_pay_svc)
SET r_ee_pay_mon.valid_from = '2026-11-15', r_ee_pay_mon.ingested_at = '2026-11-15', r_ee_pay_mon.author = 'ObservabilityBot', r_ee_pay_mon.evidence = 'KMSSignatureProbe tracks live error rates and tail latency on PaymentOrchestrator.'
MERGE (ent_pay_aud)-[r_ee_pay_app:APPROVES {id: 'ee_pay_app'}]->(ent_pay_rb)
SET r_ee_pay_app.valid_from = '2026-12-06', r_ee_pay_app.ingested_at = '2026-12-06', r_ee_pay_app.author = 'ComplianceBot', r_ee_pay_app.evidence = 'SOC2KeyRotationRule pre-approves ZeroDowntimeFailoverRunbook for automated emergency execution.'
MERGE (ent_pay_ag)-[r_ee_pay_rev:REVIEWS {id: 'ee_pay_rev'}]->(ent_pay_dec)
SET r_ee_pay_rev.valid_from = '2026-12-06', r_ee_pay_rev.ingested_at = '2026-12-06', r_ee_pay_rev.author = 'PaymentsSREBot', r_ee_pay_rev.evidence = 'PaymentsSREBot validated EnforceHSMQuorum thresholds before Dec 7 traffic surge.'
MERGE (ent_pay_mon)-[r_ee_pay_alr:ALERTS_ON {id: 'ee_pay_alr'}]->(ent_pay_inc)
SET r_ee_pay_alr.valid_from = '2026-12-07', r_ee_pay_alr.ingested_at = '2026-12-07', r_ee_pay_alr.author = 'ObservabilityBot', r_ee_pay_alr.evidence = 'KMSSignatureProbe fired RegionFailoverAlert after 3 consecutive breach windows.'
MERGE (ent_pay_svc)-[r_ee_pay_xdep:CALLS_UPSTREAM {id: 'ee_pay_xdep'}]->(ent_iam_svc)
SET r_ee_pay_xdep.valid_from = '2026-11-15', r_ee_pay_xdep.ingested_at = '2026-11-15', r_ee_pay_xdep.author = 'ServiceMeshBot', r_ee_pay_xdep.evidence = 'PaymentOrchestrator calls IdentityBroker over mTLS in the production service mesh.'
MERGE (ent_pay_db)-[r_ee_pay_xaud:AUDITED_BY {id: 'ee_pay_xaud'}]->(ent_iam_aud)
SET r_ee_pay_xaud.valid_from = '2026-11-20', r_ee_pay_xaud.ingested_at = '2026-11-20', r_ee_pay_xaud.author = 'ComplianceBot', r_ee_pay_xaud.evidence = 'HardwareHSMCluster emits immutable audit trails verified under ZeroTrustTokenRule.'
MERGE (ent_iam_inc)-[r_ee_iam_imp:IMPACTS {id: 'ee_iam_imp'}]->(ent_iam_svc)
SET r_ee_iam_imp.valid_from = '2026-12-07', r_ee_iam_imp.ingested_at = '2026-12-07', r_ee_iam_imp.author = 'IAMPolicyAgent', r_ee_iam_imp.evidence = 'Alert triggered: TokenRefreshStorm degraded IdentityBroker error budget by 9x.'
MERGE (ent_iam_ag)-[r_ee_iam_inv:INVESTIGATES {id: 'ee_iam_inv'}]->(ent_iam_inc)
SET r_ee_iam_inv.valid_from = '2026-12-07', r_ee_iam_inv.ingested_at = '2026-12-07', r_ee_iam_inv.author = 'IAMPolicyAgent', r_ee_iam_inv.evidence = 'IAMPolicyAgent opened triage episode for TokenRefreshStorm in shared Relate store.'
MERGE (ent_iam_svc)-[r_ee_iam_oldpol:USES_POLICY {id: 'ee_iam_oldpol'}]->(ent_iam_old)
SET r_ee_iam_oldpol.valid_from = '2026-11-10', r_ee_iam_oldpol.ingested_at = '2026-11-10', r_ee_iam_oldpol.author = 'PlatformSeed', r_ee_iam_oldpol.evidence = 'Legacy StaticJWTSecret governed IdentityBroker prior to Dec 3 migration.', r_ee_iam_oldpol.valid_until = '2026-12-03', r_ee_iam_oldpol.invalidated_at = '2026-12-03', r_ee_iam_oldpol.superseded_by = 'ee_iam_newpol'
MERGE (ent_iam_svc)-[r_ee_iam_newpol:USES_POLICY {id: 'ee_iam_newpol'}]->(ent_iam_new)
SET r_ee_iam_newpol.valid_from = '2026-12-03', r_ee_iam_newpol.ingested_at = '2026-12-03', r_ee_iam_newpol.author = 'ReleaseBot', r_ee_iam_newpol.evidence = 'PR #901 replaced StaticJWTSecret with RotatingOIDCKeys on IdentityBroker.'
MERGE (ent_iam_old)-[r_ee_iam_oldsh:SHIELDS {id: 'ee_iam_oldsh'}]->(ent_iam_db)
SET r_ee_iam_oldsh.valid_from = '2026-11-10', r_ee_iam_oldsh.ingested_at = '2026-11-10', r_ee_iam_oldsh.author = 'PlatformSeed', r_ee_iam_oldsh.evidence = 'StaticJWTSecret buffered SessionRedisCluster before Dec 3 cutover.', r_ee_iam_oldsh.valid_until = '2026-12-03', r_ee_iam_oldsh.invalidated_at = '2026-12-06', r_ee_iam_oldsh.superseded_by = 'ee_iam_sat'
MERGE (ent_iam_new)-[r_ee_iam_sat:SATURATES {id: 'ee_iam_sat'}]->(ent_iam_db)
SET r_ee_iam_sat.valid_from = '2026-12-03', r_ee_iam_sat.ingested_at = '2026-12-06', r_ee_iam_sat.author = 'IAMPolicyAgent', r_ee_iam_sat.evidence = 'RotatingOIDCKeys burst retries overloaded SessionRedisCluster under peak load.'
MERGE (ent_iam_db)-[r_ee_iam_mit:MITIGATED_BY {id: 'ee_iam_mit'}]->(ent_iam_rb)
SET r_ee_iam_mit.valid_from = '2026-12-06', r_ee_iam_mit.ingested_at = '2026-12-06', r_ee_iam_mit.author = 'SRELead', r_ee_iam_mit.evidence = 'OIDCKeyRolloverPlaybook shifts traffic cleanly off SessionRedisCluster without dropping requests.'
MERGE (ent_iam_svc)-[r_ee_iam_gov:GOVERNED_BY {id: 'ee_iam_gov'}]->(ent_iam_dec)
SET r_ee_iam_gov.valid_from = '2026-12-05', r_ee_iam_gov.ingested_at = '2026-12-05', r_ee_iam_gov.author = 'ArchReviewBot', r_ee_iam_gov.evidence = 'ADR-41 enforces ThrottleRefreshBurst whenever IdentityBroker p99 exceeds SLA.'
MERGE (ent_iam_dec)-[r_ee_iam_act:ACTIVATES {id: 'ee_iam_act'}]->(ent_iam_rb)
SET r_ee_iam_act.valid_from = '2026-12-06', r_ee_iam_act.ingested_at = '2026-12-06', r_ee_iam_act.author = 'SRELead', r_ee_iam_act.evidence = 'ThrottleRefreshBurst automatically invokes OIDCKeyRolloverPlaybook during failover.'
MERGE (ent_iam_new)-[r_ee_iam_aud:SATISFIES {id: 'ee_iam_aud'}]->(ent_iam_aud)
SET r_ee_iam_aud.valid_from = '2026-12-03', r_ee_iam_aud.ingested_at = '2026-12-03', r_ee_iam_aud.author = 'ComplianceBot', r_ee_iam_aud.evidence = 'RotatingOIDCKeys satisfies ZeroTrustTokenRule attestation controls.'
MERGE (ent_iam_mon)-[r_ee_iam_mon:OBSERVES {id: 'ee_iam_mon'}]->(ent_iam_svc)
SET r_ee_iam_mon.valid_from = '2026-11-15', r_ee_iam_mon.ingested_at = '2026-11-15', r_ee_iam_mon.author = 'ObservabilityBot', r_ee_iam_mon.evidence = 'AuthLatencyMonitor tracks live error rates and tail latency on IdentityBroker.'
MERGE (ent_iam_aud)-[r_ee_iam_app:APPROVES {id: 'ee_iam_app'}]->(ent_iam_rb)
SET r_ee_iam_app.valid_from = '2026-12-06', r_ee_iam_app.ingested_at = '2026-12-06', r_ee_iam_app.author = 'ComplianceBot', r_ee_iam_app.evidence = 'ZeroTrustTokenRule pre-approves OIDCKeyRolloverPlaybook for automated emergency execution.'
MERGE (ent_iam_ag)-[r_ee_iam_rev:REVIEWS {id: 'ee_iam_rev'}]->(ent_iam_dec)
SET r_ee_iam_rev.valid_from = '2026-12-06', r_ee_iam_rev.ingested_at = '2026-12-06', r_ee_iam_rev.author = 'IAMPolicyAgent', r_ee_iam_rev.evidence = 'IAMPolicyAgent validated ThrottleRefreshBurst thresholds before Dec 7 traffic surge.'
MERGE (ent_iam_mon)-[r_ee_iam_alr:ALERTS_ON {id: 'ee_iam_alr'}]->(ent_iam_inc)
SET r_ee_iam_alr.valid_from = '2026-12-07', r_ee_iam_alr.ingested_at = '2026-12-07', r_ee_iam_alr.author = 'ObservabilityBot', r_ee_iam_alr.evidence = 'AuthLatencyMonitor fired TokenRefreshStorm after 3 consecutive breach windows.'
MERGE (ent_iam_svc)-[r_ee_iam_xdep:CALLS_UPSTREAM {id: 'ee_iam_xdep'}]->(ent_ldg_svc)
SET r_ee_iam_xdep.valid_from = '2026-11-15', r_ee_iam_xdep.ingested_at = '2026-11-15', r_ee_iam_xdep.author = 'ServiceMeshBot', r_ee_iam_xdep.evidence = 'IdentityBroker calls SettlementLedger over mTLS in the production service mesh.'
MERGE (ent_iam_db)-[r_ee_iam_xaud:AUDITED_BY {id: 'ee_iam_xaud'}]->(ent_ldg_aud)
SET r_ee_iam_xaud.valid_from = '2026-11-20', r_ee_iam_xaud.ingested_at = '2026-11-20', r_ee_iam_xaud.author = 'ComplianceBot', r_ee_iam_xaud.evidence = 'SessionRedisCluster emits immutable audit trails verified under SOXIdempotencyRule.'
MERGE (ent_ldg_inc)-[r_ee_ldg_imp:IMPACTS {id: 'ee_ldg_imp'}]->(ent_ldg_svc)
SET r_ee_ldg_imp.valid_from = '2026-12-07', r_ee_ldg_imp.ingested_at = '2026-12-07', r_ee_ldg_imp.author = 'LedgerAuditBot', r_ee_ldg_imp.evidence = 'Alert triggered: ReplicationLagWarn degraded SettlementLedger error budget by 9x.'
MERGE (ent_ldg_ag)-[r_ee_ldg_inv:INVESTIGATES {id: 'ee_ldg_inv'}]->(ent_ldg_inc)
SET r_ee_ldg_inv.valid_from = '2026-12-07', r_ee_ldg_inv.ingested_at = '2026-12-07', r_ee_ldg_inv.author = 'LedgerAuditBot', r_ee_ldg_inv.evidence = 'LedgerAuditBot opened triage episode for ReplicationLagWarn in shared Relate store.'
MERGE (ent_ldg_svc)-[r_ee_ldg_oldpol:USES_POLICY {id: 'ee_ldg_oldpol'}]->(ent_ldg_old)
SET r_ee_ldg_oldpol.valid_from = '2026-11-10', r_ee_ldg_oldpol.ingested_at = '2026-11-10', r_ee_ldg_oldpol.author = 'PlatformSeed', r_ee_ldg_oldpol.evidence = 'Legacy SyncWriteLockV1 governed SettlementLedger prior to Dec 3 migration.', r_ee_ldg_oldpol.valid_until = '2026-12-03', r_ee_ldg_oldpol.invalidated_at = '2026-12-03', r_ee_ldg_oldpol.superseded_by = 'ee_ldg_newpol'
MERGE (ent_ldg_svc)-[r_ee_ldg_newpol:USES_POLICY {id: 'ee_ldg_newpol'}]->(ent_ldg_new)
SET r_ee_ldg_newpol.valid_from = '2026-12-03', r_ee_ldg_newpol.ingested_at = '2026-12-03', r_ee_ldg_newpol.author = 'ReleaseBot', r_ee_ldg_newpol.evidence = 'PR #902 replaced SyncWriteLockV1 with AsyncBatchCommitV2 on SettlementLedger.'
MERGE (ent_ldg_old)-[r_ee_ldg_oldsh:SHIELDS {id: 'ee_ldg_oldsh'}]->(ent_ldg_db)
SET r_ee_ldg_oldsh.valid_from = '2026-11-10', r_ee_ldg_oldsh.ingested_at = '2026-11-10', r_ee_ldg_oldsh.author = 'PlatformSeed', r_ee_ldg_oldsh.evidence = 'SyncWriteLockV1 buffered ReplicaWALStore before Dec 3 cutover.', r_ee_ldg_oldsh.valid_until = '2026-12-03', r_ee_ldg_oldsh.invalidated_at = '2026-12-06', r_ee_ldg_oldsh.superseded_by = 'ee_ldg_sat'
MERGE (ent_ldg_new)-[r_ee_ldg_sat:SATURATES {id: 'ee_ldg_sat'}]->(ent_ldg_db)
SET r_ee_ldg_sat.valid_from = '2026-12-03', r_ee_ldg_sat.ingested_at = '2026-12-06', r_ee_ldg_sat.author = 'LedgerAuditBot', r_ee_ldg_sat.evidence = 'AsyncBatchCommitV2 burst retries overloaded ReplicaWALStore under peak load.'
MERGE (ent_ldg_db)-[r_ee_ldg_mit:MITIGATED_BY {id: 'ee_ldg_mit'}]->(ent_ldg_rb)
SET r_ee_ldg_mit.valid_from = '2026-12-06', r_ee_ldg_mit.ingested_at = '2026-12-06', r_ee_ldg_mit.author = 'SRELead', r_ee_ldg_mit.evidence = 'LedgerLagRecoveryGuide shifts traffic cleanly off ReplicaWALStore without dropping requests.'
MERGE (ent_ldg_svc)-[r_ee_ldg_gov:GOVERNED_BY {id: 'ee_ldg_gov'}]->(ent_ldg_dec)
SET r_ee_ldg_gov.valid_from = '2026-12-05', r_ee_ldg_gov.ingested_at = '2026-12-05', r_ee_ldg_gov.author = 'ArchReviewBot', r_ee_ldg_gov.evidence = 'ADR-42 enforces CapBatchWindow50ms whenever SettlementLedger p99 exceeds SLA.'
MERGE (ent_ldg_dec)-[r_ee_ldg_act:ACTIVATES {id: 'ee_ldg_act'}]->(ent_ldg_rb)
SET r_ee_ldg_act.valid_from = '2026-12-06', r_ee_ldg_act.ingested_at = '2026-12-06', r_ee_ldg_act.author = 'SRELead', r_ee_ldg_act.evidence = 'CapBatchWindow50ms automatically invokes LedgerLagRecoveryGuide during failover.'
MERGE (ent_ldg_new)-[r_ee_ldg_aud:SATISFIES {id: 'ee_ldg_aud'}]->(ent_ldg_aud)
SET r_ee_ldg_aud.valid_from = '2026-12-03', r_ee_ldg_aud.ingested_at = '2026-12-03', r_ee_ldg_aud.author = 'ComplianceBot', r_ee_ldg_aud.evidence = 'AsyncBatchCommitV2 satisfies SOXIdempotencyRule attestation controls.'
MERGE (ent_ldg_mon)-[r_ee_ldg_mon:OBSERVES {id: 'ee_ldg_mon'}]->(ent_ldg_svc)
SET r_ee_ldg_mon.valid_from = '2026-11-15', r_ee_ldg_mon.ingested_at = '2026-11-15', r_ee_ldg_mon.author = 'ObservabilityBot', r_ee_ldg_mon.evidence = 'WALReplicaProbe tracks live error rates and tail latency on SettlementLedger.'
MERGE (ent_ldg_aud)-[r_ee_ldg_app:APPROVES {id: 'ee_ldg_app'}]->(ent_ldg_rb)
SET r_ee_ldg_app.valid_from = '2026-12-06', r_ee_ldg_app.ingested_at = '2026-12-06', r_ee_ldg_app.author = 'ComplianceBot', r_ee_ldg_app.evidence = 'SOXIdempotencyRule pre-approves LedgerLagRecoveryGuide for automated emergency execution.'
MERGE (ent_ldg_ag)-[r_ee_ldg_rev:REVIEWS {id: 'ee_ldg_rev'}]->(ent_ldg_dec)
SET r_ee_ldg_rev.valid_from = '2026-12-06', r_ee_ldg_rev.ingested_at = '2026-12-06', r_ee_ldg_rev.author = 'LedgerAuditBot', r_ee_ldg_rev.evidence = 'LedgerAuditBot validated CapBatchWindow50ms thresholds before Dec 7 traffic surge.'
MERGE (ent_ldg_mon)-[r_ee_ldg_alr:ALERTS_ON {id: 'ee_ldg_alr'}]->(ent_ldg_inc)
SET r_ee_ldg_alr.valid_from = '2026-12-07', r_ee_ldg_alr.ingested_at = '2026-12-07', r_ee_ldg_alr.author = 'ObservabilityBot', r_ee_ldg_alr.evidence = 'WALReplicaProbe fired ReplicationLagWarn after 3 consecutive breach windows.'
MERGE (ent_ldg_svc)-[r_ee_ldg_xdep:CALLS_UPSTREAM {id: 'ee_ldg_xdep'}]->(ent_frd_svc)
SET r_ee_ldg_xdep.valid_from = '2026-11-15', r_ee_ldg_xdep.ingested_at = '2026-11-15', r_ee_ldg_xdep.author = 'ServiceMeshBot', r_ee_ldg_xdep.evidence = 'SettlementLedger calls RiskScoringEngine over mTLS in the production service mesh.'
MERGE (ent_ldg_db)-[r_ee_ldg_xaud:AUDITED_BY {id: 'ee_ldg_xaud'}]->(ent_frd_aud)
SET r_ee_ldg_xaud.valid_from = '2026-11-20', r_ee_ldg_xaud.ingested_at = '2026-11-20', r_ee_ldg_xaud.author = 'ComplianceBot', r_ee_ldg_xaud.evidence = 'ReplicaWALStore emits immutable audit trails verified under FCRAExplainabilityRule.'
MERGE (ent_frd_inc)-[r_ee_frd_imp:IMPACTS {id: 'ee_frd_imp'}]->(ent_frd_svc)
SET r_ee_frd_imp.valid_from = '2026-12-07', r_ee_frd_imp.ingested_at = '2026-12-07', r_ee_frd_imp.author = 'FraudModelAgent', r_ee_frd_imp.evidence = 'Alert triggered: FeatureDriftSpike degraded RiskScoringEngine error budget by 9x.'
MERGE (ent_frd_ag)-[r_ee_frd_inv:INVESTIGATES {id: 'ee_frd_inv'}]->(ent_frd_inc)
SET r_ee_frd_inv.valid_from = '2026-12-07', r_ee_frd_inv.ingested_at = '2026-12-07', r_ee_frd_inv.author = 'FraudModelAgent', r_ee_frd_inv.evidence = 'FraudModelAgent opened triage episode for FeatureDriftSpike in shared Relate store.'
MERGE (ent_frd_svc)-[r_ee_frd_oldpol:USES_POLICY {id: 'ee_frd_oldpol'}]->(ent_frd_old)
SET r_ee_frd_oldpol.valid_from = '2026-11-10', r_ee_frd_oldpol.ingested_at = '2026-11-10', r_ee_frd_oldpol.author = 'PlatformSeed', r_ee_frd_oldpol.evidence = 'Legacy BatchVelocityRules governed RiskScoringEngine prior to Dec 3 migration.', r_ee_frd_oldpol.valid_until = '2026-12-03', r_ee_frd_oldpol.invalidated_at = '2026-12-03', r_ee_frd_oldpol.superseded_by = 'ee_frd_newpol'
MERGE (ent_frd_svc)-[r_ee_frd_newpol:USES_POLICY {id: 'ee_frd_newpol'}]->(ent_frd_new)
SET r_ee_frd_newpol.valid_from = '2026-12-03', r_ee_frd_newpol.ingested_at = '2026-12-03', r_ee_frd_newpol.author = 'ReleaseBot', r_ee_frd_newpol.evidence = 'PR #903 replaced BatchVelocityRules with StreamGraphScorer on RiskScoringEngine.'
MERGE (ent_frd_old)-[r_ee_frd_oldsh:SHIELDS {id: 'ee_frd_oldsh'}]->(ent_frd_db)
SET r_ee_frd_oldsh.valid_from = '2026-11-10', r_ee_frd_oldsh.ingested_at = '2026-11-10', r_ee_frd_oldsh.author = 'PlatformSeed', r_ee_frd_oldsh.evidence = 'BatchVelocityRules buffered FeatureVectorStore before Dec 3 cutover.', r_ee_frd_oldsh.valid_until = '2026-12-03', r_ee_frd_oldsh.invalidated_at = '2026-12-06', r_ee_frd_oldsh.superseded_by = 'ee_frd_sat'
MERGE (ent_frd_new)-[r_ee_frd_sat:SATURATES {id: 'ee_frd_sat'}]->(ent_frd_db)
SET r_ee_frd_sat.valid_from = '2026-12-03', r_ee_frd_sat.ingested_at = '2026-12-06', r_ee_frd_sat.author = 'FraudModelAgent', r_ee_frd_sat.evidence = 'StreamGraphScorer burst retries overloaded FeatureVectorStore under peak load.'
MERGE (ent_frd_db)-[r_ee_frd_mit:MITIGATED_BY {id: 'ee_frd_mit'}]->(ent_frd_rb)
SET r_ee_frd_mit.valid_from = '2026-12-06', r_ee_frd_mit.ingested_at = '2026-12-06', r_ee_frd_mit.author = 'SRELead', r_ee_frd_mit.evidence = 'ModelRollbackRunbook shifts traffic cleanly off FeatureVectorStore without dropping requests.'
MERGE (ent_frd_svc)-[r_ee_frd_gov:GOVERNED_BY {id: 'ee_frd_gov'}]->(ent_frd_dec)
SET r_ee_frd_gov.valid_from = '2026-12-05', r_ee_frd_gov.ingested_at = '2026-12-05', r_ee_frd_gov.author = 'ArchReviewBot', r_ee_frd_gov.evidence = 'ADR-43 enforces PinModelShadowMode whenever RiskScoringEngine p99 exceeds SLA.'
MERGE (ent_frd_dec)-[r_ee_frd_act:ACTIVATES {id: 'ee_frd_act'}]->(ent_frd_rb)
SET r_ee_frd_act.valid_from = '2026-12-06', r_ee_frd_act.ingested_at = '2026-12-06', r_ee_frd_act.author = 'SRELead', r_ee_frd_act.evidence = 'PinModelShadowMode automatically invokes ModelRollbackRunbook during failover.'
MERGE (ent_frd_new)-[r_ee_frd_aud:SATISFIES {id: 'ee_frd_aud'}]->(ent_frd_aud)
SET r_ee_frd_aud.valid_from = '2026-12-03', r_ee_frd_aud.ingested_at = '2026-12-03', r_ee_frd_aud.author = 'ComplianceBot', r_ee_frd_aud.evidence = 'StreamGraphScorer satisfies FCRAExplainabilityRule attestation controls.'
MERGE (ent_frd_mon)-[r_ee_frd_mon:OBSERVES {id: 'ee_frd_mon'}]->(ent_frd_svc)
SET r_ee_frd_mon.valid_from = '2026-11-15', r_ee_frd_mon.ingested_at = '2026-11-15', r_ee_frd_mon.author = 'ObservabilityBot', r_ee_frd_mon.evidence = 'ScoreDriftWatchdog tracks live error rates and tail latency on RiskScoringEngine.'
MERGE (ent_frd_aud)-[r_ee_frd_app:APPROVES {id: 'ee_frd_app'}]->(ent_frd_rb)
SET r_ee_frd_app.valid_from = '2026-12-06', r_ee_frd_app.ingested_at = '2026-12-06', r_ee_frd_app.author = 'ComplianceBot', r_ee_frd_app.evidence = 'FCRAExplainabilityRule pre-approves ModelRollbackRunbook for automated emergency execution.'
MERGE (ent_frd_ag)-[r_ee_frd_rev:REVIEWS {id: 'ee_frd_rev'}]->(ent_frd_dec)
SET r_ee_frd_rev.valid_from = '2026-12-06', r_ee_frd_rev.ingested_at = '2026-12-06', r_ee_frd_rev.author = 'FraudModelAgent', r_ee_frd_rev.evidence = 'FraudModelAgent validated PinModelShadowMode thresholds before Dec 7 traffic surge.'
MERGE (ent_frd_mon)-[r_ee_frd_alr:ALERTS_ON {id: 'ee_frd_alr'}]->(ent_frd_inc)
SET r_ee_frd_alr.valid_from = '2026-12-07', r_ee_frd_alr.ingested_at = '2026-12-07', r_ee_frd_alr.author = 'ObservabilityBot', r_ee_frd_alr.evidence = 'ScoreDriftWatchdog fired FeatureDriftSpike after 3 consecutive breach windows.'
MERGE (ent_frd_svc)-[r_ee_frd_xdep:CALLS_UPSTREAM {id: 'ee_frd_xdep'}]->(ent_chk_svc)
SET r_ee_frd_xdep.valid_from = '2026-11-15', r_ee_frd_xdep.ingested_at = '2026-11-15', r_ee_frd_xdep.author = 'ServiceMeshBot', r_ee_frd_xdep.evidence = 'RiskScoringEngine calls CartCheckoutEdge over mTLS in the production service mesh.'
MERGE (ent_frd_db)-[r_ee_frd_xaud:AUDITED_BY {id: 'ee_frd_xaud'}]->(ent_chk_aud)
SET r_ee_frd_xaud.valid_from = '2026-11-20', r_ee_frd_xaud.ingested_at = '2026-11-20', r_ee_frd_xaud.author = 'ComplianceBot', r_ee_frd_xaud.evidence = 'FeatureVectorStore emits immutable audit trails verified under SLAAvailabilityPolicy.'
MERGE (ent_chk_inc)-[r_ee_chk_imp:IMPACTS {id: 'ee_chk_imp'}]->(ent_chk_svc)
SET r_ee_chk_imp.valid_from = '2026-12-07', r_ee_chk_imp.ingested_at = '2026-12-07', r_ee_chk_imp.author = 'EdgeTriageBot', r_ee_chk_imp.evidence = 'Alert triggered: EdgeTimeoutBurst degraded CartCheckoutEdge error budget by 9x.'
MERGE (ent_chk_ag)-[r_ee_chk_inv:INVESTIGATES {id: 'ee_chk_inv'}]->(ent_chk_inc)
SET r_ee_chk_inv.valid_from = '2026-12-07', r_ee_chk_inv.ingested_at = '2026-12-07', r_ee_chk_inv.author = 'EdgeTriageBot', r_ee_chk_inv.evidence = 'EdgeTriageBot opened triage episode for EdgeTimeoutBurst in shared Relate store.'
MERGE (ent_chk_svc)-[r_ee_chk_oldpol:USES_POLICY {id: 'ee_chk_oldpol'}]->(ent_chk_old)
SET r_ee_chk_oldpol.valid_from = '2026-11-10', r_ee_chk_oldpol.ingested_at = '2026-11-10', r_ee_chk_oldpol.author = 'PlatformSeed', r_ee_chk_oldpol.evidence = 'Legacy RetryWithoutJitter governed CartCheckoutEdge prior to Dec 3 migration.', r_ee_chk_oldpol.valid_until = '2026-12-03', r_ee_chk_oldpol.invalidated_at = '2026-12-03', r_ee_chk_oldpol.superseded_by = 'ee_chk_newpol'
MERGE (ent_chk_svc)-[r_ee_chk_newpol:USES_POLICY {id: 'ee_chk_newpol'}]->(ent_chk_new)
SET r_ee_chk_newpol.valid_from = '2026-12-03', r_ee_chk_newpol.ingested_at = '2026-12-03', r_ee_chk_newpol.author = 'ReleaseBot', r_ee_chk_newpol.evidence = 'PR #904 replaced RetryWithoutJitter with AdaptiveBackoffV2 on CartCheckoutEdge.'
MERGE (ent_chk_old)-[r_ee_chk_oldsh:SHIELDS {id: 'ee_chk_oldsh'}]->(ent_chk_db)
SET r_ee_chk_oldsh.valid_from = '2026-11-10', r_ee_chk_oldsh.ingested_at = '2026-11-10', r_ee_chk_oldsh.author = 'PlatformSeed', r_ee_chk_oldsh.evidence = 'RetryWithoutJitter buffered InventoryReservationDB before Dec 3 cutover.', r_ee_chk_oldsh.valid_until = '2026-12-03', r_ee_chk_oldsh.invalidated_at = '2026-12-06', r_ee_chk_oldsh.superseded_by = 'ee_chk_sat'
MERGE (ent_chk_new)-[r_ee_chk_sat:SATURATES {id: 'ee_chk_sat'}]->(ent_chk_db)
SET r_ee_chk_sat.valid_from = '2026-12-03', r_ee_chk_sat.ingested_at = '2026-12-06', r_ee_chk_sat.author = 'EdgeTriageBot', r_ee_chk_sat.evidence = 'AdaptiveBackoffV2 burst retries overloaded InventoryReservationDB under peak load.'
MERGE (ent_chk_db)-[r_ee_chk_mit:MITIGATED_BY {id: 'ee_chk_mit'}]->(ent_chk_rb)
SET r_ee_chk_mit.valid_from = '2026-12-06', r_ee_chk_mit.ingested_at = '2026-12-06', r_ee_chk_mit.author = 'SRELead', r_ee_chk_mit.evidence = 'CircuitBreakerPlaybook shifts traffic cleanly off InventoryReservationDB without dropping requests.'
MERGE (ent_chk_svc)-[r_ee_chk_gov:GOVERNED_BY {id: 'ee_chk_gov'}]->(ent_chk_dec)
SET r_ee_chk_gov.valid_from = '2026-12-05', r_ee_chk_gov.ingested_at = '2026-12-05', r_ee_chk_gov.author = 'ArchReviewBot', r_ee_chk_gov.evidence = 'ADR-44 enforces EnableCircuitBreaker whenever CartCheckoutEdge p99 exceeds SLA.'
MERGE (ent_chk_dec)-[r_ee_chk_act:ACTIVATES {id: 'ee_chk_act'}]->(ent_chk_rb)
SET r_ee_chk_act.valid_from = '2026-12-06', r_ee_chk_act.ingested_at = '2026-12-06', r_ee_chk_act.author = 'SRELead', r_ee_chk_act.evidence = 'EnableCircuitBreaker automatically invokes CircuitBreakerPlaybook during failover.'
MERGE (ent_chk_new)-[r_ee_chk_aud:SATISFIES {id: 'ee_chk_aud'}]->(ent_chk_aud)
SET r_ee_chk_aud.valid_from = '2026-12-03', r_ee_chk_aud.ingested_at = '2026-12-03', r_ee_chk_aud.author = 'ComplianceBot', r_ee_chk_aud.evidence = 'AdaptiveBackoffV2 satisfies SLAAvailabilityPolicy attestation controls.'
MERGE (ent_chk_mon)-[r_ee_chk_mon:OBSERVES {id: 'ee_chk_mon'}]->(ent_chk_svc)
SET r_ee_chk_mon.valid_from = '2026-11-15', r_ee_chk_mon.ingested_at = '2026-11-15', r_ee_chk_mon.author = 'ObservabilityBot', r_ee_chk_mon.evidence = 'EdgeP99Watcher tracks live error rates and tail latency on CartCheckoutEdge.'
MERGE (ent_chk_aud)-[r_ee_chk_app:APPROVES {id: 'ee_chk_app'}]->(ent_chk_rb)
SET r_ee_chk_app.valid_from = '2026-12-06', r_ee_chk_app.ingested_at = '2026-12-06', r_ee_chk_app.author = 'ComplianceBot', r_ee_chk_app.evidence = 'SLAAvailabilityPolicy pre-approves CircuitBreakerPlaybook for automated emergency execution.'
MERGE (ent_chk_ag)-[r_ee_chk_rev:REVIEWS {id: 'ee_chk_rev'}]->(ent_chk_dec)
SET r_ee_chk_rev.valid_from = '2026-12-06', r_ee_chk_rev.ingested_at = '2026-12-06', r_ee_chk_rev.author = 'EdgeTriageBot', r_ee_chk_rev.evidence = 'EdgeTriageBot validated EnableCircuitBreaker thresholds before Dec 7 traffic surge.'
MERGE (ent_chk_mon)-[r_ee_chk_alr:ALERTS_ON {id: 'ee_chk_alr'}]->(ent_chk_inc)
SET r_ee_chk_alr.valid_from = '2026-12-07', r_ee_chk_alr.ingested_at = '2026-12-07', r_ee_chk_alr.author = 'ObservabilityBot', r_ee_chk_alr.evidence = 'EdgeP99Watcher fired EdgeTimeoutBurst after 3 consecutive breach windows.'
MERGE (ent_chk_svc)-[r_ee_chk_xdep:CALLS_UPSTREAM {id: 'ee_chk_xdep'}]->(ent_dat_svc)
SET r_ee_chk_xdep.valid_from = '2026-11-15', r_ee_chk_xdep.ingested_at = '2026-11-15', r_ee_chk_xdep.author = 'ServiceMeshBot', r_ee_chk_xdep.evidence = 'CartCheckoutEdge calls EventIngestPipeline over mTLS in the production service mesh.'
MERGE (ent_chk_db)-[r_ee_chk_xaud:AUDITED_BY {id: 'ee_chk_xaud'}]->(ent_dat_aud)
SET r_ee_chk_xaud.valid_from = '2026-11-20', r_ee_chk_xaud.ingested_at = '2026-11-20', r_ee_chk_xaud.author = 'ComplianceBot', r_ee_chk_xaud.evidence = 'InventoryReservationDB emits immutable audit trails verified under GDPRRetentionPolicy.'
MERGE (ent_dat_inc)-[r_ee_dat_imp:IMPACTS {id: 'ee_dat_imp'}]->(ent_dat_svc)
SET r_ee_dat_imp.valid_from = '2026-12-07', r_ee_dat_imp.ingested_at = '2026-12-07', r_ee_dat_imp.author = 'DataOpsAgent', r_ee_dat_imp.evidence = 'Alert triggered: SchemaMismatchDrop degraded EventIngestPipeline error budget by 9x.'
MERGE (ent_dat_ag)-[r_ee_dat_inv:INVESTIGATES {id: 'ee_dat_inv'}]->(ent_dat_inc)
SET r_ee_dat_inv.valid_from = '2026-12-07', r_ee_dat_inv.ingested_at = '2026-12-07', r_ee_dat_inv.author = 'DataOpsAgent', r_ee_dat_inv.evidence = 'DataOpsAgent opened triage episode for SchemaMismatchDrop in shared Relate store.'
MERGE (ent_dat_svc)-[r_ee_dat_oldpol:USES_POLICY {id: 'ee_dat_oldpol'}]->(ent_dat_old)
SET r_ee_dat_oldpol.valid_from = '2026-11-10', r_ee_dat_oldpol.ingested_at = '2026-11-10', r_ee_dat_oldpol.author = 'PlatformSeed', r_ee_dat_oldpol.evidence = 'Legacy PermissiveJSONIngest governed EventIngestPipeline prior to Dec 3 migration.', r_ee_dat_oldpol.valid_until = '2026-12-03', r_ee_dat_oldpol.invalidated_at = '2026-12-03', r_ee_dat_oldpol.superseded_by = 'ee_dat_newpol'
MERGE (ent_dat_svc)-[r_ee_dat_newpol:USES_POLICY {id: 'ee_dat_newpol'}]->(ent_dat_new)
SET r_ee_dat_newpol.valid_from = '2026-12-03', r_ee_dat_newpol.ingested_at = '2026-12-03', r_ee_dat_newpol.author = 'ReleaseBot', r_ee_dat_newpol.evidence = 'PR #905 replaced PermissiveJSONIngest with StrictAvroRegistry on EventIngestPipeline.'
MERGE (ent_dat_old)-[r_ee_dat_oldsh:SHIELDS {id: 'ee_dat_oldsh'}]->(ent_dat_db)
SET r_ee_dat_oldsh.valid_from = '2026-11-10', r_ee_dat_oldsh.ingested_at = '2026-11-10', r_ee_dat_oldsh.author = 'PlatformSeed', r_ee_dat_oldsh.evidence = 'PermissiveJSONIngest buffered AnalyticsLakehouse before Dec 3 cutover.', r_ee_dat_oldsh.valid_until = '2026-12-03', r_ee_dat_oldsh.invalidated_at = '2026-12-06', r_ee_dat_oldsh.superseded_by = 'ee_dat_sat'
MERGE (ent_dat_new)-[r_ee_dat_sat:SATURATES {id: 'ee_dat_sat'}]->(ent_dat_db)
SET r_ee_dat_sat.valid_from = '2026-12-03', r_ee_dat_sat.ingested_at = '2026-12-06', r_ee_dat_sat.author = 'DataOpsAgent', r_ee_dat_sat.evidence = 'StrictAvroRegistry burst retries overloaded AnalyticsLakehouse under peak load.'
MERGE (ent_dat_db)-[r_ee_dat_mit:MITIGATED_BY {id: 'ee_dat_mit'}]->(ent_dat_rb)
SET r_ee_dat_mit.valid_from = '2026-12-06', r_ee_dat_mit.ingested_at = '2026-12-06', r_ee_dat_mit.author = 'SRELead', r_ee_dat_mit.evidence = 'DeadLetterReplayGuide shifts traffic cleanly off AnalyticsLakehouse without dropping requests.'
MERGE (ent_dat_svc)-[r_ee_dat_gov:GOVERNED_BY {id: 'ee_dat_gov'}]->(ent_dat_dec)
SET r_ee_dat_gov.valid_from = '2026-12-05', r_ee_dat_gov.ingested_at = '2026-12-05', r_ee_dat_gov.author = 'ArchReviewBot', r_ee_dat_gov.evidence = 'ADR-45 enforces QuarantineDeadLetters whenever EventIngestPipeline p99 exceeds SLA.'
MERGE (ent_dat_dec)-[r_ee_dat_act:ACTIVATES {id: 'ee_dat_act'}]->(ent_dat_rb)
SET r_ee_dat_act.valid_from = '2026-12-06', r_ee_dat_act.ingested_at = '2026-12-06', r_ee_dat_act.author = 'SRELead', r_ee_dat_act.evidence = 'QuarantineDeadLetters automatically invokes DeadLetterReplayGuide during failover.'
MERGE (ent_dat_new)-[r_ee_dat_aud:SATISFIES {id: 'ee_dat_aud'}]->(ent_dat_aud)
SET r_ee_dat_aud.valid_from = '2026-12-03', r_ee_dat_aud.ingested_at = '2026-12-03', r_ee_dat_aud.author = 'ComplianceBot', r_ee_dat_aud.evidence = 'StrictAvroRegistry satisfies GDPRRetentionPolicy attestation controls.'
MERGE (ent_dat_mon)-[r_ee_dat_mon:OBSERVES {id: 'ee_dat_mon'}]->(ent_dat_svc)
SET r_ee_dat_mon.valid_from = '2026-11-15', r_ee_dat_mon.ingested_at = '2026-11-15', r_ee_dat_mon.author = 'ObservabilityBot', r_ee_dat_mon.evidence = 'TopicLagCollector tracks live error rates and tail latency on EventIngestPipeline.'
MERGE (ent_dat_aud)-[r_ee_dat_app:APPROVES {id: 'ee_dat_app'}]->(ent_dat_rb)
SET r_ee_dat_app.valid_from = '2026-12-06', r_ee_dat_app.ingested_at = '2026-12-06', r_ee_dat_app.author = 'ComplianceBot', r_ee_dat_app.evidence = 'GDPRRetentionPolicy pre-approves DeadLetterReplayGuide for automated emergency execution.'
MERGE (ent_dat_ag)-[r_ee_dat_rev:REVIEWS {id: 'ee_dat_rev'}]->(ent_dat_dec)
SET r_ee_dat_rev.valid_from = '2026-12-06', r_ee_dat_rev.ingested_at = '2026-12-06', r_ee_dat_rev.author = 'DataOpsAgent', r_ee_dat_rev.evidence = 'DataOpsAgent validated QuarantineDeadLetters thresholds before Dec 7 traffic surge.'
MERGE (ent_dat_mon)-[r_ee_dat_alr:ALERTS_ON {id: 'ee_dat_alr'}]->(ent_dat_inc)
SET r_ee_dat_alr.valid_from = '2026-12-07', r_ee_dat_alr.ingested_at = '2026-12-07', r_ee_dat_alr.author = 'ObservabilityBot', r_ee_dat_alr.evidence = 'TopicLagCollector fired SchemaMismatchDrop after 3 consecutive breach windows.'
MERGE (ent_dat_svc)-[r_ee_dat_xdep:CALLS_UPSTREAM {id: 'ee_dat_xdep'}]->(ent_pay_svc)
SET r_ee_dat_xdep.valid_from = '2026-11-15', r_ee_dat_xdep.ingested_at = '2026-11-15', r_ee_dat_xdep.author = 'ServiceMeshBot', r_ee_dat_xdep.evidence = 'EventIngestPipeline calls PaymentOrchestrator over mTLS in the production service mesh.'
MERGE (ent_dat_db)-[r_ee_dat_xaud:AUDITED_BY {id: 'ee_dat_xaud'}]->(ent_pay_aud)
SET r_ee_dat_xaud.valid_from = '2026-11-20', r_ee_dat_xaud.ingested_at = '2026-11-20', r_ee_dat_xaud.author = 'ComplianceBot', r_ee_dat_xaud.evidence = 'AnalyticsLakehouse emits immutable audit trails verified under SOC2KeyRotationRule.'
