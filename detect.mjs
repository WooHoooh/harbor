



import { detectUsageSources, usageSourceIds } from './usage-sources.mjs';







export function detectInstalledProviders(options = {}) {
  const local = detectUsageSources(options);
  const programs = {};
  const ids = [];
  const ccusage = options.ccusage && typeof options.ccusage === 'object' ? options.ccusage : {};
  const allIds = usageSourceIds().slice();
  for (const id of Object.keys(ccusage)) {
    if (!allIds.includes(id)) allIds.push(id);
  }
  for (const id of allIds) {
    const base = local.programs[id] || { detected: false, local: false, sources: [], reason: 'No local usage files found' };
    const usage = ccusage[id];
    const fromUsage = Boolean(usage && usage.detected);
    const sources = Array.from(new Set([
      ...(base.sources || []),
      ...(usage && Array.isArray(usage.sources) ? usage.sources : []),
    ]));
    programs[id] = {
      detected: Boolean(base.detected || fromUsage),
      local: Boolean(base.detected),
      viaCcusage: fromUsage,
      sources,
      reason: fromUsage && usage && typeof usage.totalTokens === 'number' && usage.totalTokens > 0
        ? 'Usage found in ccusage'
        : base.reason,
    };
    if (programs[id].detected) ids.push(id);
  }
  return { ids, programs, sources: local.sources };
}
