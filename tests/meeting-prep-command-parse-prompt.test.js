"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildMeetingPrepCommandParseMessages
} = require("../meeting-prep/meeting-prep-command-parse-prompt.js");

test("meeting prep command parse prompt preserves the user instruction", () => {
  const messages = buildMeetingPrepCommandParseMessages(" 北京大学张牧涵相关公司 ");

  assert.equal(messages[1].content, "北京大学张牧涵相关公司");
  assert.match(messages[0].content, /companyName, attendeeNames/);
  assert.doesNotMatch(messages[0].content, /上一轮解析漏掉了研究对象/);
});

test("meeting prep command parse repair prompt asks the model to recover people and topics", () => {
  const messages = buildMeetingPrepCommandParseMessages("北京大学张牧涵相关公司", {
    repairEmpty: true
  });

  assert.match(messages[0].content, /上一轮解析漏掉了研究对象/);
  assert.match(messages[0].content, /不要因为公司名未知而丢弃人物或主题/);
});
