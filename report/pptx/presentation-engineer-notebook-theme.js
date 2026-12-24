"use strict";

const {
  createPresentationThemeSpec
} = require("./presentation-theme-spec.js");

const colors = Object.freeze({
  white: "FFFFFF",
  paper: "FBF9F2",
  navy: "0B2E4F",
  blue: "2F6FAE",
  cyan: "54A9B8",
  orange: "E9852D",
  green: "2B8A68",
  red: "C94F4F",
  paleBlue: "EDF4F8",
  paleOrange: "FFF2E7",
  paleGreen: "EAF5F0",
  paleRed: "FBEDED",
  paleGray: "F5F3EE",
  border: "D9D4C9",
  grid: "D9E4E8",
  gridDark: "214B73",
  guideDark: "4D7396",
  titleRule: "B7CCDE",
  sectionKicker: "9EC2E1",
  sectionStatement: "D8E3EB",
  ink: "172B3A",
  muted: "5D6B75",
  subtle: "8B918F",
  warning: "C36C24"
});

const created = createPresentationThemeSpec({
  id: "engineer-notebook",
  version: "engineer-notebook-2",
  layout: "LAYOUT_WIDE",
  canvas: { width: 13.333, height: 7.5 },
  fonts: { heading: "Microsoft YaHei", body: "Microsoft YaHei" },
  minimumFontSizes: { deckTitle: 42, slideTitle: 35, body: 16 },
  colors,
  components: {
    page: {
      background: colors.paper,
      grid: colors.grid,
      gridDark: colors.gridDark,
      guide: colors.orange,
      guideDark: colors.guideDark,
      titleRule: colors.titleRule,
      footerRule: colors.titleRule
    },
    cover: {
      background: colors.paper,
      kicker: colors.blue,
      title: colors.navy,
      edition: colors.orange,
      subtitle: colors.muted,
      accent: colors.orange,
      metadata: colors.subtle
    },
    content: {
      background: colors.paper,
      kicker: colors.blue,
      title: colors.navy,
      titleRule: colors.titleRule,
      body: colors.ink,
      muted: colors.muted,
      divider: colors.border,
      footer: colors.subtle
    },
    section: {
      background: colors.navy,
      number: colors.white,
      kicker: colors.sectionKicker,
      title: colors.white,
      statement: colors.sectionStatement,
      defaultAccent: colors.blue
    },
    table: {
      accent: colors.orange,
      headerFill: colors.navy,
      headerText: colors.white,
      primaryRowFill: colors.white,
      alternateRowFill: colors.paleBlue,
      border: colors.paleBlue,
      bodyText: colors.ink
    },
    chart: {
      gridLine: colors.border,
      dataLabel: colors.ink,
      palette: [colors.blue, colors.orange, colors.green, colors.cyan, colors.red],
      takeawayFill: colors.paleBlue,
      takeawayTitle: colors.blue,
      takeawayText: colors.ink
    },
    metrics: {
      label: colors.ink,
      detail: colors.muted
    },
    deal: {
      company: colors.navy,
      thesis: colors.ink,
      divider: colors.border,
      positive: colors.green,
      warning: colors.warning
    },
    sources: {
      heading: colors.navy,
      code: colors.blue,
      title: colors.ink,
      detail: colors.muted
    },
    callout: {
      text: colors.blue,
      fill: colors.paleBlue
    },
    risk: {
      positive: colors.green,
      warning: colors.warning,
      negative: colors.red
    }
  }
});

if (!created.ok) throw new Error(created.error);

const ENGINEER_NOTEBOOK_THEME_SPEC = created.theme;

module.exports = {
  ENGINEER_NOTEBOOK_THEME_SPEC
};
