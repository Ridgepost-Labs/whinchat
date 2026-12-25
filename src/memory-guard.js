'use strict';

const DEFAULT_WORKER_MEMORY_MB = 256;

// Watches whole-process resident memory (including Buffers and native memory),
// unlike --max-old-space-size which only limits the V8 JavaScript heap.
function startMemoryGuard(options = {}) {
  const limitBytes = Number(options.limitBytes) || DEFAULT_WORKER_MEMORY_MB * 1024 * 1024;
  const intervalMs = Number(options.intervalMs) || 20;
  const getUsage = typeof options.getUsage === 'function' ? options.getUsage : () => process.memoryUsage().rss;
  const onExceed = typeof options.onExceed === 'function' ? options.onExceed : () => {};
  let stopped = false;
  let timer = null;

  const check = () => {
    if (stopped) return;
    let rss = 0;
    try { rss = getUsage(); } catch { rss = 0; }
    if (rss > limitBytes) {
      stopped = true;
      try { onExceed(rss); } catch { /* ignore */ }
      return;
    }
    timer = setTimeout(check, intervalMs);
  };
  check();
  return function stop() {
    stopped = true;
    clearTimeout(timer);
  };
}

module.exports = { DEFAULT_WORKER_MEMORY_MB, startMemoryGuard };
