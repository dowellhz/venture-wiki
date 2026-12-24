"use strict";

function hasFinancingHeadlineNoise(value) {
  const text = cleanCell(value);
  if (!text) return false;
  if (/(?:完成|获得|获|取得|拿到|得到|得)了?.*(?:超|近|约)?\d+(?:\.\d+)?\s*(?:亿|万)(?:元|人民币|美元|美金|港元)?\s*(?:种子\+\+轮|种子\+轮|种子轮|天使\+轮|天使轮|Pre[-\s]?[ABC]\+?轮?|[A-F](?:\d+)?\+?轮|融资|投资)/i.test(text)) return true;
  if (/(?:完成|获得|获|取得|拿到|得到|得)了?.*(?:种子\+\+轮|种子\+轮|种子轮|天使\+轮|天使轮|Pre[-\s]?[ABC]\+?轮?|[A-F](?:\d+)?\+?轮|融资|投资).*(?:超|近|约)?\d+(?:\.\d+)?\s*(?:亿|万)(?:元|人民币|美元|美金|港元)?/i.test(text)) return true;
  if (/(?:超|近|约)?\d+(?:\.\d+)?\s*(?:亿|万)(?:元|人民币|美元|美金|港元)?\s*(?:种子\+\+轮|种子\+轮|种子轮|天使\+轮|天使轮|Pre[-\s]?[ABC]\+?轮?|[A-F](?:\d+)?\+?轮|融资|投资)/i.test(text)) return true;
  if (/(?:融资|投资|估值|募资|融资额|金额).*(?:\d|亿|万|美元|人民币|美金|港元)/i.test(text)) return true;
  if (/(?:首轮|新一轮|天使|种子|Pre[-\s]?[ABC]|[A-F](?:\d+)?\+?轮).*(?:融资|投资|估值|金额|\d|亿|万|美元|人民币)/i.test(text)) return true;
  if (/(?:完成|获得|获|宣布).*(?:战略|融资|投资|轮)$/.test(text)) return true;
  if (/(?:参投|领投|跟投|投资方).*(?:\d|亿|万|美元|人民币)/i.test(text)) return true;
  return false;
}

function cleanCell(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  hasFinancingHeadlineNoise
};
