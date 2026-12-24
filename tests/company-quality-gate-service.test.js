const test = require("node:test");
const assert = require("node:assert/strict");
const {
  collectCompanyEvidenceFindings,
  evaluateCompanyPublishGate,
  buildCompanyQualityGateAudit,
  requiresCompanyReview,
  buildCompanyQualityGateConfig
} = require("../company/quality/company-quality-gate-service.js");

test("company quality gate collects evidence findings", () => {
  const findings = collectCompanyEvidenceFindings({
    type: "公司",
    fieldEvidence: [{
      fieldLabel: "CEO",
      status: "weak"
    }, {
      fieldLabel: "融资历史",
      status: "conflict"
    }, {
      fieldLabel: "官网",
      status: "pending"
    }]
  });

  assert.deepEqual(findings.map((finding) => finding.category), [
    "company_evidence_conflict",
    "material_evidence_weak",
    "company_evidence_pending"
  ]);
  assert.equal(requiresCompanyReview(findings), true);
});

test("company quality gate auto publishes radar review findings above the score threshold", () => {
  const quality = {
    status: "review",
    score: 92,
    findings: [{
      severity: "warn",
      category: "material_evidence_weak",
      title: "关键公司字段证据不足"
    }]
  };

  const gate = evaluateCompanyPublishGate({
    draft: { type: "公司", qualityProfile: "financing_radar" },
    quality,
    autoApproved: true
  });
  assert.equal(gate.blocked, false);
  assert.equal(gate.radarAutoPublishAllowed, true);
  assert.equal(evaluateCompanyPublishGate({ draft: { type: "公司" }, quality, autoApproved: false }).blocked, false);
  assert.equal(evaluateCompanyPublishGate({ draft: { type: "行业" }, quality, autoApproved: true }).blocked, false);
});

test("company quality gate keeps current-snapshot warnings observable without blocking a high-score radar draft", () => {
  const findings = collectCompanyEvidenceFindings({
    type: "公司",
    fieldEvidence: [{
      fieldLabel: "融资历史",
      status: "weak",
      sources: [{
        sourceId: "src_current_1",
        sourceTrust: "current_snapshot"
      }]
    }]
  });
  const categories = findings.map((finding) => finding.category);
  const quality = {
    status: "review",
    score: 92,
    findings
  };

  assert.deepEqual(categories, [
    "material_evidence_weak",
    "company_evidence_current_snapshot_only"
  ]);
  assert.equal(requiresCompanyReview(findings), true);
  assert.equal(evaluateCompanyPublishGate({
    draft: { type: "公司", qualityProfile: "financing_radar" },
    quality,
    autoApproved: true
  }).blocked, false);
});

test("company quality gate lets the score threshold handle non-fatal evidence conflicts", () => {
  const quality = {
    status: "review",
    score: 92,
    findings: [{
      severity: "warn",
      category: "company_evidence_conflict",
      title: "公司字段存在来源冲突"
    }]
  };

  assert.equal(evaluateCompanyPublishGate({
    draft: { type: "公司", qualityProfile: "financing_radar" },
    quality,
    autoApproved: true
  }).blocked, false);
});

test("company quality gate treats 44 as the inclusive auto-publish boundary", () => {
  const quality = {
    status: "ready",
    score: 44,
    findings: [
      {
        severity: "warn",
        category: "company_section_placeholder",
        title: "栏目仍是占位内容"
      },
      {
        severity: "warn",
        category: "repeated_text",
        title: "正文疑似重复"
      }
    ]
  };
  const gate = evaluateCompanyPublishGate({ draft: { type: "公司" }, quality, autoApproved: true });

  assert.equal(gate.blocked, false);
  assert.equal(gate.autoPublishBlocked, false);
  assert.equal(gate.reason, "");
  assert.equal(evaluateCompanyPublishGate({ draft: { type: "公司" }, quality, autoApproved: false }).blocked, false);
});

test("company quality gate lets a radar score of 44 bypass non-fatal blocked quality", () => {
  const quality = {
    status: "blocked",
    score: 44,
    findings: [
      { severity: "error", category: "dirty_source_text" },
      { severity: "warn", category: "company_section_placeholder" },
      { severity: "info", category: "repeated_text" }
    ]
  };
  const gate = evaluateCompanyPublishGate({
    draft: { type: "公司", qualityProfile: "financing_radar" },
    quality,
    autoApproved: true
  });

  assert.equal(gate.blocked, false);
  assert.equal(gate.radarAutoPublishAllowed, true);
  assert.equal(gate.autoPublishBlocked, false);
  assert.equal(gate.radarAutoPublishMinScore, 44);
  assert.equal(gate.reason, "");
});

