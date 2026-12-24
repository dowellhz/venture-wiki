"use strict";

const {
  buildEngineerGridObjects
} = require("./presentation-engineer-notebook-style.js");
const {
  ENGINEER_NOTEBOOK_THEME_SPEC
} = require("./presentation-engineer-notebook-theme.js");

const VC_PRESENTATION_THEME = Object.freeze({
  id: ENGINEER_NOTEBOOK_THEME_SPEC.id,
  version: ENGINEER_NOTEBOOK_THEME_SPEC.version,
  layout: ENGINEER_NOTEBOOK_THEME_SPEC.layout,
  width: ENGINEER_NOTEBOOK_THEME_SPEC.canvas.width,
  height: ENGINEER_NOTEBOOK_THEME_SPEC.canvas.height,
  fonts: ENGINEER_NOTEBOOK_THEME_SPEC.fonts,
  colors: Object.freeze({
    ...ENGINEER_NOTEBOOK_THEME_SPEC.colors,
    china: ENGINEER_NOTEBOOK_THEME_SPEC.colors.orange,
    overseas: ENGINEER_NOTEBOOK_THEME_SPEC.colors.blue,
    positive: ENGINEER_NOTEBOOK_THEME_SPEC.colors.green,
    negative: ENGINEER_NOTEBOOK_THEME_SPEC.colors.red
  }),
  components: ENGINEER_NOTEBOOK_THEME_SPEC.components,
  minimumFontSizes: ENGINEER_NOTEBOOK_THEME_SPEC.minimumFontSizes,
  themeSpec: ENGINEER_NOTEBOOK_THEME_SPEC
});

function applyVcPresentationTheme(presentation, plan = {}) {
  const theme = VC_PRESENTATION_THEME;
  presentation.layout = theme.layout;
  presentation.author = "Enterprise Wiki";
  presentation.company = "Enterprise Wiki";
  presentation.subject = "Enterprise Wiki VC 研究演示文稿";
  presentation.title = String(plan.title || "Enterprise Wiki 报告");
  presentation.lang = "zh-CN";
  presentation.theme = {
    headFontFace: theme.fonts.heading,
    bodyFontFace: theme.fonts.body,
    lang: "zh-CN"
  };
  presentation.defineSlideMaster({
    title: "EW_VC_CONTENT",
    background: { color: theme.components.page.background },
    objects: [
      ...buildEngineerGridObjects(theme),
      {
        line: {
          x: 0.43,
          y: 0,
          w: 0,
          h: theme.height,
          line: { color: theme.components.page.guide, transparency: 12, width: 0.8 }
        }
      },
      {
        line: {
          x: 0.72,
          y: theme.height - 0.46,
          w: theme.width - 1.44,
          h: 0,
          line: { color: theme.components.page.footerRule, width: 0.6 }
        }
      },
      {
        text: {
          text: "Enterprise Wiki｜Engineer Notebook Research",
          options: {
            x: 0.74,
            y: theme.height - 0.34,
            w: 3.2,
            h: 0.16,
            fontFace: theme.fonts.heading,
            fontSize: 8,
            bold: true,
            color: theme.components.content.footer,
            charSpacing: 1,
            margin: 0
          }
        }
      }
    ],
    slideNumber: {
      x: theme.width - 1.0,
      y: theme.height - 0.35,
      w: 0.3,
      h: 0.16,
      fontFace: theme.fonts.body,
      fontSize: 9,
      color: theme.components.content.footer,
      align: "right",
      margin: 0
    }
  });
  return presentation;
}

module.exports = {
  VC_PRESENTATION_THEME,
  applyVcPresentationTheme
};
