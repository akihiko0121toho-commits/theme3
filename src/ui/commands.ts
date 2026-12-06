import { beats } from '../battle/engine.ts';
import { cpuTendencies } from '../battle/history.ts';
import { attacks, executionCommands, isAttack, type Attack, type Command, type Side } from '../battle/types.ts';
import type { BattleView, TurnLog } from '../battle/controller.ts';
import { elementNames } from './skills.ts';

export const names: Record<Command, string> = { ATT: '攻撃', FNT: '虚撃', CNT: '反撃', STP: 'ステップ', GRD: 'ガード', DEP: '陰陽展開', ROT: '五行転回' };
export const glyphs: Record<Command, string> = { ATT: '攻', FNT: '虚', CNT: '反', STP: '歩', GRD: '守', DEP: '展', ROT: '転' };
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

export function staminaMarkup(side: number) {
  return `<div class="combat-status" id="combat-status-${side}">
    <div class="stamina-line"><span>スタミナ</span><span class="stamina-rail" aria-hidden="true"><i></i></span><strong class="stamina-value"></strong></div>
    <div class="skill-line"><span class="element-badge"></span><span class="skill-status"></span></div>
    <div class="chain-line"><span class="chain-value"></span><strong class="attack-unavailable" hidden>攻撃実行不可</strong></div>
  </div>`;
}

export function renderStamina(root: HTMLElement, view: BattleView, side: number) {
  const target = root.querySelector<HTMLElement>(`#combat-status-${side}`)!;
  const { enabled, max, attackCost, chainEnabled } = view.staminaSettings;
  const state = view.stamina[side];
  const percent = Math.round(state.nextChainBonus * 10000) / 100;
  const stamina = Math.round(state.stamina * 100) / 100;
  const rail = target.querySelector<HTMLElement>('.stamina-rail')!;
  rail.hidden = !enabled;
  rail.style.setProperty('--filled', `${state.stamina / max * 100}%`);
  rail.style.setProperty('--tick', `${attackCost / max * 100}%`);
  target.querySelector('.stamina-value')!.textContent = enabled ? `${stamina} / ${max}` : '制限なし';
  target.querySelector('.chain-value')!.textContent = `連続${state.chain}${chainEnabled ? `・次撃+${percent}%` : '・補正なし'}`;
  target.querySelector<HTMLElement>('.attack-unavailable')!.hidden = state.attackAllowed;
  const skill = view.skills[side];
  const element = target.querySelector<HTMLElement>('.element-badge')!;
  element.dataset.element = skill.element;
  element.textContent = `属性 ${elementNames[skill.element]}`;
  target.querySelector('.skill-status')!.textContent = skill.turnsLeft > 0
    ? `展開${skill.deploymentTurn}/${view.deploymentTurns}・${skill.forcedRotation ? '自動転回' : skill.rotationUses > 0 ? '転回可' : '転回済'}`
    : `展開 残り${skill.deploymentUses}回`;
}

export function triangleMarkup(side: Side, view: BattleView, keyLabel: (command: Attack) => string, padLabel = keyLabel) {
  const ranks = multiplierRanks(view.multipliers);
  const edges = attacks.map((command, index) => `<i class="triangle-edge edge-${['left', 'base', 'right'][index]}" data-from="${command}" data-to="${beats[command]}"></i>`).join('');
  const name = side === 0 ? 'あなた' : 'CPU';
  return `<section class="triangle-side team-${side}" data-side="${side}" aria-label="${name}のコマンド">
    <div class="triangle-heading"><strong>${name}</strong><span class="triangle-status"></span></div>
    <div class="triangle" style="--rotation-ms:${view.thinkingUI.rotationDurationMs}ms">
      <div class="triangle-edges" aria-hidden="true">${edges}</div>
      <span class="stamina-popup" hidden>スタミナ切れ</span>
      ${attacks.map(command => {
        const tag = side === 0 ? 'button' : 'div';
        const input = side === 0 ? `type="button" data-command="${command}" aria-pressed="false"` : '';
        return `<div class="orbit" data-orbit="${command}"><${tag} ${input} class="triangle-node" data-node="${command}"
          data-rank="${view.thinkingUI.showMultiplierRank ? ranks[command] : 'off'}" aria-label="${names[command]} ${formatMultiplier(view.multipliers[command])}">
          <span class="node-glow" aria-hidden="true"></span><strong>${glyphs[command]}</strong>
          <small>${formatMultiplier(view.multipliers[command])}</small>
          ${side === 0 || view.thinkingUI.showOpponentInputHints ? `<kbd class="triangle-hint hint-key">${keyLabel(command)}</kbd><kbd class="triangle-hint hint-pad">${padLabel(command)}</kbd>` : ''}
          <span class="declaration-mark">宣言</span>
        </${tag}></div>`;
      }).join('')}
    </div>
    <div class="defense-declaration" hidden></div>
  </section>`;
}

export class TriangleDisplay {
  private readonly rotation: [number, number] = [0, 0];
  private readonly top: [Attack, Attack] = ['ATT', 'ATT'];
  private readonly spun: [boolean, boolean] = [false, false];
  private turn = 0;

  attackOrder(side: Side) {
    return triangleOrder(this.top[side]);
  }

