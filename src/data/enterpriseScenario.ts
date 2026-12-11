import type {
  BenchmarkQuestion,
  EntityKind,
  ScenarioPreset,
  TemporalEdge,
  TemporalNode,
} from './fkskyoScenarios.ts';

interface ClusterSpec {
  key: string;
  service: string;
  agent: string;
  incident: string;
  oldPolicy: string;
  newPolicy: string;
  decision: string;
  downstream: string;
  runbook: string;
  auditRule: string;
  monitor: string;
  domain: string;
}

const CLUSTERS: ClusterSpec[] = [
  {
    key: 'pay',
    service: 'PaymentOrchestrator',
    agent: 'PaymentsSREBot',
    incident: 'RegionFailoverAlert',
    oldPolicy: 'LegacySignerV1',
    newPolicy: 'RegionalKMSV3',
    decision: 'EnforceHSMQuorum',
    downstream: 'HardwareHSMCluster',
    runbook: 'ZeroDowntimeFailoverRunbook',
    auditRule: 'SOC2KeyRotationRule',
    monitor: 'KMSSignatureProbe',
    domain: 'payments signing failover',
  },
  {
    key: 'iam',
    service: 'IdentityBroker',
    agent: 'IAMPolicyAgent',
    incident: 'TokenRefreshStorm',
    oldPolicy: 'StaticJWTSecret',
    newPolicy: 'RotatingOIDCKeys',
    decision: 'ThrottleRefreshBurst',
    downstream: 'SessionRedisCluster',
    runbook: 'OIDCKeyRolloverPlaybook',
    auditRule: 'ZeroTrustTokenRule',
    monitor: 'AuthLatencyMonitor',
    domain: 'identity token refresh',
  },
  {
    key: 'ldg',
    service: 'SettlementLedger',
    agent: 'LedgerAuditBot',
    incident: 'ReplicationLagWarn',
    oldPolicy: 'SyncWriteLockV1',
    newPolicy: 'AsyncBatchCommitV2',
    decision: 'CapBatchWindow50ms',
    downstream: 'ReplicaWALStore',
    runbook: 'LedgerLagRecoveryGuide',
    auditRule: 'SOXIdempotencyRule',
    monitor: 'WALReplicaProbe',
    domain: 'ledger settlement replication',
  },
  {
    key: 'frd',
    service: 'RiskScoringEngine',
    agent: 'FraudModelAgent',
    incident: 'FeatureDriftSpike',
    oldPolicy: 'BatchVelocityRules',
    newPolicy: 'StreamGraphScorer',
    decision: 'PinModelShadowMode',
    downstream: 'FeatureVectorStore',
    runbook: 'ModelRollbackRunbook',
    auditRule: 'FCRAExplainabilityRule',
    monitor: 'ScoreDriftWatchdog',
    domain: 'fraud scoring drift',
  },
  {
    key: 'chk',
    service: 'CartCheckoutEdge',
    agent: 'EdgeTriageBot',
    incident: 'EdgeTimeoutBurst',
    oldPolicy: 'RetryWithoutJitter',
    newPolicy: 'AdaptiveBackoffV2',
    decision: 'EnableCircuitBreaker',
    downstream: 'InventoryReservationDB',
    runbook: 'CircuitBreakerPlaybook',
    auditRule: 'SLAAvailabilityPolicy',
    monitor: 'EdgeP99Watcher',
    domain: 'checkout edge timeouts',
  },
  {
    key: 'dat',
    service: 'EventIngestPipeline',
    agent: 'DataOpsAgent',
    incident: 'SchemaMismatchDrop',
    oldPolicy: 'PermissiveJSONIngest',
    newPolicy: 'StrictAvroRegistry',
    decision: 'QuarantineDeadLetters',
    downstream: 'AnalyticsLakehouse',
    runbook: 'DeadLetterReplayGuide',
    auditRule: 'GDPRRetentionPolicy',
    monitor: 'TopicLagCollector',
    domain: 'event schema pipeline',
  },
];

