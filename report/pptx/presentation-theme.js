"use strict";

const PRESENTATION_THEME = Object.freeze({
  layout: "LAYOUT_WIDE",
  width: 13.333,
  height: 7.5,
  fonts: Object.freeze({
    heading: "Microsoft YaHei",
    body: "Microsoft YaHei"
  }),
  colors: Object.freeze({
    navy: "0B1739",
    blue: "2457D6",
    cyan: "2F80ED",
    sky: "EAF2FF",
    paper: "F4F7FB",
    white: "FFFFFF",
    ink: "17233F",
    muted: "66738E",
    subtle: "94A0B8",
    border: "D9E2F0",
    positive: "1F9D73"
  })
});

function applyPresentationTheme(presentation, plan = {}) {
  presentation.layout = PRESENTATION_THEME.layout;
  presentation.author = "Enterprise Wiki";
  presentation.company = "Enterprise Wiki";
  presentation.subject = "Enterprise Wiki 自动生成的可编辑研究演示文稿";
  presentation.title = String(plan.title || "Enterprise Wiki 报告");
  presentation.lang = "zh-CN";
  presentation.theme = {
    headFontFace: PRESENTATION_THEME.fonts.heading,
    bodyFontFace: PRESENTATION_THEME.fonts.body,
    lang: "zh-CN"
  };
  definePresentationMasters(presentation);
  return presentation;
}

function definePresentationMasters(presentation) {
  const { colors, fonts, width, height } = PRESENTATION_THEME;
  presentation.defineSlideMaster({
    title: "EW_CONTENT",
    background: { color: colors.paper },
    objects: [
      {
        rect: {
          x: 0,
          y: 0,
          w: width,
          h: 0.1,
          fill: { color: colors.cyan },
          line: { color: colors.cyan }
        }
      },
      {
        text: {
          text: "ENTERPRISE WIKI",
          options: {
            x: 0.72,
            y: height - 0.42,
            w: 2.3,
            h: 0.18,
            fontFace: fonts.heading,
            fontSize: 7.5,
            bold: true,
            color: colors.subtle,
            charSpacing: 1.2,
            margin: 0
          }
        }
      }
    ],
    slideNumber: {
      x: width - 0.9,
      y: height - 0.43,
      w: 0.3,
      h: 0.18,
      fontFace: fonts.body,
      fontSize: 8,
      color: colors.subtle,
      align: "right",
      margin: 0
    }
  });
}

module.exports = {
  PRESENTATION_THEME,
  applyPresentationTheme
};
