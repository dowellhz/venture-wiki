(function initWikiAppClickActions(global) {
  function create({ document, actions }) {
    return [
      {
        selector: ".wiki-toc a[href^=\"#\"]",
        run: (target, event) => {
          event.preventDefault();
          const id = decodeURIComponent(String(target.getAttribute("href") || "").slice(1));
          if (!id) return;
          const anchor = document.getElementById(id);
          if (!anchor) return;
          anchor.scrollIntoView({ behavior: "smooth", block: "start" });
          anchor.focus?.({ preventScroll: true });
        }
      },
      {
        selector: "#entry-company-evidence .company-evidence-sources a[href^=\"#\"], .entry-inline-sources a[href^=\"#\"]",
        run: (target, event) => {
          event.preventDefault();
          const id = decodeURIComponent(String(target.getAttribute("href") || "").slice(1));
          if (!id) return;
          if (typeof actions.openEntrySourceReference === "function") {
            return actions.openEntrySourceReference(id);
          }
          const sourceRow = document.getElementById(id);
          if (!sourceRow) return;
          sourceRow.classList.add("source-row-highlight");
          sourceRow.setAttribute("tabindex", "-1");
          sourceRow.scrollIntoView({ behavior: "smooth", block: "center" });
          sourceRow.focus?.({ preventScroll: true });
          global.setTimeout?.(() => sourceRow.classList.remove("source-row-highlight"), 1800);
        }
      },
      {
        selector: "[data-source-archive-file]",
        run: (target, event) => {
          event.preventDefault();
          actions.openSourceArchive(
            target.dataset.sourceArchiveSource,
            target.dataset.sourceArchiveFile,
            target.dataset.sourceArchiveLabel
          );
        }
      },
      { selector: "[data-view]", clearSelection: true, run: (target) => actions.selectView(target.dataset.view) },
      { selector: "[data-refresh-system-status]", enabled: (target) => !target.disabled, run: () => actions.refreshSystemStatus?.() },
      { selector: "[data-operation-detail]", run: (target) => actions.loadOperationDetail?.(target.dataset.operationDetail) },
      {
        selector: "[data-operation-draft]",
        clearSelection: true,
        run: (target, event) => {
          event?.preventDefault?.();
          actions.openOperationDraft?.(target.dataset.operationDraft);
        }
      },
      { selector: "[data-operation-cancel]", enabled: (target) => !target.disabled, pendingLabel: "终止中…", run: (target) => actions.cancelOperation?.(`job:${target.dataset.operationCancel}`) },
      {
        selector: "[data-operation-filter-kind]",
        run: (target) => actions.setOperationFilter?.(
          target.dataset.operationFilterKind,
          target.dataset.operationFilterValue
        )
      },
      { selector: "[data-wiki-home]", clearSelection: true, run: () => actions.openWikiHome() },
      { selector: "[data-wiki-type]", clearSelection: true, run: (target) => actions.openWikiType(target.dataset.wikiType) },
      {
        selector: "[data-company-level2]",
        clearSelection: true,
        run: (target) => actions.openCompanyLevel2(target.dataset.companyLevel2, target.dataset.companyParentLevel1)
      },
      { selector: "[data-company-level1]", clearSelection: true, run: (target) => actions.openCompanyLevel1(target.dataset.companyLevel1) },
      {
        selector: "[data-person-level2]",
        clearSelection: true,
        run: (target) => actions.openPersonLevel2(target.dataset.personLevel2, target.dataset.personParentLevel1)
      },
      { selector: "[data-person-level1]", clearSelection: true, run: (target) => actions.openPersonLevel1(target.dataset.personLevel1) },
      { selector: "[data-company-directory-list]", clearSelection: true, run: () => actions.openCompanyDirectoryList() },
      { selector: "[data-company-directory-layout]", run: (target) => actions.setCompanyDirectoryLayout(target.dataset.companyDirectoryLayout) },
      { selector: "[data-company-page]", enabled: (target) => !target.disabled, run: (target) => actions.setCompanyDirectoryPage(target.dataset.companyPage) },
      { selector: "[data-directory-page]", enabled: (target) => !target.disabled, run: (target) => actions.setDirectoryPage(target.dataset.directoryPage) },
      { selector: "[data-industry-content-type]", clearSelection: true, run: (target) => actions.openIndustryContentType?.(target.dataset.industryContentType) },
      {
        selector: "[data-research-graph-filter-type]",
        run: (target) => actions.openResearchGraphFilter?.({
          nodeType: target.dataset.researchGraphFilterType,
          key: target.dataset.researchGraphFilterKey,
          label: target.dataset.researchGraphFilterLabel
        })
      },
      { selector: "[data-clear-research-graph-filter]", run: () => actions.clearResearchGraphFilter?.() },
      { selector: "[data-add-entry-type]", clearSelection: true, run: (target) => actions.openIngestForType(target.dataset.addEntryType) },
      { selector: "[data-add-paper-analysis]", clearSelection: true, run: () => actions.openPaperAnalysisIngest?.() },
      { selector: "[data-add-prospectus-analysis]", clearSelection: true, run: () => actions.openProspectusAnalysisIngest?.() },
      { selector: "[data-us-breadcrumb]", clearSelection: true, run: () => actions.openUsBreadcrumb?.() },
      { selector: "[data-company-breadcrumb]", clearSelection: true, run: () => actions.openCompanyBreadcrumb?.() },
      { selector: "[data-person-breadcrumb]", clearSelection: true, run: () => actions.openPersonBreadcrumb?.() },
      { selector: "[data-type]", clearSelection: true, run: (target) => actions.openTypeFilter(target.dataset.type) },
      { selector: "[data-entry]", clearSelection: true, run: (target) => actions.openEntry(target.dataset.entry, readEntryTitle(target)) },
      { selector: "[data-search-entry]", clearSelection: true, run: (target) => actions.openSearchResult(target.dataset.searchEntry, readEntryTitle(target)) },
      { selector: "[data-search-us-company]", clearSelection: true, run: (target) => actions.openUsCompanySearchResult?.(target.dataset.searchUsCompany, readUsCompanyTitle(target)) },
      { selector: "[data-batch-entry]", clearSelection: true, run: (target) => actions.openEntry(target.dataset.batchEntry) },
      { selector: "[data-entry-source-type]", run: (target) => actions.setEntrySourceTypeFilter(target.dataset.entrySourceType) },
      { selector: "[data-entry-qa-toggle]", run: (target) => actions.toggleEntryQa(target.dataset.entryQaToggle) },
      { selector: "[data-entry-qa-source]", run: (target) => actions.openEntryQaSource(target.dataset.entryQaSource, target.dataset.entryQaFile) },
      { selector: "[data-edit-entry]", run: (target) => actions.renderEntryEditor(target.dataset.editEntry) },
      { selector: "[data-entry-versions]", run: (target) => actions.toggleEntryVersions(target.dataset.entryVersions) },
      { selector: "[data-entry-version-view]", run: (target) => actions.viewEntryVersion(target.dataset.entryVersionView) },
      { selector: "[data-entry-version-compare]", run: (target) => actions.compareEntryVersion(target.dataset.entryVersionCompare) },
      { selector: "[data-entry-version-more]", run: (target) => actions.loadMoreEntryVersions(target.dataset.entryVersionMore) },
      { selector: "[data-entry-version-restore]", run: (target) => actions.restoreEntryVersion(target.dataset.entryVersionRestore) },
      {
        selector: "[data-entry-field-versions]",
        run: (target) => actions.toggleEntryFieldVersions(target.dataset.entryFieldVersions, {
          kind: target.dataset.fieldKind,
          title: target.dataset.sectionTitle || ""
        })
      },
      { selector: "[data-entry-field-version-select]", run: (target) => actions.selectEntryFieldVersion(target.dataset.entryFieldVersionSelect) },
      {
        selector: "[data-entry-field-version-more]",
        run: (target) => actions.loadMoreEntryFieldVersions(target.dataset.entryFieldVersionMore, {
          kind: target.dataset.fieldKind,
          title: target.dataset.sectionTitle || ""
        })
      },
      {
        selector: "[data-entry-field-version-restore]",
        run: (target) => actions.restoreEntryFieldVersion(target.dataset.entryFieldVersionRestore, {
          kind: target.dataset.fieldKind,
          title: target.dataset.sectionTitle || ""
        })
      },
      { selector: "[data-edit-entry-field]", run: (target) => actions.startEntryFieldEdit(target.dataset.editEntryField, target.dataset.fieldKind) },
      { selector: "[data-edit-entry-section]", run: (target) => actions.startEntrySectionEdit(target.dataset.editEntrySection, target.dataset.sectionTitle) },
      { selector: "[data-save-entry-inline]", run: (target) => actions.saveEntryInlineEdit(target.dataset.saveEntryInline, target.dataset.fieldKind, target.dataset.sectionTitle) },
      { selector: "[data-cancel-entry-inline]", run: () => actions.cancelEntryInlineEdit() },
      { selector: "[data-download-entry-pdf]", run: (target) => actions.downloadEntryPdf(target.dataset.downloadEntryPdf) },
      { selector: "[data-download-entry-pptx]", run: (target) => actions.downloadEntryPptx(target.dataset.downloadEntryPptx) },
      { selector: "[data-download-entry-markdown]", run: (target) => actions.downloadEntryMarkdown(target.dataset.downloadEntryMarkdown) },
      { selector: "[data-promote-seeded-person]", run: (target) => actions.promoteSeededPerson(target.dataset.promoteSeededPerson) },
      { selector: "[data-person-enrichment]", run: (target) => actions.createPersonManualEnrichment(target.dataset.personEnrichment) },
      { selector: "[data-person-search-clues]", run: (target) => actions.createPersonSearchClues(target.dataset.personSearchClues) },
      { selector: "[data-accept-person-fact]", run: (target) => actions.acceptPersonFact(target.dataset.personEntry, target.dataset.acceptPersonFact) },
      { selector: "[data-reject-person-fact]", run: (target) => actions.rejectPersonFact(target.dataset.personEntry, target.dataset.rejectPersonFact) },
      { selector: "[data-rebuild-research-graph]", enabled: (target) => !target.disabled, pendingLabel: "重建中...", run: (target) => actions.rebuildResearchGraph?.(target.dataset.rebuildResearchGraph) },
      { selector: "[data-regenerate-entry]", enabled: (target) => !target.disabled, pendingLabel: "提交中...", run: (target) => actions.regenerateEntry(target.dataset.regenerateEntry) },
      { selector: "#saveCompanyTaxonomyBtn", pendingLabel: "保存中...", run: () => actions.saveCompanyTaxonomy() },
      { selector: "#resetCompanyTaxonomyBtn", pendingLabel: "重置中...", run: () => actions.resetCompanyTaxonomy() },
      {
        selector: "[data-remove-entry-ref]",
        pendingLabel: "删除中...",
        run: (target) => actions.removeEntryRef(
          target.dataset.removeEntryRef,
          target.dataset.sourceId,
          target.dataset.refKind,
          target.dataset.refIndex
        )
      },
      {
        selector: "[data-ignore-source-warning]",
        run: (target) => actions.ignoreEntrySourceWarning(
          target.dataset.ignoreSourceWarning,
          target.dataset.sourceId
        )
      },
      { selector: "[data-cancel-pending]", pendingLabel: "终止中...", run: () => actions.cancelIngestPending() },
      { selector: "[data-delete-entry]", pendingLabel: "删除中...", run: (target) => actions.deleteEntry(target.dataset.deleteEntry) },
      { selector: "[data-save-entry]", pendingLabel: "保存中...", run: (target) => actions.saveEntryEdit(target.dataset.saveEntry) },
      { selector: "[data-cancel-entry-edit]", run: () => actions.renderEntryDetail() },
      { selector: "[data-draft]", run: (target) => actions.selectDraft(target.dataset.draft) },
      { selector: "[data-approve]", pendingLabel: "发布中...", run: (target) => actions.approveDraft(target.dataset.approve) },
      { selector: "[data-draft-auto-fix]", pendingLabel: "修复中...", run: () => actions.autoFixSelectedDraft() },
      { selector: "[data-reject]", pendingLabel: "退回中...", run: (target) => actions.rejectDraft(target.dataset.reject) },
      { selector: "[data-approve-person-duplicate-review]", pendingLabel: "合并中...", run: (target) => actions.approvePersonDuplicateReview(target.dataset.approvePersonDuplicateReview) },
      { selector: "[data-reject-person-duplicate-review]", pendingLabel: "处理中...", run: (target) => actions.rejectPersonDuplicateReview(target.dataset.rejectPersonDuplicateReview) },
      { selector: "[data-model-test-role]", run: (target) => actions.testModelConnection(target.dataset.modelTestRole || "main") },
      { selector: "[data-save-runtime-config]", pendingLabel: "保存中...", run: (target) => actions.saveRuntimeConfig(target.dataset.saveRuntimeConfig) },
      { selector: "[data-weekly-financing-subscribe]", pendingLabel: "提交中...", run: (target) => actions.subscribeWeeklyFinancingEmail?.(target) },
      { selector: "#webSearchTestBtn", pendingLabel: "测试中...", run: () => actions.testWebSearchConnection() },
      { selector: "#chromiumSearchTestBtn", pendingLabel: "测试中...", run: () => actions.testChromiumSearchConnection() },
      { selector: "#chromiumSearchStatusBtn", pendingLabel: "刷新中...", run: () => actions.refreshChromiumSearchStatus() },
      { selector: "[data-chromium-engine-probe]", pendingLabel: "探测中...", run: (target) => actions.probeChromiumSearchEngine(target.dataset.chromiumEngineProbe) },
      { selector: "#openDeepResearchTestBtn", pendingLabel: "测试中...", run: () => actions.testOpenDeepResearchConnection() },
      { selector: "[data-feishu-test-target]", pendingLabel: "测试中...", run: (target) => actions.testFeishuConnection(target.dataset.feishuTestTarget) },
      { selector: "[data-feishu-edit-target]", run: (target) => actions.toggleFeishuConnectionEditor(target.dataset.feishuEditTarget) },
      { selector: "[data-feishu-confirm-target]", pendingLabel: "保存中...", run: () => actions.confirmFeishuConnectionEdit() },
      { selector: "[data-feishu-delete-target]", pendingLabel: "删除中...", run: (target) => actions.deleteFeishuConnection(target.dataset.feishuDeleteTarget) },
      { selector: "[data-feishu-long-action]", pendingLabel: "切换中...", run: (target) => actions.toggleFeishuLongConnection(target.dataset.feishuLongAction) },
      { selector: "#runWikiLintBtn", pendingLabel: "运行中...", run: () => actions.runWikiLint() },
      { selector: "[data-wiki-lint-mode]", run: (target) => actions.setWikiLintMode(target.dataset.wikiLintMode) },
      { selector: "[data-wiki-lint-remediation]", run: (target) => actions.setWikiLintRemediationConfig(target.dataset.wikiLintRemediation, target.dataset.value) },
      { selector: "[data-remediation-page]", pendingLabel: "读取中...", run: (target) => actions.loadRemediationPage(target.dataset.remediationPage) },
      { selector: "[data-fact-audit-page]", pendingLabel: "读取中...", run: (target) => actions.loadFactAuditPage(target.dataset.factAuditPage) },
      { selector: "[data-fact-audit-review]", pendingLabel: "保存中...", run: (target) => actions.reviewFactAuditFinding(target) },
      { selector: "[data-wiki-lint-apply]", pendingLabel: "应用中...", run: (target) => actions.applyWikiLintFinding(target.dataset.wikiLintApply, target.dataset.candidateId || "") },
      { selector: "[data-wiki-lint-apply-remediation]", pendingLabel: "应用中...", run: (target) => actions.applyWikiLintRemediation(target.dataset.wikiLintApplyRemediation) },
      { selector: "[data-wiki-lint-research]", pendingLabel: "研究中...", run: (target) => actions.researchWikiLintFinding(target.dataset.wikiLintResearch) },
      { selector: "[data-watch-entity]", pendingLabel: "已关注", run: (target) => actions.subscribeEntityWatch?.({
        refId: target.dataset.watchEntity,
        refType: target.dataset.watchRefType,
        label: target.dataset.watchLabel
      }) },
      { selector: "[data-watch-feed-seen]", pendingLabel: "处理中...", run: () => actions.markWatchFeedSeen?.() },
      { selector: "[data-radar-save]", pendingLabel: "保存中...", run: () => actions.saveFinancingRadarConfig() },
      { selector: "[data-radar-action]", pendingLabel: "处理中...", run: (target) => target.dataset.radarRecoveryId
        ? actions.runFinancingRadarAction(target.dataset.radarAction, "", { taskId: target.dataset.radarRecoveryId, expectedRevision: Number(target.dataset.radarRecoveryRevision) })
        : target.dataset.radarNotifyKey
          ? actions.runFinancingRadarAction(target.dataset.radarAction, "", { notifyKey: target.dataset.radarNotifyKey, expectedRevision: Number(target.dataset.radarNotifyRevision) })
          : actions.runFinancingRadarAction(target.dataset.radarAction, target.dataset.radarCandidateId || "") },
      { selector: "[data-radar-refresh]", pendingLabel: "刷新中...", run: () => actions.hydrateFinancingRadarStatus() },
      { selector: "[data-radar-filter]", run: (target) => actions.setFinancingRadarFilter(target.dataset.radarFilter) },
      { selector: "[data-us-radar-save]", pendingLabel: "保存中...", run: () => actions.saveUsCompanyRadarConfig() },
      { selector: "[data-us-radar-add-company]", pendingLabel: "添加中...", run: () => actions.addManualUsCompany() },
      { selector: "[data-us-radar-search-test]", pendingLabel: "测试中...", run: () => actions.testUsCompanyRadarSearch?.() },
      { selector: "[data-us-radar-action]", pendingLabel: "处理中...", run: (target) => actions.runUsCompanyRadarAction(target.dataset.usRadarAction, target.dataset.usRadarCandidateId || "") },
      { selector: "[data-us-radar-refresh]", pendingLabel: "刷新中...", run: () => actions.hydrateUsCompanyRadarStatus({ force: true }) },
      { selector: "[data-us-radar-filter]", run: (target) => actions.setUsCompanyRadarFilter(target.dataset.usRadarFilter) },
      { selector: "[data-us-directory-filter]", run: (target) => actions.setUsCompanyDirectoryFilter(target.dataset.usDirectoryFilter) },
      { selector: "[data-us-directory-layout]", run: (target) => actions.setUsCompanyDirectoryLayout?.(target.dataset.usDirectoryLayout) },
      { selector: "[data-us-directory-category]", run: (target) => actions.setUsCompanyDirectoryCategory?.(target.dataset.usDirectoryCategory) },
      { selector: "[data-us-company-page]", enabled: (target) => !target.disabled, run: (target) => actions.setUsCompanyDirectoryPage?.(target.dataset.usCompanyPage) },
      { selector: "[data-us-company]", clearSelection: true, run: (target) => actions.openUsCompanySearchResult?.(target.dataset.usCompany, readUsCompanyTitle(target)) },
      { selector: "[data-us-company-back]", clearSelection: true, run: () => actions.closeUsCompanyDetail?.() },
      { selector: "[data-us-company-delete]", pendingLabel: "删除中...", run: (target) => actions.deleteUsCompanyDetail?.(target.dataset.usCompanyDelete) },
      { selector: "[data-us-company-source-submit]", pendingLabel: "处理中...", run: (target) => actions.supplementUsCompanySources?.(target.dataset.usCompanySourceSubmit) },
      { selector: "[data-us-company-source-retry]", pendingLabel: "重试中...", run: (target) => actions.supplementUsCompanySources?.(target.dataset.usCompanySourceRetry, target.dataset.sourceUrl || "") },
      { selector: "[data-download-us-company-pdf]", run: (target) => actions.downloadUsCompanyPdf?.(target.dataset.downloadUsCompanyPdf) },
      { selector: "[data-auth-create-user]", pendingLabel: "新增中...", run: () => actions.createSiteUser() },
      { selector: "[data-auth-change-password]", pendingLabel: "修改中...", run: (target) => actions.changeSiteUserPassword(target.dataset.authChangePassword) },
      { selector: "[data-auth-delete-user]", pendingLabel: "删除中...", run: (target) => actions.deleteSiteUser(target.dataset.authDeleteUser) },
      { selector: "[data-auth-logout]", pendingLabel: "退出中...", run: () => actions.logoutSiteAdmin() },
      { selector: "[data-qa-source]", run: (target) => actions.openEntryQaSource(target.dataset.qaSource || "", target.dataset.qaFile || "") }
    ];
  }

  function readEntryTitle(target) {
    if (!target?.dataset) return null;
    return String(target.dataset.entryTitle || "").trim();
  }

  function readUsCompanyTitle(target) {
    if (!target?.dataset) return null;
    return String(target.dataset.usCompanyTitle || "").trim();
  }

  global.WikiAppClickActions = { create };
})(window);
