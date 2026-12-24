"use strict";

const {
  createPresentationTemplateSpec
} = require("./presentation-template-spec.js");

const created = createPresentationTemplateSpec({
  id: "engineer-notebook-vc",
  version: "1",
  themeId: "engineer-notebook",
  description: "白底工程笔记风格的本地可编辑 VC 演示模板",
  inspiration: "Dokie theme roles, group consistency and minimal decoration",
  layouts: [
    layout("cover-notebook", "split", ["cover"], "cover-notebook", { fallback: true }),
    layout("section-engineering", "split", ["section"], "section-engineering", { fallback: true }),
    layout("thesis-statement", "split", ["thesis"], "thesis-statement", { fallback: true }),
    layout("metrics-horizontal", "metric-strip", ["metrics"], "metrics-horizontal", {
      fallback: true,
      capacity: { maximumItems: 4 }
    }),
    layout("chart-full", "split", ["chart"], "chart-full", { fallback: true }),
    layout("chart-with-takeaway", "split", ["chart"], "chart-with-takeaway", {
      emphases: ["conclusion"]
    }),
    layout("table-comparison", "table-dominant", ["table"], "table-comparison", {
      fallback: true,
      capacity: { maximumRows: 10, maximumColumns: 5 }
    }),
    layout("table-ranking", "table-dominant", ["table"], "table-ranking", {
      emphases: ["data", "comparison"],
      capacity: { maximumRows: 10, maximumColumns: 5 }
    }),
    layout("table-matrix", "matrix", ["table"], "table-matrix", {
      capacity: { maximumRows: 8, maximumColumns: 5 }
    }),
    layout("deal-two-column", "deal-focus", ["deal"], "deal-two-column", { fallback: true }),
    layout("bullets-list", "split", ["bullets"], "bullets-list", {
      fallback: true,
      densities: ["normal", "dense"],
      capacity: { minimumItems: 2, maximumItems: 6 }
    }),
    layout("bullets-grouped", "split", ["bullets"], "bullets-grouped", {
      densities: ["normal", "dense"],
      emphases: ["comparison", "conclusion"],
      requiresStructuredData: "bullet-groups",
      capacity: { minimumItems: 2, maximumItems: 6 }
    }),
    layout("bullets-numbered", "split", ["bullets"], "bullets-numbered", {
      densities: ["normal", "dense"],
      capacity: { minimumItems: 3, maximumItems: 6 }
    }),
    layout("bullets-focus", "split", ["bullets"], "bullets-focus", {
      densities: ["sparse"],
      emphases: ["title", "conclusion"],
      capacity: { maximumItems: 1, maximumItemCharacters: 240 }
    }),
    layout("bullets-split", "split", ["bullets"], "bullets-split", {
      densities: ["normal"],
      emphases: ["comparison", "conclusion"],
      capacity: {
        minimumItems: 2,
        maximumItems: 4,
        maximumItemCharacters: 140,
        maximumStackedItemCharacters: 88
      }
    }),
    layout("timeline-native", "timeline", ["bullets", "thesis"], "timeline-native", {
      requiresStructuredData: "timeline",
      capacity: { minimumItems: 2, maximumItems: 6 }
    }),
    layout("matrix-native", "matrix", ["bullets", "thesis"], "matrix-native", {
      requiresStructuredData: "matrix",
      capacity: { minimumItems: 2, maximumItems: 9 }
    }),
    layout("sources-list", "split", ["sources"], "sources-list", { fallback: true }),
    layout("sources-table", "table-dominant", ["sources"], "sources-table", {
      capacity: { maximumItems: 6 }
    })
  ]
});

if (!created.ok) throw new Error(created.error);

const ENGINEER_NOTEBOOK_TEMPLATE_SPEC = created.template;

function layout(id, family, kinds, visualSkeleton, options = {}) {
  return { id, family, kinds, visualSkeleton, ...options };
}

module.exports = {
  ENGINEER_NOTEBOOK_TEMPLATE_SPEC
};
