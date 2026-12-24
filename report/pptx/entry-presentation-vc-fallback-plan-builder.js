"use strict";

const {
  paginateVcTableRows
} = require("./entry-presentation-vc-table-layout.js");
const {
  compactPresentationBulletGroups,
  normalizePresentationBulletGroups
} = require("./presentation-bullet-grouping.js");
const {
  compactFallbackText,
  joinFallbackFragments,
  mergeNumberedFallbackFragments,
  shouldJoinFallbackFragments,
  splitFallbackSentences
} = require("./entry-presentation-vc-fallback-text.js");
const {
  mergeFallbackFinancingCompanySlides
} = require("./entry-presentation-vc-fallback-deal-table-builder.js");
const {
  selectConcisePresentationTitle
} = require("./presentation-title-policy.js");
const {
  composeFallbackStoryboard,
  finalizeFallbackPresentationPlan,
  normalizeMaximumSlides
} = require("./entry-presentation-fallback-storyboard-builder.js");

function buildVcFallbackPresentationPlan(basisPlan = {}, options = {}) {
  const maximumSlides = normalizeMaximumSlides(options.maximumSlides);
  const dataset = options.dataset || {};
  const slides = attachFallbackDataNotes(Array.isArray(basisPlan.slides) ? basisPlan.slides : []);
  const cover = slides.find((slide) => slide.kind === "cover") || {
    kind: "cover",
    title: basisPlan.title || "Enterprise Wiki 报告"
  };
  const sources = slides.filter((slide) => slide.kind === "sources");
  const budget = Math.max(1, maximumSlides - 1 - sources.length);
  const candidates = [];
  const bulletGroups = collectFallbackBulletGroups(slides);
  const tableGroupCounts = new Map();
  const tableGroups = collectFallbackTableGroups(slides);
  for (const [slideIndex, slide] of slides.entries()) {
    if (["cover", "sources"].includes(slide.kind)) continue;
    const key = fallbackBaseTitle(slide);
    if (/^(?:参考来源|来源说明)$/.test(key)) continue;
    if (slide.kind === "bullets") {
      const groupKey = fallbackContentGroupKey(slide);
      const group = bulletGroups.get(groupKey);
      if (!group || group.firstIndex !== slideIndex) continue;
      candidates.push(decorateFallbackSlide(buildFallbackBulletGroup(slide, group.slides)));
      continue;
    }
    if (slide.kind === "table") {
      const groupKey = fallbackTableGroupKey(slide);
      const group = tableGroups.get(groupKey);
      if (!group || group.firstIndex !== slideIndex) continue;
      const used = tableGroupCounts.get(groupKey) || 0;
      const remaining = Math.max(0, 2 - used);
      if (!remaining) continue;
      const chunks = splitFallbackTable({ ...slide, rows: group.rows }, remaining);
      candidates.push(...chunks.map(decorateFallbackSlide));
      tableGroupCounts.set(groupKey, used + chunks.length);
      continue;
    }
    candidates.push(decorateFallbackSlide(slide));
  }
  const mergedCandidates = mergeFallbackFinancingCompanySlides(mergeSparseSectionSlides(candidates));
  const selected = selectBalancedFallbackSlides(mergedCandidates, budget);
  const compacted = disambiguateFallbackTitles(selected.slice(0, budget).map(compactFallbackSlide));
  const fallbackSlides = composeFallbackStoryboard({
    cover,
    contentSlides: compacted,
    sourceSlides: sources,
    dataset,
    maximumSlides
  });
  return finalizeFallbackPresentationPlan(basisPlan, fallbackSlides);
}

function compactFallbackSlide(slide = {}) {
  const originalTitle = normalizeFallbackTitle(slide.title);
  const conciseTitle = selectConcisePresentationTitle(originalTitle, [
    String(slide.baseTitle || "").replace(/^\s*\d+[.、]\s*/, "").trim(),
    String(slide.sectionTitle || "").trim()
  ]);
  const movedTitle = conciseTitle !== originalTitle ? originalTitle : "";
  const takeaway = slide.takeaway || movedTitle;
  if (slide.kind !== "bullets") return { ...slide, title: conciseTitle, takeaway };
  const grouped = compactPresentationBulletGroups(slide, { compactText: compactFallbackText });
  if (grouped) {
    return {
      ...slide,
      title: conciseTitle,
      takeaway,
      bullets: grouped.bullets,
      bulletGroups: grouped.groups
    };
  }
  const bullets = (slide.bullets || []).slice(0, 4);
  const maximum = bullets.length <= 1 ? 180 : bullets.length === 2 ? 140 : bullets.length === 3 ? 110 : 90;
  return {
    ...slide,
    title: conciseTitle,
    takeaway,
    bullets: bullets.map((bullet) => compactFallbackText(bullet, maximum))
  };
}

