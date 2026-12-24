"use strict";

function createCrawlerSearchChannelService({
  failoverPolicy,
  fetchProvidersQueries,
  fetchWebSearchQueries,
  fetchWebSearchGenericQueries,
  fetchConfiguredSearchProviderResult,
  startupSiteSearchService,
  searchHintMatchesCompany
} = {}) {
  function runCompanyChannels({
    companyName,
    selectedQueries,
    context,
    config,
    crawlerProviders,
    customSearchOnly,
    configuredSearchProvider,
    webSearchEnabled,
    webSearchConfig,
    webSearchProvider,
    startupSiteEnabled,
    startupSiteQueries,
    enabledStartupSites
  }) {
    return failoverPolicy.run({
      subject: companyName,
      queries: selectedQueries,
      context,
      channels: [
        crawlerProviders.length ? {
          key: "crawler",
          provider: crawlerProviders.map((provider) => provider.label).join(" + "),
          role: "primary",
          execute: () => fetchProvidersQueries(crawlerProviders, selectedQueries, context, config, {
            subject: companyName,
            filterPage: (page) => searchHintMatchesCompany(page, companyName)
          })
        } : null,
        customSearchOnly ? {
          key: "configured",
          provider: configuredSearchProvider,
          role: "primary",
          execute: () => fetchConfiguredSearchProviderResult(
            companyName,
            selectedQueries,
            context,
            config
          )
        } : null,
        webSearchEnabled ? {
          key: "web-search",
          provider: webSearchProvider,
          role: crawlerProviders.length || customSearchOnly ? "fallback" : "primary",
          execute: () => fetchWebSearchQueries(webSearchConfig, companyName, selectedQueries, context)
        } : null,
        startupSiteEnabled ? {
          key: "startup-sites",
          provider: "StartupSites",
          role: "supplemental",
          execute: () => startupSiteSearchService.fetchStartupSiteSearchResult(
            companyName,
            startupSiteQueries,
            context,
            enabledStartupSites
          )
        } : null
      ]
    });
  }

  function runGenericChannels({
    subject,
    normalizedQueries,
    context,
    config,
    crawlerProviders,
    customSearchOnly,
    configuredSearchProvider,
    webSearchEnabled,
    webSearchConfig,
    webSearchProvider,
    startupSiteQueries,
    enabledStartupSites
  }) {
    return failoverPolicy.run({
      subject,
      queries: normalizedQueries,
      context,
      channels: [
        crawlerProviders.length ? {
          key: "crawler",
          provider: crawlerProviders.map((provider) => provider.label).join(" + "),
          role: "primary",
          execute: () => fetchProvidersQueries(crawlerProviders, normalizedQueries, context, config)
        } : null,
        customSearchOnly ? {
          key: "configured",
          provider: configuredSearchProvider,
          role: "primary",
          execute: () => fetchConfiguredSearchProviderResult(subject, normalizedQueries, context, config)
        } : null,
        webSearchEnabled ? {
          key: "web-search",
          provider: webSearchProvider,
          role: crawlerProviders.length || customSearchOnly ? "fallback" : "primary",
          execute: () => fetchWebSearchGenericQueries(webSearchConfig, subject, normalizedQueries, context)
        } : null,
        enabledStartupSites.length ? {
          key: "startup-sites",
          provider: "StartupSites",
          role: "supplemental",
          execute: () => startupSiteSearchService.fetchStartupSiteSearchResult(
            subject,
            startupSiteQueries,
            context,
            enabledStartupSites,
            { strictCompanyMatch: false }
          )
        } : null
      ]
    });
  }

  return { runCompanyChannels, runGenericChannels };
}

module.exports = { createCrawlerSearchChannelService };
