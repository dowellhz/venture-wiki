"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { create, reviewItemActionTarget, reviewItemHref } = require("../frontend/review-inbox-view.js");

test("review inbox view exposes direct actions with stable domain targets", () => {
  const view = create({ escapeHtml: (value) => String(value) });
  const html = view.render({
    status: "ready",
    payload: {
      summary: { total: 2, byKind: { draft: 1, person_duplicate: 1 } },
      items: [{
        id: "draft:draft_1",
        kind: "draft",
        title: "Alpha 草稿",
        summary: "来源不足",
        reasons: ["来源不足", "关键事实冲突"],
        severity: "high",
        target: { refId: "draft_1" },
        actions: [{ label: "前往草稿审核", targetView: "review" }]
      }, {
        id: "person_duplicate:person_1",
        kind: "person_duplicate",
        title: "陈东坡 / 陈东坡",
        summary: "需要确认是否为同一人物",
        severity: "medium",
        target: { refId: "person_1", label: "陈东坡" },
        actions: [{ label: "前往人物核验", targetView: "review" }]
      }]
    }
  });

  assert.match(html, /2<\/strong> 全部/);
  assert.match(html, /Alpha 草稿/);
  assert.match(html, /待办原因：/);
  assert.match(html, /来源不足；关键事实冲突/);
  assert.doesNotMatch(html, /查看处理说明|<details/);
  assert.match(html, /将进入草稿审核页并定位到该草稿/);
  assert.match(html, /view=review&amp;draft=draft_1|view=review&draft=draft_1/);
  assert.match(html, /data-operation-draft="draft_1"/);
  assert.match(html, /将进入人物核验界面/);
  assert.match(html, /view=review&amp;draft=person_1|view=review&draft=person_1/);
  assert.match(html, /data-operation-draft="person_1"/);
  assert.doesNotMatch(html, /核验公司|view=us/);
});

test("review inbox links preserve the target domain route", () => {
  assert.equal(
    reviewItemHref(
      { kind: "draft", target: { refId: "draft_1", label: "Acme AI" } },
      { targetView: "review" }
    ),
    "?view=review&draft=draft_1"
  );
  assert.equal(
    reviewItemHref(
      { kind: "person_duplicate", target: { refId: "person_left::person_right", label: "张刘 / 张刘" } },
      { targetView: "review" }
    ),
    "?view=review&draft=person_left%3A%3Aperson_right"
  );
  assert.equal(
    reviewItemActionTarget({ kind: "person_duplicate", target: { refId: "person_left::person_right" } }),
    "person_left::person_right"
  );
});