function normalizeFallbackTitle(value = "") {
  return String(value || "")
    .replace(/[：:]\s*1[.、][\s\S]*$/, "")
    .replace(/^\s*\d+[.、]\s*/, "")
    .replace(/^重点公司\s*\d+\s*[：:]\s*/, "重点公司：")
    .replace(/\s+/g, " ")
    .trim();
}

function disambiguateFallbackTitles(slides = []) {
  const seen = new Set();
  return slides.map((slide) => {
    const title = String(slide.title || "").trim();
    if (!title || !seen.has(title)) {
      seen.add(title);
      return slide;
    }
    const continuedTitle = /（续）$/.test(title) ? title : `${title}（续）`;
    seen.add(continuedTitle);
    return { ...slide, title: continuedTitle, continuation: true };
  });
}

function attachFallbackDataNotes(sourceSlides = []) {
  const slides = sourceSlides.map((slide) => ({ ...slide }));
  const removed = new Set();
  for (let index = 0; index < slides.length; index += 1) {
    const slide = slides[index];
    if (slide.kind !== "bullets") continue;
    const bullets = (slide.bullets || []).filter(Boolean);
    const length = bullets.reduce((total, bullet) => total + String(bullet).length, 0);
    if (!bullets.length || bullets.length > 2 || length > 220) continue;
    const next = slides[index + 1];
    const previous = slides[index - 1];
    const target = isRelatedDataSlide(slide, next)
      ? next
      : isRelatedDataSlide(slide, previous) ? previous : null;
    if (!target) continue;
    const note = compactFallbackText(joinFallbackFragments(bullets), 128);
    if (!/(?:如下|如下所示)[:：]?$/.test(note)) {
      target.takeaway = compactFallbackText([target.takeaway, note].filter(Boolean).join("；"), 150);
    }
    removed.add(index);
  }
  return slides.filter((_slide, index) => !removed.has(index));
}

function isRelatedDataSlide(contentSlide = {}, dataSlide = {}) {
  if (!["chart", "table"].includes(dataSlide?.kind)) return false;
  if (fallbackContentGroupKey(contentSlide) === fallbackContentGroupKey(dataSlide)) return true;
  const sectionTitle = String(contentSlide.sectionTitle || "").trim();
  return Boolean(
    sectionTitle
      && fallbackBaseTitle(contentSlide) === sectionTitle
      && sectionTitle === String(dataSlide.sectionTitle || "").trim()
  );
}

function collectFallbackBulletGroups(slides = []) {
  const groups = new Map();
  slides.forEach((slide, index) => {
    if (slide.kind !== "bullets") return;
    const key = fallbackContentGroupKey(slide);
    const group = groups.get(key) || { firstIndex: index, slides: [] };
    group.slides.push(slide);
    groups.set(key, group);
  });
  return groups;
}

function buildFallbackBulletGroup(slide = {}, groupSlides = []) {
  const bulletGroups = mergeFallbackBulletGroups(groupSlides);
  const bullets = mergeNumberedFallbackFragments(
    groupSlides.flatMap((item) => item.bullets || []).filter(Boolean)
  );
  let content = bullets;
  if (shouldJoinFallbackFragments(bullets)) {
    const joined = joinFallbackFragments(bullets);
    const sentences = splitFallbackSentences(joined);
    content = sentences.length > 1 && sentences.length <= 3 ? sentences : [joined];
  }
  return {
    ...slide,
    title: fallbackBaseTitle(slide),
    bullets: content,
    bulletGroups
  };
}

function mergeFallbackBulletGroups(slides = []) {
  const merged = [];
  for (const slide of slides) {
    for (const group of normalizePresentationBulletGroups(slide)) {
      const previous = merged.at(-1);
      if (previous?.id === group.id) {
        previous.items.push(...group.items);
        previous.continued = true;
      } else {
        merged.push({ ...group, items: [...group.items] });
      }
    }
  }
  return merged;
}

