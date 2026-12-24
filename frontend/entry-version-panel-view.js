(function initWikiEntryVersionPanelView(global) {
  function buildEntryFieldVersionKey(field = {}) {
    if (!field?.kind) return "";
    return field.kind === "section" ? `section:${field.title || ""}` : field.kind;
  }
  function normalizeEntryVersionField(field = {}) {
    const kind = String(field.kind || "").trim();
    const normalized = { kind };
    if (kind === "section") normalized.title = String(field.title || "").trim();
    return normalized;
  }

  function entryVersionFieldLabel(field = {}) {
    const normalized = normalizeEntryVersionField(field);
    if (normalized.kind === "summary") return "摘要";
    if (normalized.kind === "aliases") return "别名";
    if (normalized.kind === "personIntro") return "人物档案";
    if (normalized.kind === "companyIntro") return "公司介绍";
    if (normalized.kind === "companyIntroData") return "公司基本信息";
    if (normalized.kind === "section") return normalized.title || "章节";
    return "字段";
  }

  function createMaintenanceEvidenceRenderer({ escapeHtml, formatDisplayTimestamp }) {
    function maintenanceEventLabel(type = "") {
      return ({
        entry_created: "条目创建", entry_refreshed: "条目刷新",
        citation_repaired: "引用修复", fact_corrected: "事实修正",
        knowledge_gap_opened: "知识缺口", knowledge_gap_closed: "缺口关闭",
        relation_connected: "关系连接", maintenance_blocked: "维护阻断"
      })[type] || "维护事件";
    }

    function maintenanceStatusClass(status = "") {
      if (status === "succeeded") return "success";
      if (status === "blocked") return "failed";
      return "pending";
    }

    function renderMaintenanceEvidence(entryVersionState = {}) {
      const events = Array.isArray(entryVersionState.maintenanceEvents) ? entryVersionState.maintenanceEvents : [];
      if (!events.length && !entryVersionState.maintenanceError) return "";
      return `
        <div class="entry-maintenance-evidence">
          <h4>维护证据</h4>
          ${entryVersionState.maintenanceError ? `<p class="muted-text">${escapeHtml(entryVersionState.maintenanceError)}</p>` : ""}
          ${events.length ? `<ol class="entry-maintenance-evidence-list">
            ${events.map((event) => `
              <li>
                <span class="status-pill ${escapeHtml(maintenanceStatusClass(event.status))}">${escapeHtml(maintenanceEventLabel(event.type))}</span>
                <strong>${escapeHtml(event.summary || maintenanceEventLabel(event.type))}</strong>
                <p class="muted-text">${escapeHtml(event.actor || "系统")} · ${escapeHtml(formatDisplayTimestamp(event.at || ""))}</p>
                ${event.fields?.length ? `<p class="muted-text">字段：${escapeHtml(event.fields.join("、"))}</p>` : ""}
                ${event.sourceIds?.length ? `<p class="muted-text">来源：${escapeHtml(event.sourceIds.join("、"))}</p>` : ""}
              </li>
            `).join("")}
          </ol>` : ""}
        </div>
      `;
    }

    return { maintenanceEventLabel, maintenanceStatusClass, renderMaintenanceEvidence };
  }

  function create(deps) {
    const {
      escapeHtml,
      formatDisplayTimestamp,
      formatRichText,
      stripDisplaySourceMarkers,
      formatEntrySection,
      isCurrentUserAdmin,
      isUsCompanyEntryId
    } = deps;
    const { maintenanceEventLabel, maintenanceStatusClass, renderMaintenanceEvidence } = createMaintenanceEvidenceRenderer({ escapeHtml, formatDisplayTimestamp });

    function entryVersionFieldAttrs(field = {}) {
      const normalized = normalizeEntryVersionField(field);
      const attrs = [`data-field-kind="${escapeHtml(normalized.kind)}"`];
      if (normalized.kind === "section") attrs.push(`data-section-title="${escapeHtml(normalized.title || "")}"`);
      return attrs.join(" ");
    }

    function readEntryVersionSnapshotField(snapshot = {}, field = {}) {
      const normalized = normalizeEntryVersionField(field);
      if (normalized.kind === "summary") return snapshot.summary || "";
      if (normalized.kind === "personIntro") return snapshot.personProfile?.profileText || snapshot.sections?.人物简介 || "";
      if (normalized.kind === "companyIntro") return snapshot.companyIntro || "";
      if (normalized.kind === "companyIntroData") return snapshot.companyIntroData || {};
      if (normalized.kind === "aliases") return snapshot.companyAliases || [];
      if (normalized.kind === "section") return (snapshot.sections || {})[normalized.title] || "";
      return "";
    }

    function readEntryCurrentField(entry = {}, field = {}) {
      const normalized = normalizeEntryVersionField(field);
      if (normalized.kind === "summary") return entry.summary || "";
      if (normalized.kind === "personIntro") return entry.personProfile?.profileText || entry.sections?.人物简介 || "";
      if (normalized.kind === "companyIntro") return entry.companyIntro || "";
      if (normalized.kind === "companyIntroData") return entry.companyIntroData || {};
      if (normalized.kind === "aliases") return entry.companyAliases || [];
      if (normalized.kind === "section") return (entry.sections || {})[normalized.title] || "";
      return "";
    }
    function normalizeEntryFieldValueForCompare(value) {
      if (Array.isArray(value)) return value.map((item) => String(item || "").trim()).filter(Boolean).join("\n");
      if (value && typeof value === "object") return JSON.stringify(value);
      return String(value || "").trim();
    }

    function renderEntryFieldValuePreview(field, value, entry) {
      const normalized = normalizeEntryVersionField(field);
      if (normalized.kind === "aliases") {
        const aliases = Array.isArray(value)
          ? value
          : String(value || "").split(/[\n,，、]/).map((item) => item.trim()).filter(Boolean);
        return aliases.length
          ? `<div class="company-alias-tags">${aliases.map((item) => `<span>${escapeHtml(item)}</span>`).join("")}</div>`
          : `<p class="muted-text">空</p>`;
      }
      if (normalized.kind === "companyIntroData") {
        return `<pre class="entry-version-json">${escapeHtml(JSON.stringify(value || {}, null, 2))}</pre>`;
      }
      if (normalized.kind === "section") return formatEntrySection(normalized.title || "", String(value || ""), entry);
      return `<div class="rich-text compact-rich-text">${formatRichText(stripDisplaySourceMarkers(String(value || "")))}</div>`;
    }

    function renderEntryFieldVersionPanel(entry, field, entryFieldVersionState) {
      const normalized = normalizeEntryVersionField(field);
      const fieldKey = buildEntryFieldVersionKey(normalized);
      if (!entryFieldVersionState.open || entryFieldVersionState.entryId !== entry.id || entryFieldVersionState.fieldKey !== fieldKey) return "";
      const versions = entryFieldVersionState.versions || [];
      const selected = entryFieldVersionState.selected;
      const selectedValue = selected ? readEntryVersionSnapshotField(selected.snapshot || {}, normalized) : null;
      const currentValue = readEntryCurrentField(entry, normalized);
      const selectedText = normalizeEntryFieldValueForCompare(selectedValue);
      const currentText = normalizeEntryFieldValueForCompare(currentValue);
      const hasSelectedValue = selected && (selectedValue != null) && selectedText.length > 0;
      const isSameAsCurrent = selected && selectedText === currentText;
      const canRestoreVersion = isCurrentUserAdmin() && hasSelectedValue && !isSameAsCurrent && !isUsCompanyEntryId(entry.id);
      const attrs = entryVersionFieldAttrs(normalized);
      const fieldLabel = entryVersionFieldLabel(normalized);
      return `
        <section class="entry-version-panel entry-field-version-panel">
          ${entryFieldVersionState.pending ? `<p class="muted-text">正在读取字段版本...</p>` : ""}
          ${entryFieldVersionState.error ? `<p class="danger-text">${escapeHtml(entryFieldVersionState.error)}</p>` : ""}
          ${!entryFieldVersionState.pending && !versions.length ? `<p class="muted-text">暂无历史版本。</p>` : ""}
          ${selected ? `
            <div class="entry-version-preview entry-field-version-preview">
              <div class="section-title-row">
                <h3>v${escapeHtml(String(selected.versionNo))} · ${escapeHtml(fieldLabel)}</h3>
                ${canRestoreVersion ? `<button class="ghost-button compact-button danger-button" type="button" data-entry-field-version-restore="${escapeHtml(selected.id)}" ${attrs}>恢复此字段</button>` : ""}
              </div>
              ${!hasSelectedValue ? `<p class="muted-text">这个版本没有该字段内容。</p>` : ""}
              ${isSameAsCurrent ? `<p class="muted-text">这个字段内容与当前版本一致。</p>` : ""}
              ${hasSelectedValue ? renderEntryFieldValuePreview(normalized, selectedValue, entry) : ""}
            </div>
          ` : ""}
          <div class="section-title-row entry-field-version-list-title">
            <h3>${selected ? "其他版本" : `${escapeHtml(fieldLabel)}版本`}</h3>
            <button class="ghost-button compact-button" type="button" data-entry-field-versions="${escapeHtml(entry.id)}" ${attrs}>收起</button>
          </div>
          ${versions.length ? `
            <div class="entry-version-list">
              ${versions.map((version) => `
                <div class="entry-version-item">
                  <div>
                    <strong>v${escapeHtml(String(version.versionNo))}</strong>
                    <span>${escapeHtml(version.reason || "版本更新")}</span>
                    <p class="muted-text">${escapeHtml(version.actor || "")} · ${escapeHtml(formatDisplayTimestamp(version.createdAt || ""))}</p>
                  </div>
                  <div class="entry-version-actions">
                    <button class="ghost-button compact-button" type="button" data-entry-field-version-select="${escapeHtml(version.id)}">预览</button>
                  </div>
                </div>
              `).join("")}
              ${entryFieldVersionState.hasMore ? `
                <button class="ghost-button compact-button entry-version-load-more" type="button" data-entry-field-version-more="${escapeHtml(entry.id)}" ${attrs}>加载更多</button>
              ` : ""}
            </div>
          ` : ""}
        </section>
      `;
    }
    function renderEntryVersionPanel(entry, entryVersionState) {
      if (!entryVersionState.open || entryVersionState.entryId !== entry.id) return "";
      const versions = entryVersionState.versions || [];
      const selected = entryVersionState.selected;
      const selectedDiff = selected?.diff || null;
      const compareDiff = entryVersionState.compare?.diff || null;
      const canRestoreVersion = isCurrentUserAdmin() && !isUsCompanyEntryId(entry.id);
      return `
        <section class="wiki-section entry-version-panel">
          <div class="section-title-row">
            <h3>版本</h3>
            <button class="ghost-button compact-button" type="button" data-entry-versions="${escapeHtml(entry.id)}">收起</button>
          </div>
          ${entryVersionState.pending ? `<p class="muted-text">正在读取版本...</p>` : ""}
          ${entryVersionState.error ? `<p class="danger-text">${escapeHtml(entryVersionState.error)}</p>` : ""}
          ${!entryVersionState.pending && !versions.length ? `<p class="muted-text">暂无历史版本。后续发布、编辑和回滚会自动记录。</p>` : ""}
          ${renderMaintenanceEvidence(entryVersionState)}
          ${versions.length ? `
            <div class="entry-version-list">
              ${versions.map((version) => `
                <div class="entry-version-item">
                  <div>
                    <strong>v${escapeHtml(String(version.versionNo))}</strong>
                    <span>${escapeHtml(version.reason || "版本更新")}</span>
                    <p class="muted-text">${escapeHtml(version.actor || "")} · ${escapeHtml(formatDisplayTimestamp(version.createdAt || ""))}</p>
                  </div>
                  <div class="entry-version-actions">
                    <button class="ghost-button compact-button" type="button" data-entry-version-view="${escapeHtml(version.id)}">查看</button>
                    <button class="ghost-button compact-button" type="button" data-entry-version-compare="${escapeHtml(version.id)}">对比当前</button>
                    ${canRestoreVersion ? `<button class="ghost-button compact-button danger-button" type="button" data-entry-version-restore="${escapeHtml(version.id)}">恢复</button>` : ""}
                  </div>
                </div>
              `).join("")}
              ${entryVersionState.hasMore ? `
                <button class="ghost-button compact-button entry-version-load-more" type="button" data-entry-version-more="${escapeHtml(entry.id)}">加载更多</button>
              ` : ""}
            </div>
          ` : ""}
          ${compareDiff ? `
            <div class="entry-version-preview">
              <h4>v${escapeHtml(String(entryVersionState.compare.versionNo || ""))} 对比当前版本</h4>
              ${renderEntryVersionDiff(compareDiff)}
            </div>
          ` : ""}
          ${selected ? `
            <div class="entry-version-preview">
              <h4>v${escapeHtml(String(selected.versionNo))} 快照</h4>
              <p class="muted-text">${escapeHtml(selected.reason || "")}</p>
              ${renderEntryVersionDiff(selectedDiff)}
              <div class="rich-text compact-rich-text">
                ${formatRichText([
                  `标题：${selected.snapshot?.title || ""}`,
                  `类型：${selected.snapshot?.type || ""}`,
                  `摘要：${selected.snapshot?.summary || ""}`,
                  `栏目：${Object.keys(selected.snapshot?.sections || {}).join("、")}`
                ].join("\n"))}
              </div>
            </div>
          ` : ""}
        </section>
      `;
    }

    function renderEntryVersionDiff(diff) {
      if (!diff) return `<p class="muted-text">这个历史版本没有差异记录。</p>`;
      const details = Array.isArray(diff.details) ? diff.details : [];
      return `
        <div class="entry-version-diff">
          <div class="entry-version-diff-summary">
            <strong>${escapeHtml(diff.summary || "版本变化")}</strong>
            ${diff.previousVersionNo ? `<span>对比 v${escapeHtml(String(diff.previousVersionNo))}</span>` : ""}
          </div>
          ${details.length ? `
            <div class="entry-version-diff-grid">
              ${details.map((item) => renderEntryVersionDiffItem(item)).join("")}
            </div>
          ` : ""}
        </div>
      `;
    }

    function renderEntryVersionDiffItem(item = {}) {
      const parts = [];
      if (typeof item.before === "string" || typeof item.after === "string") {
        parts.push(`<p><span>前</span>${escapeHtml(item.before || "空")}</p>`);
        parts.push(`<p><span>后</span>${escapeHtml(item.after || "空")}</p>`);
      }
      if (Array.isArray(item.added) && item.added.length) parts.push(`<p><span>新增</span>${escapeHtml(item.added.join("、"))}</p>`);
      if (Array.isArray(item.removed) && item.removed.length) parts.push(`<p><span>删除</span>${escapeHtml(item.removed.join("、"))}</p>`);
      if (Array.isArray(item.changed) && item.changed.length) parts.push(`<p><span>修改</span>${escapeHtml(item.changed.join("、"))}</p>`);
      if (!parts.length && (item.beforeCount != null || item.afterCount != null)) {
        parts.push(`<p><span>数量</span>${escapeHtml(String(item.beforeCount || 0))} -> ${escapeHtml(String(item.afterCount || 0))}</p>`);
      }
      return `
        <div class="entry-version-diff-item">
          <strong>${escapeHtml(item.label || item.field || "字段")}</strong>
          ${parts.join("")}
        </div>
      `;
    }

    return {
      buildEntryFieldVersionKey,
      normalizeEntryVersionField,
      entryVersionFieldLabel,
      maintenanceEventLabel,
      maintenanceStatusClass,
      renderEntryVersionPanel,
      renderEntryFieldVersionPanel
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryVersionPanelView = api;
})(typeof window !== "undefined" ? window : globalThis);
