import type { BattleView } from '../battle/controller.ts';

export function arenaMarkup() {
  return `<div class="arena">
    <div class="moon"></div><div class="ridge ridge-far"></div><div class="ridge ridge-near"></div>
    <div class="torii"><i></i><i></i><b></b></div><div class="arena-floor"></div>
    <div class="duelist duelist-left">${fighterMarkup()}</div>
    <div class="duelist duelist-right">${fighterMarkup()}</div>
    <div class="impact" aria-hidden="true"></div>
    <div class="arena-caption"><p id="arena-event"></p><small id="arena-detail"></small></div>
  </div>`;
}

function fighterMarkup() {
  return `<div class="figure" aria-hidden="true">
    <i class="shadow"></i><i class="trail"></i><i class="hair"></i><i class="head"></i>
    <i class="collar"></i><i class="body"></i><i class="sash"></i><i class="leg front"></i>
    <i class="leg back"></i><i class="arm"></i><i class="sword"></i>
  </div>`;
}

export const verdictLabels = {
  hit: '有効打', clash: '相打ち', guard: 'ガード', evade: 'ステップ成功',
  'missed-step': 'ステップ失敗', neutral: '無判定', timeout: '後手の時間切れ', idle: '双方の未確定',
};

export function renderArena(root: HTMLElement, view: BattleView) {
  const event = root.querySelector<HTMLElement>('#arena-event')!;
  const detail = root.querySelector<HTMLElement>('#arena-detail')!;
  const result = view.result;
  const arena = root.querySelector<HTMLElement>('.arena')!;
  arena.dataset.effect = view.phase === 'effect' ? result?.verdict.kind ?? '' : '';
  arena.dataset.winner = result?.verdict.winner?.toString() ?? '';
  arena.dataset.critical = String(!!result?.verdict.damage.some(hit => hit.critical));
  if (result) {
    event.textContent = verdictLabels[result.verdict.kind];
    const hitText = result.verdict.damage.map(hit =>
      `${hit.target === 0 ? 'あなた' : 'CPU'} ${hit.resource.toUpperCase()} −${hit.amount.toFixed(1)}${hit.critical ? '・会心' : ''}`);
    const winner = result.verdict.winner;
    if (winner !== null && result.verdict.points[winner] > 0) {
      hitText.push(`${winner === 0 ? 'あなた' : 'CPU'} ＋${result.verdict.points[winner]}点`);
    }
    detail.textContent = hitText.join('　');
  } else {
    event.textContent = '';
    detail.textContent = '';
  }
}
