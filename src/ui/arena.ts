import type { BattleView } from '../battle/controller.ts';
import { skillEventLabels } from './skills.ts';
import { other, type Side, type Verdict } from '../battle/types.ts';

export function arenaMarkup(controls = '') {
  return `<div class="arena">
    <div class="moon"></div><div class="ridge ridge-far"></div><div class="ridge ridge-near"></div>
    <div class="torii"><i></i><i></i><b></b></div><div class="arena-floor"></div>
    <div class="duelist duelist-left">${fighterMarkup()}</div>
    <div class="duelist duelist-right">${fighterMarkup()}</div>
    <span class="deployment-badge deployment-0" hidden></span>
    <span class="deployment-badge deployment-1" hidden></span>
    <div class="impact" aria-hidden="true"></div>
    <div class="point-pop point-0" aria-hidden="true"></div><div class="point-pop point-1" aria-hidden="true"></div>
    ${controls}
    <div class="phase-banner" role="status" hidden></div>
    <div class="arena-caption" role="status"><p id="arena-event"></p><small id="arena-detail"></small></div>
  </div>`;
}

function fighterMarkup() {
  return `<div class="figure" aria-hidden="true">
    <i class="charge-ring"></i><i class="shadow"></i><i class="trail"></i><i class="hair"></i><i class="head"></i>
    <i class="collar"></i><i class="body"></i><i class="sash"></i><i class="leg front"></i>
    <i class="leg back"></i><i class="arm"></i><i class="sword"></i>
  </div>`;
}

export const verdictLabels = {
  hit: '有効打', clash: '相打ち', guard: 'ガード', evade: 'ステップ成功',
  'missed-step': 'ステップ失敗', neutral: '無判定', timeout: '後手の時間切れ', idle: '双方の未確定',
};

export function duelPose(verdict: Verdict, side: Side) {
  switch (verdict.kind) {
    case 'hit':
    case 'missed-step': return verdict.damage.some(hit => hit.target === side) ? 'recoil' : 'strike';
    case 'guard': return verdict.winner === side ? 'brace' : 'blocked';
    case 'evade': return verdict.winner === side ? 'dodge' : 'whiff';
    case 'clash': return 'strike';
    case 'neutral': return 'ready';
    default: return '';
  }
}

export function renderArena(root: HTMLElement, view: BattleView) {
  const event = root.querySelector<HTMLElement>('#arena-event')!;
  const detail = root.querySelector<HTMLElement>('#arena-detail')!;
  const result = view.result;
  const arena = root.querySelector<HTMLElement>('.arena')!;
  const fx = view.resultEffects;
  const visual = fx.enabled && view.phase === 'effect' ? result?.verdict : null;
  arena.dataset.effect = visual?.kind ?? '';
  arena.dataset.hitStop = String(view.hitStop);
  arena.dataset.flash = String(Boolean(!view.reducedMotion && fx.criticalFlashMs > 0
    && visual?.damage.some(hit => hit.critical && hit.amount > 0)));
  root.style.setProperty('--critical-flash-ms', `${fx.criticalFlashMs}ms`);
  arena.style.setProperty('--damage-blink-ms', `${fx.damageBlinkMs}ms`);
  arena.dataset.resource = visual?.damage[0]?.resource ?? '';
  arena.style.setProperty('--recoil-px', `${fx.hitRecoilPx}px`);
  arena.style.setProperty('--recoil-deg', `${fx.hitRecoilDeg}deg`);
  arena.style.setProperty('--recoil-ms', `${fx.hitRecoilMs}ms`);
  arena.style.setProperty('--impact-ms', `${fx.impactEffectMs}ms`);
  arena.style.setProperty('--dodge-px', `${fx.dodgeOffsetPx}px`);
  arena.style.setProperty('--dodge-ms', `${fx.dodgeEffectMs}ms`);
  arena.style.setProperty('--point-ms', `${fx.pointDisplayMs}ms`);
  arena.style.setProperty('--critical-scale', String(fx.criticalEffectScale));
  for (const side of [0, 1] as const) {
    const actor = arena.querySelector<HTMLElement>(side === 0 ? '.duelist-left' : '.duelist-right')!;
    const chargeEvent = view.phase === 'effect' ? result?.skills[side].event : null;
    const charging = (side === 0 && view.playerCharging) || chargeEvent === 'deployed' || chargeEvent === 'interrupted';
    const previous = view.phase === 'effect' ? result?.skills[side].before.turnsLeft : undefined;
    const turn = previous === undefined ? view.skills[side].deploymentTurn
      : previous > 0 ? view.deploymentTurns - previous + 1 : null;
    actor.dataset.charging = String(charging);
    actor.dataset.deployed = String(turn !== null);
    actor.dataset.pose = visual ? duelPose(visual, side) : '';
    actor.dataset.damaged = visual?.damage.find(hit => hit.target === side && hit.amount > 0)?.resource ?? '';
    const badge = arena.querySelector<HTMLElement>(`.deployment-${side}`)!;
    badge.hidden = !charging && turn === null;
    badge.textContent = charging ? '蓄力' : turn === null ? '' : `${turn}/${view.deploymentTurns}`;
    badge.setAttribute('aria-label', charging ? '陰陽展開のチャージ中'
      : turn === null ? '' : `陰陽展開 ${view.deploymentTurns}ターン中の${turn}ターン目`);
    const point = arena.querySelector<HTMLElement>(`.point-${side}`)!;
    const score = visual?.points[side] ?? 0;
    point.textContent = score > 0 ? `＋${score}点` : '';
  }
  arena.dataset.winner = result?.verdict.winner?.toString() ?? '';
  arena.dataset.critical = String(!!result?.verdict.damage.some(hit => hit.critical));
  // 判定文は次に判定が出るまで画面に残す。
  if (!result || event.dataset.turn === String(result.turn)) return;
  event.dataset.turn = String(result.turn);
  const { winner, kind } = result.verdict;
  event.textContent = winner === null ? verdictLabels[kind] : `${verdictLabels[kind]}・${winner === 0 ? 'あなた' : 'CPU'}の判定勝ち`;
  const hitText = result.verdict.damage.map(hit =>
    `${hit.target === 0 ? 'あなた' : 'CPU'} ${hit.resource === 'hp' ? '♥ HP' : '◇ AHP'} −${hit.amount.toFixed(1)}${hit.critical ? '・会心' : ''}`);
  result.skills.forEach(({ event }, side) => {
    if (event) hitText.push(`${side === 0 ? 'あなた' : 'CPU'} ${skillEventLabels[event]}`);
  });
  if (kind === 'guard' && winner !== null) hitText.unshift(`${other(winner) === 0 ? 'あなた' : 'CPU'}の攻撃は防がれた`);
  if (winner !== null && result.verdict.points[winner] > 0) {
    hitText.push(`${winner === 0 ? 'あなた' : 'CPU'} ＋${result.verdict.points[winner]}点`);
  }
  detail.textContent = hitText.join('　');
}
