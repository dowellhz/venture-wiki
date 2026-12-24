function createAuditRecorder(appendAuditEvent = async () => {}) {
  const record = async (type, detail = {}) => {
    if (typeof appendAuditEvent !== "function") return null;
    return appendAuditEvent(type, detail);
  };
  return {
    record,
    withAudit: (fn, config = {}) => withAudit(fn, { ...config, auditService: { record } }),
    createAuditedService: (service, config = {}) => createAuditedService(service, { ...config, auditService: { record } })
  };
}

function withAudit(fn, {
  auditService,
  eventType,
  detail = () => ({}),
  shouldAudit = () => true
} = {}) {
  if (typeof fn !== "function") {
    throw new TypeError("withAudit requires a function");
  }
  if (!eventType) {
    throw new TypeError("withAudit requires an eventType");
  }
  return async function auditedFunction(...args) {
    const startedAt = Date.now();
    try {
      const result = await fn.apply(this, args);
      const status = result?.ok === false ? "failed" : "success";
      if (shouldAudit({ args, result, status, thisArg: this }) !== false) {
        await recordAuditEvent(auditService, eventType, {
          ...buildAuditDetail(detail, { args, result, status, thisArg: this }),
          status,
          durationMs: Date.now() - startedAt
        });
      }
      return result;
    } catch (error) {
      const status = "error";
      if (shouldAudit({ args, error, status, thisArg: this }) !== false) {
        await recordAuditEvent(auditService, eventType, {
          ...buildAuditDetail(detail, { args, error, status, thisArg: this }),
          status,
          durationMs: Date.now() - startedAt,
          error: error?.message || String(error)
        });
      }
      throw error;
    }
  };
}

function createAuditedService(service, {
  auditService,
  auditMap = {},
  includeUnmapped = false
} = {}) {
  if (!service || typeof service !== "object") {
    throw new TypeError("createAuditedService requires a service object");
  }
  const audited = Object.create(Object.getPrototypeOf(service));
  for (const key of Reflect.ownKeys(service)) {
    const value = service[key];
    if (typeof value !== "function") {
      audited[key] = value;
      continue;
    }
    const auditConfig = auditMap[key];
    if (!auditConfig && !includeUnmapped) {
      audited[key] = value.bind(service);
      continue;
    }
    const config = normalizeAuditConfig(auditConfig || key);
    audited[key] = withAudit(value.bind(service), {
      auditService,
      eventType: config.eventType,
      detail: config.detail,
      shouldAudit: config.shouldAudit
    });
  }
  return audited;
}

async function recordAuditEvent(auditService, eventType, detail) {
  if (!auditService) return null;
  if (typeof auditService === "function") return auditService(eventType, detail);
  if (typeof auditService.record === "function") return auditService.record(eventType, detail);
  if (typeof auditService.appendAuditEvent === "function") return auditService.appendAuditEvent(eventType, detail);
  return null;
}

function normalizeAuditConfig(config) {
  if (typeof config === "string" || typeof config === "symbol") return { eventType: config };
  return {
    eventType: config.eventType,
    detail: config.detail,
    shouldAudit: config.shouldAudit
  };
}

function buildAuditDetail(detail, context) {
  if (typeof detail === "function") return detail(context) || {};
  return detail || {};
}

module.exports = {
  createAuditRecorder,
  createAuditedService,
  withAudit
};
