import { parameters, type Parameters } from './parameters.ts';
import type { MatchOptions } from '../battle/controller.ts';

export function makeDemoParameters(): Parameters {
  const demo = structuredClone(parameters);
  demo.rules.historyDisplayCount = 3;
  demo.normal = { declarationLimitMs: null, executionLimitMs: null };
  demo.elements.enabled = false;
  demo.expansionRotation.enabled = false;
  return demo;
}

export function demoOptions(seed: number, reducedMotion: boolean): MatchOptions {
  return { seed, reducedMotion, pace: 'normal', rule: 'standard', triangleUI: true, cpu: { kind: 'weighted' } };
}
