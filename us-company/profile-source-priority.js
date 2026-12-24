"use strict";

function sourceTypePriority(type = "") {
  const value = String(type || "");
  if (value === "funding_news") return 10;
  if (value === "external_article") return 15;
  if (value === "accelerator_profile") return 20;
  if (value === "press_release") return 35;
  if (value === "product_page") return 45;
  if (value === "company_blog") return 50;
  if (value === "official_site") return 70;
  if (value === "manual") return 90;
  return 60;
}

module.exports = { sourceTypePriority };
