"use strict";

const os = require("node:os");

function readSystemStatus({ processRuntime = process, osRuntime = os, now = () => new Date().toISOString() } = {}) {
  const memory = processRuntime.memoryUsage();
  const cpuUsage = processRuntime.cpuUsage();
  const uptimeSeconds = processRuntime.uptime();
  const cpuTotalMicros = cpuUsage.user + cpuUsage.system;
  const cpuPercentSinceStart = uptimeSeconds > 0
    ? (cpuTotalMicros / 1000) / (uptimeSeconds * 1000) * 100
    : 0;
  const totalMemory = osRuntime.totalmem();
  const freeMemory = osRuntime.freemem();
  return {
    ok: true,
    time: now(),
    process: {
      pid: processRuntime.pid,
      uptimeSeconds,
      cpu: {
        userMicros: cpuUsage.user,
        systemMicros: cpuUsage.system,
        percentSinceStart: Number(cpuPercentSinceStart.toFixed(2))
      },
      memory: {
        rss: memory.rss,
        heapTotal: memory.heapTotal,
        heapUsed: memory.heapUsed,
        external: memory.external,
        arrayBuffers: memory.arrayBuffers
      }
    },
    system: {
      platform: processRuntime.platform,
      arch: processRuntime.arch,
      cpuCount: osRuntime.cpus()?.length || 0,
      loadAverage: osRuntime.loadavg(),
      memory: {
        total: totalMemory,
        free: freeMemory,
        used: totalMemory - freeMemory
      }
    }
  };
}

module.exports = { readSystemStatus };
