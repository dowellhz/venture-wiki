export function createUsCompanyRadarWorkerSchedule({
  runIfDue,
  reportFailure,
  getPollMs,
  getStartupDelayMs = () => 60 * 1000,
  setIntervalFn = setInterval,
  setTimeoutFn = setTimeout,
  clearIntervalFn = clearInterval
} = {}) {
  let timer = null;

  function schedule() {
    const pollMs = getPollMs();
    setTimeoutFn(() => runIfDue("startup").catch(reportFailure), Math.max(0, Number(getStartupDelayMs()) || 0));
    timer = setIntervalFn(() => runIfDue("interval").catch(reportFailure), pollMs);
    return timer;
  }

  function stop() {
    if (timer) clearIntervalFn(timer);
    timer = null;
  }

  return {
    schedule,
    stop
  };
}