  render(root: HTMLElement, view: BattleView, directionLabel: (index: number) => string) {
    const newTurn = view.turn !== this.turn;
    this.turn = view.turn;
    for (const side of [0, 1] as const) {
      const panel = root.querySelector<HTMLElement>(`[data-side="${side}"]`)!;
      const triangle = panel.querySelector<HTMLElement>('.triangle')!;
      const declaration = view.declarations[side];
      const top = declaration && isAttack(declaration) ? declaration : null;
      if (newTurn) this.spun[side] = false;
      const roulette = view.thinkingUI.rouletteEnabled && view.revealRotating;
      const spinning = roulette && !this.spun[side];
      if (spinning || top || (newTurn && view.thinkingUI.resetRotationEachTurn)) {
        this.top[side] = top ?? (spinning ? this.top[side] : 'ATT');
        const target = attacks.indexOf(this.top[side]) * 120;
        const forward = ((target - this.rotation[side]) % 360 + 360) % 360;
        this.rotation[side] += spinning ? 3 * 360 + forward : forward >= 180 ? forward - 360 : forward;
        if (spinning) this.spun[side] = true;
      }
      triangle.dataset.rotation = roulette ? 'roulette' : view.revealRotating || view.pace === 'fast' ? 'short' : 'settled';
      triangle.style.setProperty('--rotation-ms', `${roulette ? view.thinkingUI.rouletteDurationMs : view.thinkingUI.rotationDurationMs}ms`);
      const shown = view.revealRotating ? null : declaration;
      panel.querySelector('.triangle-status')!.textContent = view.revealRotating ? '宣言公開'
        : shown ? `宣言 ${names[shown]}`
        : view.pace === 'normal' && view.confirmed[side] ? '確定・待機' : '受付中';
      const defense = panel.querySelector<HTMLElement>('.defense-declaration')!;
      defense.hidden = !shown || !!top;
      defense.textContent = !defense.hidden && shown ? `◈ ${names[shown]}の宣言` : '';
      const blocked = view.phase === 'execution' && !view.stamina[side].attackAllowed;
      triangle.querySelector<HTMLElement>('.stamina-popup')!.hidden = !blocked;
      const step = top && view.phase === 'reasoning'
        ? Math.min(3, Math.floor(view.reasoningElapsed / view.thinkingUI.reasoningStepMs)) : -1;
      const lit = top && step >= 0 ? reasoningOrder(top)[Math.min(step, 2)] : null;
      const chain = panel.querySelector<HTMLElement>('.triangle-edges')!;
      chain.dataset.step = String(step);
      chain.style.setProperty('--angle', `${this.rotation[side]}deg`);
      chain.style.setProperty('--fade-ms', `${view.thinkingUI.highlightFadeMs}ms`);
      chain.style.setProperty('--step-ms', `${view.thinkingUI.reasoningStepMs}ms`);
      panel.style.setProperty('--fade-ms', `${view.thinkingUI.highlightFadeMs}ms`);
      for (const edge of chain.querySelectorAll<HTMLElement>('.triangle-edge')) {
        edge.dataset.trace = String(edge.dataset.from === lit);
      }
      const order = this.attackOrder(side);
      for (const [index, command] of attacks.entries()) {
        const orbit = panel.querySelector<HTMLElement>(`[data-orbit="${command}"]`)!;
        const angle = this.rotation[side] - index * 120;
        orbit.style.setProperty('--angle', `${angle}deg`);
        orbit.style.setProperty('--inverse-angle', `${-angle}deg`);
        const node = orbit.querySelector<HTMLElement>('.triangle-node')!;
        const hint = node.querySelector('.hint-pad');
        if (hint) hint.textContent = directionLabel(order.indexOf(command));
        node.classList.toggle('declared', command === shown);
        node.classList.toggle('attack-blocked', blocked);
        node.setAttribute('aria-label', `${names[command]} ${formatMultiplier(view.multipliers[command])}${blocked ? '・攻撃実行不可' : ''}`);
        node.dataset.glow = command === lit ? (step === 1 ? 'cpu' : 'player')
          : view.phase === 'reveal' && !view.revealRotating && command === top ? (side === 1 ? 'cpu' : 'player') : '';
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
  target.innerHTML = `<h2><span class="tendencies-prefix">CPUの</span>行動傾向</h2><small>${ui.historyWindowTurns === null ? '試合全体' : `直近${ui.historyWindowTurns}ターン`}</small>
    ${ui.showDeclarationMatchRate ? `<div class="match-rate"><span class="rate-ring" style="--rate:${compared ? matches / compared : 0}" aria-hidden="true"></span>
      <span>宣言順守率 <strong>${percent(matches, compared)}</strong> <small>${matches}/${compared}件</small></span></div>` : ''}
    ${ui.showCommandUsageRate ? `<ul class="usage-list" aria-label="実行コマンドの使用率">${executionCommands.filter(command => counts[command] > 0 || command !== 'DEP' && command !== 'ROT').map(command => `<li class="${total && counts[command] === most ? 'most-used' : ''}">
      <span>${names[command]}</span><span class="usage-track"><i style="--rate:${total ? counts[command] / total : 0}"></i></span><strong>${percent(counts[command], total)}</strong></li>`).join('')}</ul>` : ''}
    ${visible ? `<div class="recent-moves"><span>宣言 → 実行</span><div>${history.length ? history.map((move, index) => {
      const latest = index === history.length - 1;
      const status = move.expired || !move.execution ? 'expired' : move.declaration === move.execution ? 'same' : 'different';
      const text = `第${move.turn}ターン${latest ? '・最新' : ''} ${names[move.declaration]} → ${move.execution ? names[move.execution] : '未実行'}${move.expired ? '（期限到達）' : ''}`;
      return `<span class="move-pair ${status}${latest ? ' latest' : ''}" role="img" aria-label="${text}" title="${text}">${latest ? '<b class="latest-label">最新</b>' : ''}${glyphs[move.declaration]}<i></i>${move.execution ? glyphs[move.execution] : '—'}</span>`;
    }).join('') : '—'}</div></div>` : ''}`;
}