test("company quality gate keeps low-score radar blocked", () => {
  const quality = {
    status: "blocked",
    score: 43,
    findings: [{ severity: "error", category: "dirty_source_text" }]
  };
  const gate = evaluateCompanyPublishGate({
    draft: { type: "公司", qualityProfile: "financing_radar" },
    quality,
    autoApproved: true
  });

  assert.equal(gate.blocked, true);
  assert.equal(gate.radarAutoPublishAllowed, false);
  assert.equal(gate.reason, "公司草稿评分低于自动发布阈值 44");
});

test("company quality gate still enforces fatal radar findings at score 44", () => {
  const quality = {
    status: "blocked",
    score: 44,
    findings: [{ severity: "error", category: "source_without_body" }]
  };
  const gate = evaluateCompanyPublishGate({
    draft: { type: "公司", qualityProfile: "financing_radar" },
    quality,
    autoApproved: true
  });

  assert.equal(gate.blocked, true);
  assert.equal(gate.fatalBlocked, true);
  assert.equal(gate.radarAutoPublishAllowed, false);
  assert.deepEqual(gate.fatalCategories, ["source_without_body"]);
});

test("company quality gate never bypasses a mismatched definition subject", () => {
  const gate = evaluateCompanyPublishGate({
    draft: { type: "公司", qualityProfile: "financing_radar" },
    quality: {
      status: "blocked",
      score: 99,
      findings: [{ severity: "error", category: "company_definition_entity_mismatch" }]
    },
    autoApproved: true
  });

  assert.equal(gate.blocked, true);
  assert.equal(gate.fatalBlocked, true);
  assert.deepEqual(gate.fatalCategories, ["company_definition_entity_mismatch"]);
});

test("company quality gate never publishes an incomplete timed-out generation", () => {
  const gate = evaluateCompanyPublishGate({
    draft: { type: "公司", qualityProfile: "financing_radar" },
    quality: {
      status: "blocked",
      score: 99,
      findings: [{ severity: "error", category: "company_generation_incomplete" }]
    },
    autoApproved: true
  });

  assert.equal(gate.blocked, true);
  assert.equal(gate.fatalBlocked, true);
  assert.deepEqual(gate.fatalCategories, ["company_generation_incomplete"]);
});

test("company quality gate never bypasses a stale current financing round", () => {
  const gate = evaluateCompanyPublishGate({
    draft: { type: "公司", qualityProfile: "financing_radar" },
    quality: {
      status: "blocked",
      score: 99,
      findings: [{ severity: "error", category: "financing_current_round_stale" }]
    },
    autoApproved: true
  });

  assert.equal(gate.blocked, true);
  assert.equal(gate.fatalBlocked, true);
});

test("company quality gate never publishes a financing radar entry without financing events", () => {
  const gate = evaluateCompanyPublishGate({
    draft: { type: "公司", qualityProfile: "financing_radar" },
    quality: {
      status: "blocked",
      score: 99,
      findings: [{ severity: "error", category: "financing_radar_financing_missing" }]
    },
    autoApproved: true
  });

  assert.equal(gate.blocked, true);
  assert.equal(gate.fatalBlocked, true);
  assert.deepEqual(gate.fatalCategories, ["financing_radar_financing_missing"]);
});

test("company quality gate keeps missing radar financing fatal when configured categories omit it", () => {
  const gate = evaluateCompanyPublishGate({
    draft: { type: "公司", qualityProfile: "financing_radar" },
    quality: {
      status: "blocked",
      score: 99,
      findings: [{ severity: "error", category: "financing_radar_financing_missing" }]
    },
    autoApproved: true,
    config: { fatalBlockCategories: ["source_without_body"] }
  });

  assert.equal(gate.fatalBlocked, true);
});

