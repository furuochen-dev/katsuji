/** @layer 0 避头避尾配置 */
import { defaultStrategyDecider } from '../process/typeset-rules.js';

export const defaultDecider = defaultStrategyDecider('pull');
export const hangConfig = {
  strategyDecider: defaultDecider,
  hangingPunctuation: null,
  snapToEm: true,
  jukugo: 'jukugo',
};

export function mergeHangConfig(overrides, target = hangConfig) {
  if (!overrides || typeof overrides !== 'object') return target;
  if (typeof overrides.strategyDecider === 'function') {
    target.strategyDecider = overrides.strategyDecider;
  }
  if (overrides.hangingPunctuation !== undefined) {
    target.hangingPunctuation = overrides.hangingPunctuation;
  }
  if (typeof overrides.snapToEm === 'boolean') target.snapToEm = overrides.snapToEm;
  if (overrides.jukugo != null && String(overrides.jukugo).trim()) {
    target.jukugo = String(overrides.jukugo).trim();
  }
  return target;
}

export function hangOptions(options) {
  const hang = { ...hangConfig };
  if (options.jukugo != null) mergeHangConfig({ jukugo: options.jukugo }, hang);
  mergeHangConfig(options.hang, hang);
  if (options.hangingPunctuation != null) hang.hangingPunctuation = options.hangingPunctuation;
  if (typeof options.snapToEm === 'boolean') hang.snapToEm = options.snapToEm;
  return hang;
}