function buildEnterpriseGraph(): { nodes: TemporalNode[]; edges: TemporalEdge[] } {
  const nodes: TemporalNode[] = [];
  const edges: TemporalEdge[] = [];

  CLUSTERS.forEach((c, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const ox = 80 + col * 240;
    const oy = 70 + row * 190;

    const addNode = (
      suffix: string,
      label: EntityKind,
      name: string,
      summary: string,
      extraKw: string[],
      dx: number,
      dy: number,
    ) => {
      nodes.push({
        id: `ent_${c.key}_${suffix}`,
        label,
        name,
        summary,
        keywords: [...c.domain.split(' '), ...extraKw],
        x: ox + dx,
        y: oy + dy,
      });
    };

    addNode('inc', 'Incident', c.incident, `${c.incident} observed on ${c.service} during Dec 7 traffic surge.`, [c.incident.toLowerCase()], 0, 0);
    addNode('ag', 'Agent', c.agent, `Autonomous agent monitoring ${c.service} via Relate MCP.`, [c.agent.toLowerCase()], 0, 55);
    addNode('svc', 'Service', c.service, `Production microservice handling ${c.domain}.`, [c.service.toLowerCase()], 65, 25);
    addNode('old', 'Policy', c.oldPolicy, `Retired policy superseded on Dec 3 (${c.service}).`, [c.oldPolicy.toLowerCase(), 'legacy'], 125, 0);
    addNode('new', 'Policy', c.newPolicy, `Active replacement policy for ${c.service} rolled out Dec 3.`, [c.newPolicy.toLowerCase()], 125, 40);
    addNode('dec', 'Decision', c.decision, `ADR decision governing ${c.service} failover behavior.`, [c.decision.toLowerCase()], 125, 80);
    addNode('db', 'Service', c.downstream, `Downstream stateful dependency of ${c.service}.`, [c.downstream.toLowerCase()], 185, 20);
    addNode('rb', 'Artifact', c.runbook, `Approved SRE runbook mitigating ${c.downstream} degradation.`, [c.runbook.toLowerCase(), 'mitigate'], 185, 70);
    addNode('aud', 'Policy', c.auditRule, `Compliance audit requirement enforced on ${c.newPolicy}.`, [c.auditRule.toLowerCase(), 'audit'], 185, 110);
    addNode('mon', 'Artifact', c.monitor, `Continuous telemetry probe watching ${c.service}.`, [c.monitor.toLowerCase()], 65, 85);

    const eid = (n: string) => `ee_${c.key}_${n}`;
    const isPrimary = idx === 0;

    // 1. Incident -> IMPACTS -> Service
    edges.push({
      id: eid('imp'),
      source: `ent_${c.key}_inc`,
      target: `ent_${c.key}_svc`,
      predicate: 'IMPACTS',
      validFrom: '2026-12-07',
      validUntil: null,
      ingestedAt: '2026-12-07',
      author: c.agent,
      evidence: `Alert triggered: ${c.incident} degraded ${c.service} error budget by 9x.`,
    });

    // 2. Agent -> INVESTIGATES -> Incident
    edges.push({
      id: eid('inv'),
      source: `ent_${c.key}_ag`,
      target: `ent_${c.key}_inc`,
      predicate: 'INVESTIGATES',
      validFrom: '2026-12-07',
      validUntil: null,
      ingestedAt: '2026-12-07',
      author: c.agent,
      evidence: `${c.agent} opened triage episode for ${c.incident} in shared Relate store.`,
    });

    // 3. Service -> USES_POLICY -> OldPolicy (SUPERSEDED on Dec 3)
    edges.push({
      id: eid('oldpol'),
      source: `ent_${c.key}_svc`,
      target: `ent_${c.key}_old`,
      predicate: 'USES_POLICY',
      validFrom: '2026-11-10',
      validUntil: '2026-12-03',
      ingestedAt: '2026-11-10',
      author: 'PlatformSeed',
      evidence: `Legacy ${c.oldPolicy} governed ${c.service} prior to Dec 3 migration.`,
      supersededBy: eid('newpol'),
    });

    // 4. Service -> USES_POLICY -> NewPolicy (ACTIVE from Dec 3)
    edges.push({
      id: eid('newpol'),
      source: `ent_${c.key}_svc`,
      target: `ent_${c.key}_new`,
      predicate: 'USES_POLICY',
      validFrom: '2026-12-03',
      validUntil: null,
      ingestedAt: '2026-12-03',
      author: 'ReleaseBot',
      evidence: `PR #${900 + idx} replaced ${c.oldPolicy} with ${c.newPolicy} on ${c.service}.`,
    });

    // 5. OldPolicy -> SHIELDS -> Downstream (RETROACTIVELY superseded on Dec 8 for cluster 0!)
    edges.push({
      id: eid('oldsh'),
      source: `ent_${c.key}_old`,
      target: `ent_${c.key}_db`,
      predicate: 'SHIELDS',
      validFrom: '2026-11-10',
      validUntil: '2026-12-03',
      ingestedAt: '2026-11-10',
      author: 'PlatformSeed',
      evidence: `${c.oldPolicy} buffered ${c.downstream} before Dec 3 cutover.`,
      supersededBy: eid('sat'),
    });

    // 6. NewPolicy -> SATURATES -> Downstream (Retroactively ingested Dec 8 on primary cluster!)
    edges.push({
      id: eid('sat'),
      source: `ent_${c.key}_new`,
      target: `ent_${c.key}_db`,
      predicate: 'SATURATES',
      validFrom: '2026-12-03',
      validUntil: null,
      ingestedAt: isPrimary ? '2026-12-08' : '2026-12-06',
      author: c.agent,
      evidence: isPrimary
        ? `Postmortem confirmed ${c.newPolicy} saturated ${c.downstream} starting Dec 3 (discovered Dec 8).`
        : `${c.newPolicy} burst retries overloaded ${c.downstream} under peak load.`,
    });

    // 7. Downstream -> MITIGATED_BY -> Runbook (2-3 hop bridge!)
    edges.push({
      id: eid('mit'),
      source: `ent_${c.key}_db`,
      target: `ent_${c.key}_rb`,
      predicate: 'MITIGATED_BY',
      validFrom: '2026-12-06',
      validUntil: null,
      ingestedAt: '2026-12-06',
      author: 'SRELead',
      evidence: `${c.runbook} shifts traffic cleanly off ${c.downstream} without dropping requests.`,
    });

    // 8. Service -> GOVERNED_BY -> Decision
    edges.push({
      id: eid('gov'),
      source: `ent_${c.key}_svc`,
      target: `ent_${c.key}_dec`,
      predicate: 'GOVERNED_BY',
      validFrom: '2026-12-05',
      validUntil: null,
      ingestedAt: '2026-12-05',
      author: 'ArchReviewBot',
      evidence: `ADR-${40 + idx} enforces ${c.decision} whenever ${c.service} p99 exceeds SLA.`,
    });

    // 9. Decision -> ACTIVATES -> Runbook
    edges.push({
      id: eid('act'),
      source: `ent_${c.key}_dec`,
      target: `ent_${c.key}_rb`,
      predicate: 'ACTIVATES',
      validFrom: '2026-12-06',
      validUntil: null,
      ingestedAt: '2026-12-06',
      author: 'SRELead',
      evidence: `${c.decision} automatically invokes ${c.runbook} during failover.`,
    });

    // 10. NewPolicy -> SATISFIES -> AuditRule
    edges.push({
      id: eid('aud'),
      source: `ent_${c.key}_new`,
      target: `ent_${c.key}_aud`,
      predicate: 'SATISFIES',
      validFrom: '2026-12-03',
      validUntil: null,
      ingestedAt: '2026-12-03',
      author: 'ComplianceBot',
      evidence: `${c.newPolicy} satisfies ${c.auditRule} attestation controls.`,
    });

    // 11. Monitor -> OBSERVES -> Service
    edges.push({
      id: eid('mon'),
      source: `ent_${c.key}_mon`,
      target: `ent_${c.key}_svc`,
      predicate: 'OBSERVES',
      validFrom: '2026-11-15',
      validUntil: null,
      ingestedAt: '2026-11-15',
      author: 'ObservabilityBot',
      evidence: `${c.monitor} tracks live error rates and tail latency on ${c.service}.`,
    });

    // 12. AuditRule -> APPROVES -> Runbook
    edges.push({
      id: eid('app'),
      source: `ent_${c.key}_aud`,
      target: `ent_${c.key}_rb`,
      predicate: 'APPROVES',
      validFrom: '2026-12-06',
      validUntil: null,
      ingestedAt: '2026-12-06',
      author: 'ComplianceBot',
      evidence: `${c.auditRule} pre-approves ${c.runbook} for automated emergency execution.`,
    });

    // 13. Agent -> REVIEWS -> Decision
    edges.push({
      id: eid('rev'),
      source: `ent_${c.key}_ag`,
      target: `ent_${c.key}_dec`,
      predicate: 'REVIEWS',
      validFrom: '2026-12-06',
      validUntil: null,
      ingestedAt: '2026-12-06',
      author: c.agent,
      evidence: `${c.agent} validated ${c.decision} thresholds before Dec 7 traffic surge.`,
    });

    // 14. Monitor -> ALERTS_ON -> Incident
    edges.push({
      id: eid('alr'),
      source: `ent_${c.key}_mon`,
      target: `ent_${c.key}_inc`,
      predicate: 'ALERTS_ON',
      validFrom: '2026-12-07',
      validUntil: null,
      ingestedAt: '2026-12-07',
      author: 'ObservabilityBot',
      evidence: `${c.monitor} fired ${c.incident} after 3 consecutive breach windows.`,
    });

    // 15. Cross-cluster dependency connecting adjacent domains (6 cross-cluster links!)
    const nextCluster = CLUSTERS[(idx + 1) % CLUSTERS.length];
    edges.push({
      id: eid('xdep'),
      source: `ent_${c.key}_svc`,
      target: `ent_${nextCluster.key}_svc`,
      predicate: 'CALLS_UPSTREAM',
      validFrom: '2026-11-15',
      validUntil: null,
      ingestedAt: '2026-11-15',
      author: 'ServiceMeshBot',
      evidence: `${c.service} calls ${nextCluster.service} over mTLS in the production service mesh.`,
    });

    // 16. Second cross-cluster audit link (total: 16 * 6 = 96 edges across 60 nodes!)
    edges.push({
      id: eid('xaud'),
      source: `ent_${c.key}_db`,
      target: `ent_${nextCluster.key}_aud`,
      predicate: 'AUDITED_BY',
      validFrom: '2026-11-20',
      validUntil: null,
      ingestedAt: '2026-11-20',
      author: 'ComplianceBot',
      evidence: `${c.downstream} emits immutable audit trails verified under ${nextCluster.auditRule}.`,
    });
  });

  return { nodes, edges };
}

