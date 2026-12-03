import type { Battle, TurnLog } from '../battle/controller.ts';
import type { Side, Submission } from '../battle/types.ts';
import type { Cpu, CpuPlan, CpuReason } from '../cpu/basic.ts';
import { verdictLabels } from './arena.ts';
import { names } from './commands.ts';
import { elementNames, skillEventLabels } from './skills.ts';

export const cpuLabels: Record<Cpu['kind'], string> = { weighted: '戦術CPU', fixed: '固定手' };
const cpuReasonLabels: Record<CpuReason, string> = {
  weighted: '状況に応じた重みで抽選', fixed: '固定手', 'base-weights': '合法手の基本重みで抽選', 'forced-rotation': '展開最終ターンの自動転回',
};

function cpuDecision(plan: CpuPlan | null) {
  return plan ? cpuReasonLabels[plan.reason] : '未実行';
}

const sideNames = ['あなた', 'CPU'] as const;

function commandName(move: Submission | null) {
  return move ? names[move.command] : '未実行';
}

function resourceChange(value: number, change: number, precision: number) {
  if (change === 0) return value.toFixed(precision);
  const sign = change > 0 ? '+' : '−';
  return `${value.toFixed(precision)} <small>(${sign}${Math.abs(change).toFixed(precision)})</small>`;
}

function sideDetails(turn: TurnLog, side: Side, showElements: boolean) {
  const fighter = turn.fighters[side];
  const changes = turn.changes[side];
  const { before, after, attackAllowed, chainBonusApplied } = turn.stamina[side];
  const skill = turn.skills[side];
  const critical = turn.verdict.damage.some(hit => hit.target === side && hit.critical);
  return `<div class="turn-log-side team-${side}">
    <h3>${sideNames[side]}</h3>
    <dl>
      <div><dt>宣言</dt><dd>${commandName(turn.declarations[side])}${turn.deadlineReached.declaration[side] ? '（期限到達）' : ''}</dd></div>
      <div><dt>実行</dt><dd>${commandName(turn.executions[side])}${turn.deadlineReached.execution[side] ? '（期限到達）' : ''}</dd></div>
      <div><dt>HP</dt><dd>${resourceChange(fighter.hp, changes.hp, 1)}</dd></div>
      <div><dt>武器耐久</dt><dd>${resourceChange(fighter.ahp, changes.ahp, 1)}</dd></div>
      <div><dt>得点</dt><dd>${resourceChange(fighter.points, changes.points, 0)}</dd></div>
      <div><dt>スタミナ</dt><dd>${before.stamina} → ${resourceChange(after.stamina, after.stamina - before.stamina, 1)}</dd></div>
      <div><dt>ターン開始時</dt><dd>${attackAllowed ? '攻撃可能' : '攻撃実行不可'}</dd></div>
      <div><dt>連続攻撃</dt><dd>${before.chain} → ${after.chain}</dd></div>
      ${showElements ? `<div><dt>属性</dt><dd>${elementNames[skill.before.element]}${skill.before.element === skill.after.element ? '' : ` → ${elementNames[skill.after.element]}`}</dd></div>` : ''}
      <div><dt>展開残りターン</dt><dd>${skill.before.turnsLeft} → ${skill.after.turnsLeft}</dd></div>
      ${skill.event ? `<div><dt>スキル</dt><dd>${skillEventLabels[skill.event]}</dd></div>` : ''}
      <div><dt>適用チェイン補正</dt><dd>+${Math.round(chainBonusApplied * 10000) / 100}%</dd></div>
    </dl>
    ${critical ? '<p class="turn-log-critical">会心を受けた</p>' : ''}
  </div>`;
}

export function battleLogMarkup(log: ReturnType<Battle['exportLog']>, detailed = true) {
  const { turns, options, parameters } = log;
  const mode = options.pace === 'normal' ? '通常' : '高速';
  const rule = options.rule === 'standard' ? '標準' : 'KO系';
  const conditions = [
    `${mode}・${rule}`, options.triangleUI ? '三角形UI' : '従来UI',
    `シード ${options.seed}`, cpuLabels[options.cpu.kind],
    `スタミナ ${parameters.stamina.enabled ? '有効' : '無効'}`,
    `チェイン ${parameters.stamina.chainEnabled ? '有効' : '無効'}`,
    `HP倍率 攻 ${parameters.character.multipliers.ATT}／虚 ${parameters.character.multipliers.FNT}／反 ${parameters.character.multipliers.CNT}`,
  ];
  return `<section class="battle-log" aria-labelledby="battle-log-title">
    <h2 id="battle-log-title">対戦ログ</h2>
    ${detailed ? `<p class="log-conditions">${conditions.join(' ｜ ')}</p>` : ''}
    ${turns.length ? turns.map(turn => {
      const { kind, winner } = turn.verdict;
      const result = winner === null ? verdictLabels[kind] : `${verdictLabels[kind]}・${sideNames[winner]}の判定勝ち`;
      return `<details class="turn-log">
        <summary><span class="turn-log-summary">
          <span class="turn-log-number">ターン ${turn.turn}</span>
          <span class="turn-log-commands">あなた ${commandName(turn.executions[0])} ／ CPU ${commandName(turn.executions[1])}</span>
          <span class="turn-log-result">${result}</span>
        </span></summary>
        <div class="turn-log-sides">${sideDetails(turn, 0, parameters.elements.enabled)}${sideDetails(turn, 1, parameters.elements.enabled)}</div>
        ${detailed ? `<div class="turn-log-cpu">CPUの選択根拠　宣言 ${cpuDecision(turn.cpu.declaration)} ／ 実行 ${cpuDecision(turn.cpu.execution)}</div>` : ''}
      </details>`;
    }).join('') : '<p>記録されたターンはありません。</p>'}
  </section>`;
}
