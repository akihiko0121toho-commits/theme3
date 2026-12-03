import { beats } from '../battle/engine.ts';
import { cpuTendencies } from '../battle/history.ts';
import { attacks, commands, isAttack, type Attack, type Command, type Side } from '../battle/types.ts';
import type { BattleView, TurnLog } from '../battle/controller.ts';

export const names: Record<Command, string> = { ATT: '攻撃', FNT: '虚撃', CNT: '反撃', STP: 'ステップ', GRD: 'ガード' };
export const glyphs: Record<Command, string> = { ATT: '攻', FNT: '虚', CNT: '反', STP: '歩', GRD: '守' };
export const formatMultiplier = (value: number) => `×${Number.isInteger(value) ? value.toFixed(1) : value}`;

export function triangleOrder(top: Attack): [Attack, Attack, Attack] {
  const left = beats[top];
  return [top, left, beats[left]];
}

export function reasoningOrder(top: Attack): [Attack, Attack, Attack] {
  const [, left, right] = triangleOrder(top);
  return [right, left, top];
}

export function multiplierRanks(multipliers: BattleView['multipliers']) {
  const order = [...new Set(Object.values(multipliers))].sort((a, b) => b - a);
  return Object.fromEntries(attacks.map(command => [command, order.length === 1 ? 'equal' : order.indexOf(multipliers[command]) + 1]));
}

export function triangleMarkup(side: Side, view: BattleView, keyLabel: (command: Command) => string) {
  const ranks = multiplierRanks(view.multipliers);
  const edge = (name: string) => `<i class="triangle-edge edge-${name}"></i>`;
  const name = side === 0 ? 'あなた' : 'CPU';
  return `<section class="triangle-side team-${side}" data-side="${side}" aria-label="${name}のコマンド">
    <div class="triangle-heading"><strong>${name}</strong><span class="triangle-status"></span></div>
    <div class="triangle" style="--rotation-ms:${view.thinkingUI.rotationDurationMs}ms">
      <div class="triangle-edges" aria-hidden="true">${edge('left')}${edge('base')}${edge('right')}</div>
      ${attacks.map(command => {
        const tag = side === 0 ? 'button' : 'div';
        const input = side === 0 ? `type="button" data-command="${command}" aria-pressed="false"` : '';
        return `<div class="orbit" data-orbit="${command}"><${tag} ${input} class="triangle-node" data-node="${command}"
          data-rank="${view.thinkingUI.showMultiplierRank ? ranks[command] : 'off'}" aria-label="${names[command]} ${formatMultiplier(view.multipliers[command])}">
          <span class="node-glow" aria-hidden="true"></span><strong>${glyphs[command]}</strong>
          <small>${formatMultiplier(view.multipliers[command])}</small>
          ${side === 0 ? `<kbd>${keyLabel(command)}</kbd>` : ''}
          <span class="declaration-mark">宣言</span>
        </${tag}></div>`;
      }).join('')}
    </div>
    <div class="defense-declaration" hidden></div>
  </section>`;
}

export class TriangleDisplay {
  private readonly rotation: [number, number] = [0, 0];
  private turn = 0;

  render(root: HTMLElement, view: BattleView) {
    const newTurn = view.turn !== this.turn;
    this.turn = view.turn;
    for (const side of [0, 1] as const) {
      const panel = root.querySelector<HTMLElement>(`[data-side="${side}"]`)!;
      const declaration = view.declarations[side];
      const top = declaration && isAttack(declaration) ? declaration : null;
      if (top || (newTurn && view.thinkingUI.resetRotationEachTurn)) {
        const target = attacks.indexOf(top ?? 'ATT') * 120;
        const delta = ((target - this.rotation[side] + 180) % 360 + 360) % 360 - 180;
        this.rotation[side] += delta;
      }
      panel.querySelector('.triangle-status')!.textContent = declaration
        ? `宣言 ${names[declaration]}`
        : view.pace === 'normal' && view.confirmed[side] ? '確定・待機' : '受付中';
      const defense = panel.querySelector<HTMLElement>('.defense-declaration')!;
      defense.hidden = !declaration || !!top;
      defense.textContent = !defense.hidden && declaration ? `◈ ${names[declaration]}の宣言` : '';
      const step = side === 1 && top && view.phase === 'reasoning'
        ? Math.min(3, Math.floor(view.reasoningElapsed / view.thinkingUI.reasoningStepMs)) : -1;
      const lit = top && step >= 0 ? reasoningOrder(top)[Math.min(step, 2)] : null;
      const chain = panel.querySelector<HTMLElement>('.triangle-edges')!;
      chain.dataset.step = String(step);
      chain.style.setProperty('--fade-ms', `${view.thinkingUI.highlightFadeMs}ms`);
      chain.style.setProperty('--step-ms', `${view.thinkingUI.reasoningStepMs}ms`);
      panel.style.setProperty('--fade-ms', `${view.thinkingUI.highlightFadeMs}ms`);
      for (const [index, command] of attacks.entries()) {
        const orbit = panel.querySelector<HTMLElement>(`[data-orbit="${command}"]`)!;
        const angle = this.rotation[side] - index * 120;
        orbit.style.setProperty('--angle', `${angle}deg`);
        orbit.style.setProperty('--inverse-angle', `${-angle}deg`);
        const node = orbit.querySelector<HTMLElement>('.triangle-node')!;
        node.classList.toggle('declared', command === declaration);
        node.dataset.glow = command === lit ? (step === 1 ? 'cpu' : 'player')
          : view.phase === 'reveal' && command === top ? (side === 1 ? 'cpu' : 'player') : '';
        node.classList.toggle('fading', step === 3);
      }
    }
  }
}

export function renderTendencies(target: HTMLElement, turns: readonly TurnLog[], view: BattleView, visible: number) {
  const ui = view.thinkingUI;
  const { counts, total, matches, compared, history } = cpuTendencies(turns, ui.historyWindowTurns, visible);
  const percent = (count: number, all: number) => all ? `${(count * 100 / all).toFixed(0)}%` : '—';
  const most = Math.max(...Object.values(counts));
  target.innerHTML = `<h2>CPUの行動傾向</h2><small>${ui.historyWindowTurns === null ? '試合全体' : `直近${ui.historyWindowTurns}ターン`}</small>
    ${ui.showDeclarationMatchRate ? `<div class="match-rate"><span class="rate-ring" style="--rate:${compared ? matches / compared : 0}" aria-hidden="true"></span>
      <span>宣言一致 <strong>${percent(matches, compared)}</strong> <small>${matches}/${compared}件</small></span></div>` : ''}
    ${ui.showCommandUsageRate ? `<ul class="usage-list" aria-label="実行コマンドの使用率">${commands.map(command => `<li class="${total && counts[command] === most ? 'most-used' : ''}">
      <span>${names[command]}</span><span class="usage-track"><i style="--rate:${total ? counts[command] / total : 0}"></i></span><strong>${percent(counts[command], total)}</strong></li>`).join('')}</ul>` : ''}
    ${visible ? `<div class="recent-moves"><span>宣言 → 実行</span><div>${history.length ? history.map(move => `<span class="move-pair ${move.expired || !move.execution ? 'expired' : move.declaration === move.execution ? 'same' : 'different'}"
      title="${names[move.declaration]} → ${move.execution ? names[move.execution] : '未実行'}${move.expired ? '（期限到達）' : ''}">${glyphs[move.declaration]}<i></i>${move.execution ? glyphs[move.execution] : '—'}</span>`).join('') : '—'}</div></div>` : ''}`;
}
