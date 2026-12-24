"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  renderBackgroundTasksConfigForm
} = require("../frontend/admin-background-tasks-config-view.js");

const escapeHtml = (value) => String(value ?? "");

test("company profile v2 admin settings show raw env values and effective state separately", () => {
  const html = renderBackgroundTasksConfigForm({
    runtimeConfig: {
      companyProfileV2: {
        mode: "",
        remediationEnabled: "",
        maxAttempts: "",
        maxDeferredCycles: "",
        effectiveMode: "off",
        effectiveRemediationEnabled: false
      }
    },
    escapeHtml
  });

  assert.match(html, /id="runtimeCompanyProfileV2ModeInput"/);
  assert.match(html, /未配置（有效状态 off）/);
  assert.match(html, /id="runtimeCompanyProfileV2MaxAttemptsInput"[^>]*value=""/);
  assert.match(html, /按当前 env 计算的有效模式：off；修复消费：禁用/);
  assert.match(html, /保存后需重启 Web 服务和 ingest worker/);
});

test("company profile v2 admin settings render configured values without defaults", () => {
  const html = renderBackgroundTasksConfigForm({
    runtimeConfig: {
      companyProfileV2: {
        mode: "write",
        remediationEnabled: "1",
        maxAttempts: "4",
        maxDeferredCycles: "6",
        effectiveMode: "write",
        effectiveRemediationEnabled: true
      }
    },
    escapeHtml
  });

  assert.match(html, /option value="write" selected/);
  assert.match(html, /runtimeCompanyProfileV2MaxAttemptsInput"[^>]*value="4"/);
  assert.match(html, /runtimeCompanyProfileV2MaxDeferredCyclesInput"[^>]*value="6"/);
  assert.match(html, /按当前 env 计算的有效模式：write；修复消费：启用/);
});

test("financing report settings describe all scheduled monthly variants", () => {
  const html = renderBackgroundTasksConfigForm({ runtimeConfig: {}, escapeHtml });

  assert.match(html, /中国\/海外\/医疗\/AI 月报/);
  assert.match(html, /分别生成过去 31 天的中国、海外、医疗和 AI 月报/);
});