const ENTERPRISE_DATA = buildEnterpriseGraph();

const ENTERPRISE_BENCHMARKS: BenchmarkQuestion[] = [
  {
    id: 'ent-q1',
    label: 'Active signing policy (stale trap)',
    category: 'Stale Trap',
    query: 'Which signing policy does PaymentOrchestrator currently enforce during RegionFailoverAlert?',
    validAsOf: '2026-12-08',
    knownAsOf: '2026-12-08',
    requiredEdgeIds: ['ee_pay_newpol'],
    forbiddenEdgeIds: ['ee_pay_oldpol', 'ee_pay_oldsh'],
  },
  {
    id: 'ent-q2',
    label: '3-hop failover mitigation bridge',
    category: 'Multi-Hop Bridge',
    query: 'Why did RegionFailoverAlert hit PaymentOrchestrator and which runbook mitigates it?',
    validAsOf: '2026-12-08',
    knownAsOf: '2026-12-08',
    requiredEdgeIds: ['ee_pay_act', 'ee_pay_mit'],
    forbiddenEdgeIds: ['ee_pay_oldpol', 'ee_pay_oldsh'],
  },
  {
    id: 'ent-q3',
    label: 'Retroactive Dec 5 belief vs Dec 8 discovery',
    category: 'Retroactive Audit',
    query: 'What did PaymentOrchestrator agents believe about HardwareHSMCluster on Dec 5 before Dec 8 discovery?',
    validAsOf: '2026-12-05',
    knownAsOf: '2026-12-05',
    requiredEdgeIds: ['ee_pay_oldsh'],
    forbiddenEdgeIds: ['ee_pay_sat'],
  },
  {
    id: 'ent-q4',
    label: 'Retroactive Dec 5 truth known Dec 8',
    category: 'Retroactive Audit',
    query: 'Knowing the Dec 8 postmortem, what actually saturated HardwareHSMCluster on Dec 5?',
    validAsOf: '2026-12-05',
    knownAsOf: '2026-12-08',
    requiredEdgeIds: ['ee_pay_sat'],
    forbiddenEdgeIds: ['ee_pay_oldsh', 'ee_pay_oldpol'],
  },
  {
    id: 'ent-q5',
    label: 'Cross-cluster IAM refresh governance',
    category: 'Governance',
    query: 'How should IdentityBroker handle TokenRefreshStorm and which playbook applies?',
    validAsOf: '2026-12-08',
    knownAsOf: '2026-12-08',
    requiredEdgeIds: ['ee_iam_gov', 'ee_iam_act'],
    forbiddenEdgeIds: ['ee_iam_oldpol', 'ee_iam_oldsh'],
  },
];

export const ENTERPRISE_SCENARIO_PRESET: ScenarioPreset = {
  id: 'enterprise-mesh',
  name: 'Synthetic Enterprise Ops (60N)',
  tagline:
    '60-node, 96-edge multi-cluster production mesh across 6 domains—proving Relate WASM Cypher 25 + PPR scale.',
  agentTask:
    'Why did RegionFailoverAlert degrade PaymentOrchestrator and how should SRE mitigate it?',
  seedNodeIds: ['ent_pay_inc', 'ent_pay_svc'],
  causalTargetNodeId: 'ent_pay_rb',
  timelineDates: ['2026-11-15', '2026-12-03', '2026-12-05', '2026-12-08'],
  defaultValidAsOf: '2026-12-08',
  defaultKnownAsOf: '2026-12-08',
  defaultTokenBudget: 160,
  nodes: ENTERPRISE_DATA.nodes,
  edges: ENTERPRISE_DATA.edges,
  benchmarkQuestions: ENTERPRISE_BENCHMARKS,
};
