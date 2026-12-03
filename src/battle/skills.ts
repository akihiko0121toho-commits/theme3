import type { Parameters } from '../config/parameters.ts';
import { isSkill, type Command, type Element, type Pair, type Skill, type Submission, type Verdict } from './types.ts';

export interface SkillState {
  element: Element;
  turnsLeft: number;
  deploymentUses: number;
  rotationUses: number;
  expansion: Parameters['character']['expansion'];
  rotation: Parameters['character']['rotation'];
}

export type SkillEvent = 'deployed' | 'interrupted' | 'rotated' | 'timed-out' | null;
export interface SkillRecord { before: SkillState; after: SkillState; event: SkillEvent }

// 固有効果が決まったときに、発動ごとの追加処理を登録する。
const intrinsicEffects: Partial<Record<'deployed' | 'rotated', (state: SkillState) => SkillState>> = {};

export function initialSkillState(p: Parameters): SkillState {
  return { element: p.character.initialElement, turnsLeft: 0, deploymentUses: p.skills.deploymentUses,
    rotationUses: 0, expansion: p.character.expansion, rotation: p.character.rotation };
}

export function availableSkill(state: SkillState): Skill | null {
  if (state.turnsLeft > 0) return state.rotationUses > 0 ? 'ROT' : null;
  return state.deploymentUses > 0 ? 'DEP' : null;
}

export function forcesRotation(state: SkillState) {
  return state.turnsLeft === 1 && state.rotationUses > 0;
}

function nextElement(element: Element, order: Element[]): Element {
  return order[(order.indexOf(element) + 1) % order.length];
}

export function elementMultiplier(source: Element, target: Element, p: Parameters) {
  const config = p.elements;
  if (!config.enabled) return 1;
  if (nextElement(source, config.advantageOrder) === target) return config.advantageMultiplier;
  if (nextElement(target, config.advantageOrder) === source) return config.disadvantageMultiplier;
  return config.neutralMultiplier;
}

export function prepareSkills(states: Pair<SkillState>, executions: Pair<Submission | null>, p: Parameters): Pair<SkillState> {
  if (!p.elements.enabled || !executions[0] || !executions[1]) return states;
  const moveElement = (side: 0 | 1) => {
    const current = states[side];
    return executions[side]?.command === 'ROT'
      ? { ...current, element: nextElement(current.element, p.elements.rotationOrder) }
      : current;
  };
  return [moveElement(0), moveElement(1)];
}

export function finishSkillAction(
  before: SkillState, prepared: SkillState, command: Command | null, complete: boolean, hit: boolean, p: Parameters,
): SkillRecord {
  let after = { ...prepared, turnsLeft: Math.max(0, prepared.turnsLeft - 1) };
  let event: SkillEvent = null;
  if (command && isSkill(command)) {
    if (!complete) event = 'timed-out';
    else if (command === 'ROT') {
      event = 'rotated';
      after.rotationUses -= 1;
    } else {
      event = hit ? 'interrupted' : 'deployed';
      if (!hit) {
        after.deploymentUses -= 1;
        after.turnsLeft = p.skills.deploymentTurns;
        after.rotationUses = p.skills.rotationUsesPerDeployment;
      }
    }
  }
  if (!after.turnsLeft) after.rotationUses = 0;
  if (event === 'rotated' || event === 'deployed') after = intrinsicEffects[event]?.(after) ?? after;
  return { before, after, event };
}

export function skillWasInterrupted(verdict: Verdict, side: 0 | 1) {
  return verdict.damage.some(hit => hit.target === side && hit.resource === 'hp');
}
