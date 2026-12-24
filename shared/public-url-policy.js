"use strict";

const dns = require("node:dns/promises");
const net = require("node:net");
const { Result } = require("./result.js");

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "instance-data",
  "metadata",
  "metadata.google.internal"
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".home.arpa"
];

function createPublicUrlPolicy({
  resolveHostname = defaultResolveHostname,
  dnsTimeoutMs = 5000
} = {}) {
  async function validate(value, options = {}) {
    let parsed;
    try {
      parsed = new URL(String(value || "").trim());
    } catch {
      return Result.fail("公开 URL 无效", { code: "PUBLIC_URL_INVALID" });
    }
    const auditUrl = sanitizePublicUrlForAudit(parsed);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return Result.fail("公开 URL 只支持 http/https", {
        code: "PUBLIC_URL_SCHEME",
        url: auditUrl
      });
    }
    if (parsed.username || parsed.password) {
      return Result.fail("公开 URL 不允许包含账号或密码", {
        code: "PUBLIC_URL_CREDENTIALS",
        url: auditUrl
      });
    }

    const hostname = normalizeHostname(parsed.hostname);
    if (!hostname || isBlockedHostname(hostname)) {
      return blockedAddressResult(auditUrl);
    }
    if (net.isIP(hostname)) {
      return isPrivateAddress(hostname)
        ? blockedAddressResult(auditUrl)
        : Result.ok({ url: parsed.toString(), hostname, addresses: [hostname] });
    }

    const timeoutMs = clampTimeout(options.timeoutMs, dnsTimeoutMs);
    let addresses;
    try {
      addresses = await withTimeout(
        Promise.resolve().then(() => resolveHostname(hostname)),
        timeoutMs,
        "公开 URL 域名解析超时"
      );
    } catch (error) {
      return Result.fail(error?.message || "公开 URL 域名解析失败", {
        code: "PUBLIC_URL_DNS_FAILED",
        url: auditUrl
      });
    }
    const normalizedAddresses = normalizeResolvedAddresses(addresses);
    if (!normalizedAddresses.length) {
      return Result.fail("公开 URL 域名未解析到地址", {
        code: "PUBLIC_URL_DNS_EMPTY",
        url: auditUrl
      });
    }
    if (normalizedAddresses.some((address) => isPrivateAddress(address))) {
      return blockedAddressResult(auditUrl);
    }
    return Result.ok({
      url: parsed.toString(),
      hostname,
      addresses: normalizedAddresses
    });
  }

  return { validate };
}

async function defaultResolveHostname(hostname) {
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  return records.map((item) => item.address).filter(Boolean);
}

function isBlockedHostname(hostname) {
  const value = normalizeHostname(hostname);
  if (!value || BLOCKED_HOSTNAMES.has(value)) return true;
  return BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => value.endsWith(suffix));
}

function isPrivateAddress(address) {
  const value = normalizeHostname(address).split("%")[0];
  const version = net.isIP(value);
  if (version === 4) return isPrivateIpv4(value);
  if (version === 6) return isPrivateIpv6(value);
  return true;
}

function isPrivateIpv4(address) {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  const value = (
    ((parts[0] << 24) >>> 0)
    + (parts[1] << 16)
    + (parts[2] << 8)
    + parts[3]
  ) >>> 0;
  return IPV4_BLOCKS.some(([network, prefix]) => (
    prefix === 0 || (value & prefixMask(prefix)) === network
  ));
}

function isPrivateIpv6(address) {
  const groups = parseIpv6Groups(address);
  if (!groups) return true;
  if (groups.slice(0, 6).every((group) => group === 0)) {
    if (groups[6] === 0 && groups[7] <= 1) return true;
    const compatibleIpv4 = `${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`;
    return isPrivateIpv4(compatibleIpv4);
  }
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    const mappedIpv4 = `${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`;
    return isPrivateIpv4(mappedIpv4);
  }
  const first = groups[0];
  if ((first & 0xfe00) === 0xfc00) return true;
  if ((first & 0xffc0) === 0xfe80) return true;
  if ((first & 0xff00) === 0xff00) return true;
  if (first === 0x0100 && groups.slice(1, 4).every((group) => group === 0)) return true;
  if (first === 0x2001 && groups[1] === 0x0db8) return true;
  return false;
}

