export const attacks = ['ATT', 'FNT', 'CNT'] as const;
export const commands = [...attacks, 'STP', 'GRD'] as const;
export const skills = ['DEP', 'ROT'] as const;
export const executionCommands = [...commands, ...skills] as const;
export type BasicCommand = typeof commands[number];
export type Skill = typeof skills[number];
export type Command = typeof executionCommands[number];
export const elements = ['water', 'metal', 'earth', 'fire', 'wood'] as const;
export type Element = typeof elements[number];
export type Attack = typeof attacks[number];
export type Side = 0 | 1;
export type Pair<T> = [T, T];
export type Seed = number;
export type Rule = 'standard' | 'ko';
export type Pace = 'normal' | 'fast';
export type Phase = 'declaration' | 'reveal' | 'reasoning' | 'execution' | 'effect' | 'result';
export interface Fighter { hp: number; ahp: number; points: number }
export interface Submission { command: Command; at: number }
export interface Damage { target: Side; amount: number; resource: 'hp' | 'ahp'; critical: boolean }
export interface Verdict {
  kind: 'hit' | 'clash' | 'guard' | 'evade' | 'missed-step' | 'neutral' | 'timeout' | 'idle';
  winner: Side | null;
  first: Side | null;
  firstBonus: number;
  points: Pair<number>;
  damage: Damage[];
}
export interface Outcome {
  winner: Side | null;
  reasons: ('KO' | '武器破壊' | '判定' | 'ターン上限')[];
}
export const other = (side: Side): Side => side === 0 ? 1 : 0;
export const isAttack = (command: Command): command is Attack => command === 'ATT' || command === 'FNT' || command === 'CNT';
export const isSkill = (command: Command): command is Skill => command === 'DEP' || command === 'ROT';
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
