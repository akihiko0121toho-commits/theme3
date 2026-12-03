import { validateParameters, validSeed } from '../config/validate.ts';
import type { Parameters } from '../config/parameters.ts';
import { planCpu, type Cpu } from '../cpu/basic.ts';
import { applyVerdict, matchOutcome, resolveTurn, turnLimit } from './engine.ts';
import { seededRandom } from './random.ts';
import type { Command, Fighter, Outcome, Pair, Phase, Seed, Side, Submission, Verdict } from './types.ts';

export interface MatchOptions { rule: 'standard' | 'ko'; cpu: Cpu; seed: Seed }
export interface TurnLog {
  turn: number;
  declarations: Pair<Submission>;
  executions: Pair<Submission | null>;
  verdict: Verdict;
  fighters: Pair<Fighter>;
  durationMs: { declaration: number; execution: number; effect: number };
}

export class Battle {
  private readonly config: Parameters;
  private readonly options: MatchOptions;
  private readonly random: () => number;
  private readonly initialCpu: Cpu;
  private turn = 1;
  private now = 0;
  private started = 0;
  private executionStarted = 0;
  private deadline = 0;
  private phase: Phase = 'declaration';
  private selection: Command | null = null;
  private choices: Pair<Submission | null> = [null, null];
  private shown: Pair<Submission> | null = null;
  private cpuPlan: Submission;
  private fighters: Pair<Fighter>;
  private outcome: Outcome | null = null;
  private readonly turns: TurnLog[] = [];

  constructor(config: Parameters, options: MatchOptions) {
    const errors = validateParameters(config);
    if (!validSeed(options.seed)) errors.push('乱数シードは0〜4294967295の整数にしてください。');
    if (errors.length) throw new Error(errors.join('\n'));
    this.config = structuredClone(config);
    this.options = structuredClone(options);
    this.initialCpu = this.options.cpu;
    this.random = seededRandom(options.seed);
    const initial = { hp: config.character.maxHP, ahp: config.weapon.maxAHP, points: 0 };
    this.fighters = [{ ...initial }, { ...initial }];
    this.deadline = this.config.rules.declarationLimitMs;
    this.cpuPlan = planCpu(this.initialCpu, 'declaration', 0, this.config, this.random);
  }

  get view() {
    const last = this.turns.at(-1);
    return {
      phase: this.phase, turn: this.turn, maxTurn: turnLimit(this.config, this.options.rule),
      time: this.now, remaining: Math.max(0, this.deadline - this.now),
      inputWindow: this.phase === 'execution' && (this.choices[0] || this.choices[1])
        ? this.config.rules.secondInputGraceMs : this.deadline - this.started,
      selection: this.selection, maxHP: this.config.character.maxHP, maxAHP: this.config.weapon.maxAHP,
      picked: this.choices.map(Boolean), declarations: this.shown?.map(move => move.command) ?? null,
      fighters: this.fighters.map(fighter => ({ ...fighter })),
      outcome: this.outcome, result: this.phase === 'effect' || this.phase === 'result' ? last : null,
      cpuHistory: this.config.rules.historyDisplayCount > 0
        ? this.turns.flatMap(turn => turn.executions[1] ? [turn.executions[1].command] : []).slice(-this.config.rules.historyDisplayCount) : [],
    };
  }

  exportLog(interrupted = false) {
    return structuredClone({
      stage: 1, options: this.options, parameters: this.config, activeTimeMs: this.now,
      interrupted, outcome: this.outcome, turns: this.turns,
    });
  }

  advance(at: number, input: { selection?: Command; confirm?: boolean } = {}) {
    if (!Number.isFinite(at) || at < this.now) throw new Error('戦闘時刻は単調増加にしてください。');
    this.drain(at, false);
    if (this.phase !== 'result') this.now = at;
    if ((this.phase === 'declaration' || this.phase === 'execution') && !this.choices[0]) {
      if (input.selection) this.selection = input.selection;
      if (input.confirm && this.selection) this.submit(0, { command: this.selection, at });
    }
    this.drain(at, true);
  }

  private drain(target: number, inclusive: boolean) {
    while (this.phase !== 'result') {
      const cpuAt = (this.phase === 'declaration' || this.phase === 'execution') && !this.choices[1]
        ? Math.max(this.now, this.cpuPlan.at) : Infinity;
      const next = Math.min(cpuAt, this.deadline);
      if (inclusive ? next > target : next >= target) return;
      this.now = next;
      // 期限と同時刻のCPU入力も期限処理より先に評価する。
      if (cpuAt <= this.deadline) this.submit(1, { ...this.cpuPlan, at: next });
      else this.closePhase(next);
    }
  }

  private submit(side: Side, submission: Submission) {
    const otherChoice = this.choices[side === 0 ? 1 : 0];
    this.choices[side] = submission;
    if (otherChoice) this.closePhase(submission.at);
    else if (this.phase === 'execution') this.deadline = submission.at + this.config.rules.secondInputGraceMs;
  }

  private closePhase(at: number) {
    if (this.phase === 'declaration') {
      this.shown = [
        this.choices[0] ?? { command: this.selection ?? this.config.rules.defaultDeclaration, at },
        this.choices[1] ?? { command: this.cpuPlan.command, at },
      ];
      this.phase = 'execution';
      this.executionStarted = at;
      this.resetInput(at, this.config.rules.firstInputLimitMs);
    } else if (this.phase === 'execution') {
      if (!this.choices[0] && !this.choices[1]) {
        this.submit(1, { command: this.cpuPlan.command, at });
        return;
      }
      if (!this.shown) throw new Error('公開宣言がありません。');
      const verdict = resolveTurn([this.shown[0].command, this.shown[1].command], this.choices, this.config, this.random);
      this.fighters = applyVerdict(this.fighters, verdict);
      this.turns.push({
        turn: this.turn, declarations: this.shown, executions: this.choices, verdict, fighters: this.fighters,
        durationMs: { declaration: this.executionStarted - this.startedBeforeExecution, execution: at - this.executionStarted, effect: this.config.rules.effectDurationMs },
      });
      this.phase = 'effect';
      this.started = at;
      this.deadline = at + this.config.rules.effectDurationMs;
    } else if (this.phase === 'effect') {
      this.outcome = matchOutcome(this.fighters, this.turn, this.config, this.options.rule);
      if (this.outcome) {
        this.phase = 'result';
      } else {
        this.turn += 1;
        this.shown = null;
        this.phase = 'declaration';
        this.resetInput(at, this.config.rules.declarationLimitMs);
      }
    }
  }

  private startedBeforeExecution = 0;

  private resetInput(at: number, duration: number) {
    if (this.phase !== 'declaration' && this.phase !== 'execution') return;
    if (this.phase === 'declaration') this.startedBeforeExecution = at;
    this.started = at;
    this.deadline = at + duration;
    this.selection = null;
    this.choices = [null, null];
    this.cpuPlan = planCpu(this.initialCpu, this.phase, at, this.config, this.random);
  }
}

export type BattleView = Battle['view'];