function parseIpv6Groups(address) {
  let value = String(address || "").toLowerCase();
  if (!value) return null;
  const dottedMatch = value.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (dottedMatch) {
    const parts = dottedMatch[1].split(".").map(Number);
    if (parts.some((part) => part < 0 || part > 255)) return null;
    value = `${value.slice(0, -dottedMatch[1].length)}${((parts[0] << 8) | parts[1]).toString(16)}:${((parts[2] << 8) | parts[3]).toString(16)}`;
  }
  if ((value.match(/::/g) || []).length > 1) return null;
  const [leftRaw, rightRaw] = value.split("::");
  const left = leftRaw ? leftRaw.split(":") : [];
  const right = rightRaw ? rightRaw.split(":") : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0 || (!value.includes("::") && missing !== 0)) return null;
  const groups = [
    ...left,
    ...Array(value.includes("::") ? missing : 0).fill("0"),
    ...right
  ].map((part) => Number.parseInt(part || "0", 16));
  if (groups.length !== 8 || groups.some((group) => !Number.isInteger(group) || group < 0 || group > 0xffff)) {
    return null;
  }
  return groups;
}

function normalizeResolvedAddresses(addresses) {
  return (Array.isArray(addresses) ? addresses : [])
    .map((item) => typeof item === "string" ? item : item?.address)
    .map(normalizeHostname)
    .filter(Boolean);
}

function normalizeHostname(value) {
  return String(value || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
}

function sanitizePublicUrlForAudit(value) {
  try {
    const parsed = value instanceof URL ? new URL(value.toString()) : new URL(String(value || ""));
    parsed.username = "";
    parsed.password = "";
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString().slice(0, 500);
  } catch {
    return "";
  }
}

function blockedAddressResult(url) {
  return Result.fail("公开 URL 不能访问本机、内网或保留地址", {
    code: "PUBLIC_URL_PRIVATE_ADDRESS",
    url
  });
}

function clampTimeout(value, fallback) {
  const parsed = Number(value ?? fallback);
  return Number.isFinite(parsed) ? Math.max(50, Math.min(30000, parsed)) : 5000;
}

function withTimeout(promise, timeoutMs, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function prefixMask(prefix) {
  return prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
}

function ipv4Network(address, prefix) {
  const parts = address.split(".").map(Number);
  const value = (
    ((parts[0] << 24) >>> 0)
    + (parts[1] << 16)
    + (parts[2] << 8)
    + parts[3]
  ) >>> 0;
  return [value & prefixMask(prefix), prefix];
}

const IPV4_BLOCKS = [
  ipv4Network("0.0.0.0", 8),
  ipv4Network("10.0.0.0", 8),
  ipv4Network("100.64.0.0", 10),
  ipv4Network("127.0.0.0", 8),
  ipv4Network("169.254.0.0", 16),
  ipv4Network("172.16.0.0", 12),
  ipv4Network("192.0.0.0", 24),
  ipv4Network("192.0.2.0", 24),
  ipv4Network("192.88.99.0", 24),
  ipv4Network("192.168.0.0", 16),
  ipv4Network("198.18.0.0", 15),
  ipv4Network("198.51.100.0", 24),
  ipv4Network("203.0.113.0", 24),
  ipv4Network("224.0.0.0", 4),
  ipv4Network("240.0.0.0", 4)
];

module.exports = {
  createPublicUrlPolicy,
  defaultResolveHostname,
  isBlockedHostname,
  isPrivateAddress,
  sanitizePublicUrlForAudit
};
