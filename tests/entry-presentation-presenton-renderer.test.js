"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const {
  buildPresentonInstructions,
  buildPresentonSlidesMarkdown
} = require("../report/pptx/entry-presentation-presenton-markdown.js");
const {
  createEntryPresentationPresentonRenderer,
  normalizePresentonExportPath,
  resolvePresentonDownloadUrl
} = require("../report/pptx/entry-presentation-presenton-renderer.js");
const {
  createEntryPresentationRendererGateway
} = require("../report/pptx/entry-presentation-renderer-gateway.js");

const plan = {
  entryId: "weekly_medical",
  title: "医疗行业周报",
  slides: [
    { kind: "cover", title: "医疗行业周报", subtitle: "VC 周度观察" },
    {
      kind: "chart",
      title: "本周交易结构",
      takeaway: "中国 3 起，海外 5 起。",
      series: [{ name: "事件数", categories: ["中国", "海外"], values: [3, 5] }]
    }
  ]
};

test("Presenton markdown preserves slide boundaries and chart data", () => {
  const slides = buildPresentonSlidesMarkdown(plan);
  assert.equal(slides.length, 2);
  assert.match(slides[0], /医疗行业周报/);
  assert.doesNotMatch(slides[0], /2026-07-04/);
  assert.match(slides[1], /\| 中国 \| 3 \|/);
  assert.match(slides[1], /\| 海外 \| 5 \|/);
});

test("Presenton consumes the versioned VC playbook instead of a separate style prompt", () => {
  const instructions = buildPresentonInstructions(plan);

  assert.match(instructions, /设计规范版本：vc-engineer-notebook-8/);
  assert.match(instructions, /表格最多 5 列、5 行/);
  assert.match(instructions, /标题至少 35pt 且不得换行/);
  assert.match(instructions, /不得增加、删除、合并、拆分或改写事实/);
  assert.match(instructions, /#E9852D/);
});

test("Presenton renderer generates, downloads and validates a same-origin PPTX", async () => {
  const calls = [];
  const buffer = Buffer.from("generated-pptx");
  const renderer = createEntryPresentationPresentonRenderer({
    config: {
      enabled: true,
      baseUrl: "http://127.0.0.1:40000",
      template: "executive",
      timeoutMs: 30_000
    },
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      if (calls.length === 1) {
        return {
          ok: true,
          json: async () => ({
            path: "/app_data/presentations/medical.pptx",
            edit_path: "/presentation/edit/weekly_medical",
            presentation_id: "weekly_medical"
          })
        };
      }
      return { ok: true, arrayBuffer: async () => buffer };
    },
    inspect: () => Result.ok({ bytes: buffer.length, slideCount: 2 }),
    inspectGrounding: async () => Result.ok()
  });

  const result = await renderer.render(plan);

  assert.equal(result.ok, true);
  assert.equal(result.presentationId, "weekly_medical");
  assert.equal(result.editPath, "/presentation/edit/weekly_medical");
  assert.deepEqual(result.buffer, buffer);
  assert.equal(calls.length, 2);
  const request = JSON.parse(calls[0].options.body);
  assert.equal(request.template, "executive");
  assert.equal(request.web_search, false);
  assert.equal(request.include_title_slide, false);
  assert.equal(request.slides_markdown.length, 2);
});

test("renderer gateway automatically falls back when Presenton validation fails", async () => {
  const gateway = createEntryPresentationRendererGateway({
    primary: {
      isEnabled: () => true,
      render: async () => Result.fail("缺少输入数字：5")
    },
    fallback: { render: async () => Buffer.from("fallback") }
  });

  const result = await gateway.render(plan);

  assert.equal(result.ok, true);
  assert.equal(result.renderer, "pptxgenjs");
  assert.equal(result.buffer.toString(), "fallback");
  assert.match(result.warning, /缺少输入数字/);
});

test("renderer gateway skips Presenton when an external attempt is already reserved", async () => {
  let primaryCalls = 0;
  const gateway = createEntryPresentationRendererGateway({
    primary: {
      isEnabled: () => true,
      render: async () => {
        primaryCalls += 1;
        return Result.ok({ buffer: Buffer.from("primary") });
      }
    },
    fallback: { render: async () => Buffer.from("fallback") }
  });

  const result = await gateway.render(plan, { skipPrimaryRenderer: true });

  assert.equal(result.ok, true);
  assert.equal(result.renderer, "pptxgenjs");
  assert.equal(result.buffer.toString(), "fallback");
  assert.equal(primaryCalls, 0);
  assert.match(result.warning, /不重复调用/);
});

test("Presenton download URL must stay on configured origin", () => {
  assert.equal(
    resolvePresentonDownloadUrl("http://127.0.0.1:40000", "/app_data/output.pptx").href,
    "http://127.0.0.1:40000/app_data/output.pptx"
  );
  assert.throws(
    () => resolvePresentonDownloadUrl("http://127.0.0.1:40000", "https://evil.example/output.pptx"),
    /非同源/
  );
  assert.equal(
    normalizePresentonExportPath("/Users/test/Presenton/exports/医疗周报.pptx"),
    "/app_data/exports/%E5%8C%BB%E7%96%97%E5%91%A8%E6%8A%A5.pptx"
  );
});