function decorateFallbackSlide(slide = {}) {
  const sectionTitle = String(slide.sectionTitle || "").trim();
  const baseTitle = fallbackBaseTitle(slide);
  const conciseTitle = String(slide.title || "").replace(/[：:]\s*1[.、][\s\S]*$/, "").trim();
  const region = /^中国医疗融资/.test(sectionTitle) ? "中国" : /^海外医疗融资/.test(sectionTitle) ? "海外" : "";
  const regionalTitles = {
    总体情况: `${region}融资总体情况`,
    赛道分布: `${region}赛道分布`,
    代表性大额融资: `${region}代表性大额融资`,
    投资方结构: `${region}投资方结构`
  };
  const isTopObservation = /大额融资\s*Top\s*10/i.test(baseTitle)
    && (slide.headers || []).some((header) => /关键观察/.test(String(header || "")));
  return {
    ...slide,
    title: isTopObservation
      ? "大额融资 Top 10：关键观察"
      : region && regionalTitles[baseTitle] ? regionalTitles[baseTitle] : conciseTitle,
    kicker: slide.kicker || sectionTitle
  };
}

function mergeSparseSectionSlides(candidates = []) {
  const regional = mergeRegionalOverviewSlides(candidates);
  const merged = [];
  for (let index = 0; index < regional.length;) {
    const first = regional[index];
    const sectionTitle = String(first.sectionTitle || "").trim();
    const run = [];
    while (index + run.length < regional.length) {
      const slide = regional[index + run.length];
      if (!isSparseSectionSlide(slide, sectionTitle)) break;
      run.push(slide);
    }
    if (run.length < 3) {
      merged.push(first);
      index += 1;
      continue;
    }
    for (let offset = 0; offset < run.length; offset += 4) {
      merged.push(buildMergedSectionSlide(sectionTitle, run.slice(offset, offset + 4)));
    }
    index += run.length;
  }
  return merged;
}

function isSparseSectionSlide(slide = {}, sectionTitle) {
  if (!sectionTitle || slide.kind !== "bullets" || String(slide.sectionTitle || "").trim() !== sectionTitle) return false;
  return fallbackBaseTitle(slide) !== sectionTitle && (slide.bullets || []).length <= 3;
}

function buildMergedSectionSlide(sectionTitle, slides) {
  const labels = slides.map((slide) => fallbackBaseTitle(slide).replace(/（[^）]+起）/g, ""));
  const title = /医疗细分赛道趋势/.test(sectionTitle)
    ? `医疗细分赛道：${labels.slice(0, 3).join("、")}${labels.length > 3 ? "等" : ""}`
    : /国内与海外医疗投资对比/.test(sectionTitle)
      ? "中外医疗投资：监管、临床与支付路径"
      : `${sectionTitle}：${labels.slice(0, 3).join("、")}${labels.length > 3 ? "等" : ""}`;
  return {
    ...slides[0],
    baseTitle: sectionTitle,
    title,
    bullets: slides.map((slide, index) => `${labels[index]}：${joinFallbackFragments(slide.bullets || [])}`)
  };
}

function mergeRegionalOverviewSlides(candidates = []) {
  return [
    { baseTitle: "总体情况", title: "中外医疗融资总体情况", kicker: "市场概览" },
    { baseTitle: "投资方结构", title: "中外医疗投资方结构", kicker: "资本结构" }
  ].reduce((slides, rule) => mergeRegionalComparisonGroup(slides, rule), candidates);
}

function mergeRegionalComparisonGroup(candidates, rule) {
  const matches = candidates.map((slide, index) => ({ slide, index })).filter(({ slide }) => (
    slide.kind === "bullets"
      && fallbackBaseTitle(slide) === rule.baseTitle
      && /^(?:中国|海外)医疗融资/.test(String(slide.sectionTitle || ""))
  ));
  if (matches.length < 2) return candidates;
  const firstIndex = matches[0].index;
  const indexes = new Set(matches.map((match) => match.index));
  const merged = {
    ...matches[0].slide,
    baseTitle: rule.baseTitle,
    title: rule.title,
    kicker: rule.kicker,
    bullets: matches.map(({ slide }) => {
      const label = /^中国/.test(String(slide.sectionTitle || "")) ? "中国" : "海外";
      return `${label}：${joinFallbackFragments(slide.bullets || [])}`;
    })
  };
  return candidates.flatMap((slide, index) => {
    if (index === firstIndex) return [merged];
    return indexes.has(index) ? [] : [slide];
  });
}

function fallbackBaseTitle(slide = {}) {
  return String(slide.baseTitle || slide.title || "").replace(/（续[^）]*）/g, "").trim();
}

function fallbackContentGroupKey(slide = {}) {
  return `${String(slide.sectionTitle || "").trim()}\u0000${fallbackBaseTitle(slide)}`;
}