test("company quality gate allows dirty structure warnings above the aggregate score threshold", () => {
  const quality = {
    status: "ready",
    score: 45,
    findings: [
      { severity: "warn", category: "company_section_placeholder" },
      { severity: "warn", category: "repeated_text" }
    ]
  };
  const gate = evaluateCompanyPublishGate({ draft: { type: "公司" }, quality, autoApproved: true });

  assert.equal(gate.blocked, false);
  assert.equal(gate.autoPublishBlocked, false);
});

test("company quality gate does not block isolated dirty-structure warnings above threshold", () => {
  const placeholderOnly = {
    status: "ready",
    score: 80,
    findings: [{ severity: "warn", category: "company_section_placeholder" }]
  };
  const repeatedOnly = {
    status: "ready",
    score: 80,
    findings: [{ severity: "warn", category: "repeated_text" }]
  };

  assert.equal(evaluateCompanyPublishGate({ draft: { type: "公司" }, quality: placeholderOnly, autoApproved: true }).blocked, false);
  assert.equal(evaluateCompanyPublishGate({ draft: { type: "公司" }, quality: repeatedOnly, autoApproved: true }).blocked, false);
});

test("company quality gate builds audit detail", () => {
  const quality = {
    status: "review",
    score: 84,
    findings: [
      { severity: "warn", category: "material_evidence_weak" },
      { severity: "info", category: "company_evidence_pending" }
    ]
  };
  const gate = evaluateCompanyPublishGate({ draft: { type: "公司" }, quality, autoApproved: false });
  const audit = buildCompanyQualityGateAudit({
    draft: { id: "draft1", title: "测试公司" },
    quality,
    gate,
    actor: "系统",
    enforcement: {
      enforced: false,
      bypassRequested: true,
      publishDecision: "bypassed"
    }
  });

  assert.equal(audit.decision, "review");
  assert.equal(audit.gateDecision, "review");
  assert.equal(audit.publishDecision, "bypassed");
  assert.equal(audit.bypassRequested, true);
  assert.equal(audit.enforced, false);
  assert.equal(audit.qualityScore, 84);
  assert.deepEqual(audit.findingSeverities, { warn: 1, info: 1 });
  assert.deepEqual(audit.findings, ["material_evidence_weak", "company_evidence_pending"]);
});

test("company quality gate marks fatal quality categories as non-bypassable", () => {
  const quality = {
    status: "blocked",
    score: 50,
    findings: [{ severity: "error", category: "no_evidence_placeholder_source" }]
  };
  const gate = evaluateCompanyPublishGate({ draft: { type: "公司" }, quality, autoApproved: true });

  assert.equal(gate.blocked, true);
  assert.equal(gate.fatalBlocked, true);
  assert.deepEqual(gate.fatalCategories, ["no_evidence_placeholder_source"]);
});

test("company quality gate accepts configurable auto publish threshold and categories", () => {
  const config = buildCompanyQualityGateConfig({
    autoPublishBlockMaxScore: 60,
    autoPublishBlockCategories: ["company_section_placeholder"]
  });
  const quality = {
    status: "ready",
    score: 58,
    findings: [{ severity: "warn", category: "company_section_placeholder" }]
  };
  const gate = evaluateCompanyPublishGate({ draft: { type: "公司" }, quality, autoApproved: true, config });

  assert.equal(gate.blocked, true);
  assert.equal(gate.autoPublishBlocked, true);
  assert.equal(gate.autoPublishBlockMaxScore, 60);
});

test("company quality gate softens radar-only weak team evidence", () => {
  const findings = collectCompanyEvidenceFindings({
    type: "公司",
    fieldEvidence: [{
      fieldLabel: "CEO",
      status: "weak"
    }]
  }, { profile: "financing_radar" });

  assert.equal(findings[0].category, "material_evidence_weak");
  assert.equal(findings[0].severity, "info");
});

test("company quality gate rejects financing radar drafts without field evidence", () => {
  const findings = collectCompanyEvidenceFindings({ type: "公司", fieldEvidence: [] }, {
    profile: "financing_radar"
  });
  const quality = { status: "blocked", score: 75, findings };
  const gate = evaluateCompanyPublishGate({
    draft: { type: "公司", qualityProfile: "financing_radar" },
    quality,
    autoApproved: true
  });

  assert.equal(findings[0].category, "company_field_evidence_missing");
  assert.equal(findings[0].severity, "error");
  assert.equal(gate.blocked, true);
  assert.equal(gate.fatalBlocked, true);
});
