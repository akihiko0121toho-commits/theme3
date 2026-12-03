import type { Parameters } from '../config/parameters.ts';
import { commands, isAttack, isSkill, type Command } from './types.ts';

export interface StaminaState {
  stamina: number;
  lockTurns: number;
  chain: number;
  stepCount: number;
}

export function canAttack(state: StaminaState, p: Parameters) {
  return !p.stamina.enabled || (state.stamina > 0 && state.lockTurns === 0);
}

export function legalExecutions(state: StaminaState, p: Parameters): readonly Command[] {
  return canAttack(state, p) ? commands : ['STP', 'GRD'];
}

export function attackChainBonus(chain: number, p: Parameters) {
  return p.stamina.chainEnabled ? Math.max(0, chain - 1) * p.stamina.chainBonusPerExtraAttack : 0;
}

export function finishAction(state: StaminaState, command: Command | null, p: Parameters): StaminaState {
  const { enabled, attackCost, defenseRecovery, zeroStaminaLockTurns } = p.stamina;
  const next = { ...state, lockTurns: enabled ? Math.max(0, state.lockTurns - 1) : 0, chain: 0, stepCount: 0 };
  if (command === null || isSkill(command)) return next;
  if (isAttack(command)) {
    next.chain = state.chain + 1;
    if (enabled) {
      next.stamina = Math.max(0, state.stamina - attackCost);
      if (next.stamina === 0) next.lockTurns = zeroStaminaLockTurns;
    }
  } else {
    if (enabled) next.stamina = Math.min(p.character.maxStamina, state.stamina + defenseRecovery);
    if (command === 'STP') next.stepCount = state.stepCount + 1;
  }
  return next;
}