function selectBalancedFallbackSlides(candidates = [], maximum = 1) {
  if (candidates.length <= maximum) return candidates;
  const selectedIndexes = new Set();
  const anchors = [
    { match: /摘要|概览|快照/, limit: 1 },
    { match: /数据来源|采集范围|偏差|局限|样本口径/, limit: 1 },
    { match: /总体情况|区域|中国.*融资|海外.*融资/, limit: 2 },
    { match: /赛道分布|医疗细分赛道趋势/, limit: 1 },
    { match: /医疗器械|创新药|AI医疗/, limit: 3 },
    { match: /轮次|创业阶段/, limit: 2 },
    { match: /金额区间|金额分层|资本集中/, limit: 2 },
    { match: /投资机构|投资方结构/, limit: 1 },
    { match: /国内与海外|中外.*对比|规模与结构对比|细分赛道对比/, limit: 2 },
    { match: /大额融资\s*Top|重点公司|代表性大额融资/, limit: 2, prefer: /Top|table/i },
    { match: /临床|商业化/, limit: 1, prefer: /临床商业化关键观察/ },
    { match: /未来|下月观察/, limit: 1 },
    { match: /风险|待核验|未披露金额/, limit: 2 }
  ];
  for (const anchor of anchors) {
    const matches = candidates.map((slide, index) => ({ slide, index }))
      .filter(({ slide }) => anchor.match.test(fallbackSlideTitle(slide)))
      .sort((left, right) => anchorPreference(right.slide, anchor.prefer) - anchorPreference(left.slide, anchor.prefer));
    const selectedTitles = new Set();
    for (const match of matches) {
      const title = fallbackContentGroupKey(match.slide);
      if (selectedTitles.has(title)) continue;
      selectedTitles.add(title);
      selectedIndexes.add(match.index);
      if (selectedTitles.size >= anchor.limit) break;
    }
  }
  for (const index of balancedIndexes(candidates.length)) {
    if (selectedIndexes.size >= maximum) break;
    selectedIndexes.add(index);
  }
  return Array.from(selectedIndexes)
    .sort((left, right) => left - right)
    .slice(0, maximum)
    .map((index) => candidates[index]);
}

function fallbackSlideTitle(slide = {}) {
  return `${slide.sectionTitle || ""} ${slide.baseTitle || ""} ${slide.title || ""}`;
}

function anchorPreference(slide, prefer) {
  let score = slide.kind === "table" ? 1 : 0;
  if (prefer && prefer.test(fallbackSlideTitle(slide))) score += 2;
  if (/（续/.test(String(slide.title || ""))) score -= 1;
  return score;
}

function balancedIndexes(length) {
  if (length <= 0) return [];
  const indexes = [];
  const seen = new Set();
  const append = (value) => {
    const index = Math.max(0, Math.min(length - 1, Math.round(value)));
    if (seen.has(index)) return;
    seen.add(index);
    indexes.push(index);
  };
  for (let divisions = 1; divisions < length; divisions *= 2) {
    for (let part = 0; part <= divisions; part += 1) {
      append((part * (length - 1)) / divisions);
    }
  }
  for (let index = 0; index < length; index += 1) append(index);
  return indexes;
}

function splitFallbackTable(slide, remainingBudget) {
  if (remainingBudget <= 0) return [];
  const rows = Array.isArray(slide.rows) ? slide.rows : [];
  const pages = rebalanceFallbackTablePages(paginateVcTableRows(slide.headers || [], rows, {
    maxHeight: slide.takeaway ? 4.12 : 4.88,
    maximumRows: 10
  }).slice(0, remainingBudget));
  return pages.map((page, index) => ({
      ...slide,
      title: index ? `${slide.baseTitle || slide.title}（续）` : slide.title,
      takeaway: index ? "" : slide.takeaway,
      headers: (slide.headers || []).slice(0, 5),
      rows: page.map((row) => (row || []).slice(0, 5))
    }));
}

function rebalanceFallbackTablePages(pages = []) {
  if (pages.length !== 2 || pages[1].length >= 3 || pages[0].length <= 4) return pages;
  const first = pages[0].slice();
  const second = pages[1].slice();
  while (second.length < 3 && first.length > 4) second.unshift(first.pop());
  return [first, second];
}

function collectFallbackTableGroups(slides) {
  const groups = new Map();
  slides.forEach((slide, index) => {
    if (slide.kind !== "table") return;
    const key = fallbackTableGroupKey(slide);
    const group = groups.get(key) || { firstIndex: index, rows: [] };
    group.rows.push(...(Array.isArray(slide.rows) ? slide.rows : []));
    groups.set(key, group);
  });
  return groups;
}

function fallbackTableGroupKey(slide = {}) {
  return `${fallbackContentGroupKey(slide)}\u0000${(slide.headers || []).map(String).join("\u0001")}`;
}

module.exports = {
  buildVcFallbackPresentationPlan,
  selectBalancedFallbackSlides
};
