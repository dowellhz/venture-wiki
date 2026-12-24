"use strict";

const PDF_THEME = Object.freeze({
  variant: "default",
  bodyFontRole: "body",
  colors: Object.freeze({
    ink: "#16243a",
    heading: "#10203a",
    muted: "#64748b",
    subtle: "#7b8798",
    border: "#dfe7f2",
    headerFill: "#f3f6fb",
    alternateFill: "#fafcff",
    quoteRule: "#94a3b8",
    accent: "#d79a00",
    white: "#ffffff"
  }),
  typography: Object.freeze({
    body: Object.freeze({ fontSize: 10.8, lineGap: 3.8 }),
    list: Object.freeze({ fontSize: 10.4, lineGap: 4.2 }),
    quote: Object.freeze({ fontSize: 9.2, lineGap: 3.4 }),
    table: Object.freeze({ bodyFontSize: 9.2, headerFontSize: 9.4, lineGap: 2.8 }),
    financialTable: Object.freeze({ bodyFontSize: 8.2, headerFontSize: 8.2, lineGap: 2.4 })
  })
});

const MEETING_PREP_PDF_THEME = Object.freeze({
  variant: "meetingPrep",
  bodyFontRole: "sans",
  colors: Object.freeze({
    ...PDF_THEME.colors,
    ink: "#373431",
    heading: "#8a402e",
    muted: "#6f6963",
    subtle: "#8a8178",
    border: "#e6ded4",
    headerFill: "#f4eee8",
    alternateFill: "#fbf8f3",
    quoteRule: "#b87863",
    accent: "#8a402e",
    white: "#fdfcf9"
  }),
  typography: Object.freeze({
    ...PDF_THEME.typography,
    body: Object.freeze({ fontSize: 10.9, lineGap: 4.6 }),
    list: Object.freeze({ fontSize: 10.9, lineGap: 5 }),
    quote: Object.freeze({ fontSize: 9.6, lineGap: 4 })
  })
});

const PDF_PROFILE_THEMES = Object.freeze({
  meetingPrep: MEETING_PREP_PDF_THEME
});

const PDF_DOCUMENT_PROFILES = Object.freeze({
  entry: Object.freeze({
    margin: 48,
    creator: "Enterprise Wiki",
    firstPageHeader: false,
    footerText: "Enterprise Wiki"
  }),
  research: Object.freeze({
    margin: 54,
    creator: "Enterprise Wiki",
    firstPageHeader: false,
    footerText: "Enterprise Wiki Research"
  }),
  weeklyFinancing: Object.freeze({
    margin: 54,
    creator: "Enterprise Wiki",
    firstPageHeader: false,
    footerText: "Weekly Financing Digest"
  }),
  meetingPrep: Object.freeze({
    margin: 54,
    creator: "Enterprise Wiki",
    firstPageHeader: false,
    footerText: "Meeting Research Brief"
  }),
  legal: Object.freeze({
    margin: 54,
    creator: "Enterprise Wiki",
    firstPageHeader: false,
    footerText: "Enterprise Wiki Legal"
  })
});

function resolvePdfProfile(name = "research", overrides = {}) {
  const profile = PDF_DOCUMENT_PROFILES[name] || PDF_DOCUMENT_PROFILES.research;
  return {
    ...profile,
    ...overrides,
    theme: overrides.theme || resolvePdfTheme(name)
  };
}

function resolvePdfTheme(name = "research") {
  return PDF_PROFILE_THEMES[name] || PDF_THEME;
}

module.exports = {
  PDF_THEME,
  MEETING_PREP_PDF_THEME,
  PDF_DOCUMENT_PROFILES,
  resolvePdfProfile,
  resolvePdfTheme
};
