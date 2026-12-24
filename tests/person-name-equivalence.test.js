"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  normalizePersonNameIdentity,
  personNamesEquivalent
} = require("../shared/person-name-equivalence.js");

test("person name equivalence ignores explicit honorifics and credentials", () => {
  assert.equal(personNamesEquivalent("Ivan Horak", "Dr. Ivan Horak"), true);
  assert.equal(personNamesEquivalent("Jane Doe", "Prof. Jane Doe, Ph.D."), true);
  assert.equal(personNamesEquivalent("张三", "张三博士"), true);
});

test("person name equivalence preserves actual identity differences", () => {
  assert.equal(personNamesEquivalent("Ivan Horak", "Ivan Novak"), false);
  assert.equal(personNamesEquivalent("彭杨", "杨鹏"), false);
  assert.equal(personNamesEquivalent("", "Dr. Ivan Horak"), false);
});

test("person name identity normalization keeps punctuation variants stable", () => {
  assert.equal(normalizePersonNameIdentity("Dr. Jean-Luc O’Neil"), "jeanluconeil");
});
