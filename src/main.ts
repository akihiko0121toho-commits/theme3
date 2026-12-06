import { attackDirections, parameters, type Action } from './config/parameters.ts';
import { demoOptions, makeDemoParameters } from './config/demo.ts';
import { demoGuide } from './ui/demo-guide.ts';
import { validateParameters, validSeed } from './config/validate.ts';
import { Battle, type MatchOptions, type BattleView } from './battle/controller.ts';
import { commands, executionCommands, isAttack, type Attack, type BasicCommand, type Command, type Pace, type Rule } from './battle/types.ts';
import { Controls, controlLabel, padLabel } from './input/controls.ts';
import { arenaMarkup, renderArena } from './ui/arena.ts';
import { battleLogMarkup, cpuLabels } from './ui/battle-log.ts';
import type { Cpu } from './cpu/basic.ts';
import { DamageMeter } from './ui/damage-meter.ts';
import { formatMultiplier, names, renderStamina, renderTendencies, staminaMarkup, TriangleDisplay, triangleMarkup, triangleOrder } from './ui/commands.ts';
import './style.css';

const app = document.querySelector<HTMLElement>('#app')!;
const gameTitle = '天津爛漫！';
const demo = app.dataset.edition === 'demo';
const battleParameters = demo ? makeDemoParameters() : parameters;
const errors = validateParameters(battleParameters);
if (errors.length) {
  const title = document.createElement('h1');
  title.textContent = 'パラメータを確認してください';
  const list = document.createElement('ul');
  for (const error of errors) {
    const item = document.createElement('li');
    item.textContent = error;
    list.append(item);
  }
  app.append(title, list);
} else setup();

function setup() {
  let battle: Battle | null = null;
  let lastOptions: MatchOptions | null = null;
  let paused = false;
  let gameTime = 0;
  let wallStart = 0;
  let triangleDisplay = new TriangleDisplay();
  let damageMeters: { hp: DamageMeter; ahp: DamageMeter }[] = [];
  let renderedTurns = -1;
  let frameTime = performance.now();
  let lastRender = '';
  let phaseBannerKey = '';
  let phaseBannerUntil = 0;
  let padMessage = '';
  let notice = '';
  let guideStep: keyof typeof demoGuide | 'done' = 'declaration';
  type MatchMode = 'versus' | 'training';
  let mode: MatchMode = 'versus';
  const cpuByMode: Record<MatchMode, Cpu['kind']> = { versus: 'weighted', training: 'fixed' };
  let selectedRule: Rule = 'standard';
  let selectedPace: Pace = 'normal';
  let selectedUI = 'default';
  let selectedMultipliers = 'default';
  let staminaEnabled = parameters.stamina.enabled;
  let chainEnabled = parameters.stamina.chainEnabled;
  let normalLimits = { ...parameters.normal };
  const selectOption = (value: string, label: string, selected: string) =>
    `<option value="${value}" ${value === selected ? 'selected' : ''}>${label}</option>`;
  let selectedSeed = parameters.defaultSeed;
  let fixedDeclaration: BasicCommand = 'ATT';
  let fixedExecution: Command = 'ATT';

  const $ = <T extends HTMLElement = HTMLElement>(selector: string) => app.querySelector<T>(selector)!;
  const label = (action: Action) => controlLabel(parameters.input.keyboard[action]);
  const defaultAttackOrder = triangleOrder('ATT');
  const directionLabel = (index: number) => padLabel(parameters.input.gamepad[attackDirections[index]]);
  const attackPadLabel = (command: Attack) => directionLabel(defaultAttackOrder.indexOf(command));
  const pad = (action: Exclude<Action, Attack>) => padLabel(parameters.input.gamepad[action]);
  const playActive = () => battle !== null && battle.view.phase !== 'result';
  const controls = new Controls(parameters.input, playActive, () => setPaused(!paused), () => setPaused(true), status => {
    if (status === padMessage) return;
    padMessage = status;
    const display = app.querySelector('#pad-status');
    if (display) display.textContent = status;
  });

  function shell(content: string) {
    const brand = demo ? `<span class="brand">${gameTitle}</span>` : `<button class="brand" data-action="home" type="button">${gameTitle}</button>`;
    app.innerHTML = `<header class="masthead">${brand}<span>戦闘試遊版</span><span class="pad-status" id="pad-status"></span></header>${content}`;
    $('#pad-status').textContent = padMessage;
  }

  function title() {
    battle = null;
    paused = false;
    controls.releasePad();
    shell(`<section class="hero">${arenaMarkup()}
      <div class="hero-content"><h1>${gameTitle}</h1><p>相手の宣言を読み、五つの手で勝負を決める。</p>
      <button class="primary" data-action="modes" type="button">試遊を始める <span aria-hidden="true">›</span></button></div></section>`);
  }

  function modes() {
    battle = null;
    shell(`<section class="menu"><h1>モード選択</h1>
      <div class="mode-grid">
        <button class="mode-card" data-action="versus"><strong>通常対戦</strong><span>CPUと一対一で対戦する</span></button>
        <button class="mode-card" data-action="training"><strong>トレーニング</strong><span>固定手などで戦闘判定を試す</span></button>
        <button class="mode-card" disabled><strong>自動戦闘</strong><span>第4段階で追加予定</span></button>
      </div></section>`);
  }

  function choiceOptions(selected: Command, allowSkills = false) {
    return (allowSkills ? executionCommands : commands).map(command => `<option value="${command}" ${command === selected ? 'selected' : ''}>${names[command]}</option>`).join('');
  }

  function settings() {
    battle = null;
    paused = false;
    controls.releasePad();
    const back = lastOptions ? '<button type="button" data-action="rematch">同じ条件で再戦</button>' : '';
    const fixed = cpuByMode[mode] === 'fixed';
    shell(`<section class="menu"><button class="text-button" type="button" data-action="modes">‹ モード選択</button>
      <h1>${mode === 'versus' ? '通常対戦' : 'トレーニング'}</h1>
      <form id="match-settings" class="settings">
        <label>進行方式<select name="pace">
          ${selectOption('normal', '通常・双方の確定後に公開', selectedPace)}
          ${selectOption('fast', '高速・即時公開／先手補正あり', selectedPace)}
        </select></label>
        <label>決着条件<select name="rule"><option value="standard" ${selectedRule === 'standard' ? 'selected' : ''}>標準（${parameters.rules.standardMaxTurns}ターン）</option>
        <option value="ko" ${selectedRule === 'ko' ? 'selected' : ''}>KO系（${parameters.rules.koMaxTurns ?? '上限なし'}）</option></select></label>
        <label>コマンド画面<select name="ui">
          ${selectOption('default', '進行方式の既定', selectedUI)}
          ${selectOption('triangle', '三角形', selectedUI)}
          ${selectOption('classic', '従来のボタン列', selectedUI)}
        </select></label>
        <label>攻撃系のHP倍率<select name="multipliers">
          ${selectOption('default', '進行方式の既定', selectedMultipliers)}
          ${selectOption('different', '設定した倍率を適用', selectedMultipliers)}
          ${selectOption('equal', '全手1.0倍', selectedMultipliers)}
        </select></label>
        <div class="normal-limits" ${selectedPace === 'fast' ? 'hidden' : ''}>
          <label>宣言の制限（秒）<input name="declarationLimit" type="number" min="0" step="any" placeholder="無制限" value="${normalLimits.declarationLimitMs === null ? '' : normalLimits.declarationLimitMs / 1000}"></label>
          <label>実行の制限（秒）<input name="executionLimit" type="number" min="0" step="any" placeholder="無制限" value="${normalLimits.executionLimitMs === null ? '' : normalLimits.executionLimitMs / 1000}"></label>
          <small>空欄は無制限。期限に未選択なら選び直せます。</small>
        </div>
        <label>対戦相手<select id="cpu-choice" name="cpu">
        ${Object.entries(cpuLabels).filter(([kind]) => mode === 'training' || kind === 'weighted').map(([value, label]) => selectOption(value, label, cpuByMode[mode])).join('')}</select></label>
        <label class="fixed-cpu" ${fixed ? '' : 'hidden'}>CPUの宣言<select name="declare" ${fixed ? '' : 'disabled'}>${choiceOptions(fixedDeclaration)}</select></label>
        <label class="fixed-cpu" ${fixed ? '' : 'hidden'}>CPUの実行<select name="execute" ${fixed ? '' : 'disabled'}>${choiceOptions(fixedExecution, true)}</select></label>
        <label>乱数シード<input name="seed" type="number" step="1" min="0" max="4294967295" required value="${selectedSeed}"></label>
        <label class="comparison-option"><input type="checkbox" name="stamina" ${staminaEnabled ? 'checked' : ''}>スタミナ制限</label>
        <label class="comparison-option"><input type="checkbox" name="chain" ${chainEnabled ? 'checked' : ''}>チェイン補正</label>
        <p class="form-error" id="form-error" role="alert"></p>
        <div class="actions"><button class="primary" type="submit">対戦開始</button>${back}</div>
      </form>
      <details open><summary>操作と勝敗</summary>
        <p>通常戦闘は双方の宣言を同時に公開し、択の演出後に実行を受け付けます。高速戦闘は宣言を各自の確定時に公開し、すぐに実行を選べます。</p>
        <p>攻撃 → 虚撃 → 反撃 → 攻撃 の順に、矢印の先の手に勝ちます。ガードは武器耐久を消費して守り、ステップは確率で回避します。</p>
        <p>HPが0になるとKO、武器耐久（AHP）が0になると武器破壊で決着します。標準ルールで上限まで進んだ場合は、判定ポイントで勝敗が決まります。</p>
      </details>
      <p id="notice" class="notice"></p></section>`);
    $('#notice').textContent = notice;
    $<HTMLSelectElement>('#cpu-choice').addEventListener('change', event => {
      const kind = (event.currentTarget as HTMLSelectElement).value as Cpu['kind'];
      const fixedSelected = kind === 'fixed';
      cpuByMode[mode] = kind;
      for (const field of app.querySelectorAll<HTMLElement>('.fixed-cpu')) {
        field.hidden = !fixedSelected;
        field.querySelector('select')!.disabled = !fixedSelected;
      }
    });
    $('select[name="pace"]').addEventListener('change', event => {
      const fast = (event.currentTarget as HTMLSelectElement).value === 'fast';
      $('.normal-limits').hidden = fast;
      for (const input of app.querySelectorAll<HTMLInputElement>('.normal-limits input')) input.disabled = fast;
    });
    for (const input of app.querySelectorAll<HTMLInputElement>('.normal-limits input')) input.disabled = selectedPace === 'fast';
    $('#match-settings').addEventListener('submit', event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget as HTMLFormElement);
      const seed = Number(form.get('seed'));
      if (!validSeed(seed)) {
        $('#form-error').textContent = '乱数シードを整数で入力してください。';
        return;
      }
      selectedPace = form.get('pace') === 'fast' ? 'fast' : 'normal';
      selectedUI = String(form.get('ui'));
      selectedMultipliers = String(form.get('multipliers'));
      if (selectedPace === 'normal') {
        const milliseconds = (key: string) => form.get(key) === '' ? null : Number(form.get(key)) * 1000;
        const limits = { declarationLimitMs: milliseconds('declarationLimit'), executionLimitMs: milliseconds('executionLimit') };
        if (Object.values(limits).some(limit => limit !== null && (!Number.isFinite(limit) || limit < 0))) {
          $('#form-error').textContent = '受付時間には0秒以上の有限値を入力してください。';
          return;
        }
        normalLimits = limits;
      }
      selectedRule = form.get('rule') === 'ko' ? 'ko' : 'standard';
      selectedSeed = seed;
      const cpuKind = form.get('cpu') as Cpu['kind'];
      if (cpuKind === 'fixed') {
        fixedDeclaration = form.get('declare') as BasicCommand;
        fixedExecution = form.get('execute') as Command;
      }
      staminaEnabled = form.has('stamina');
      chainEnabled = form.has('chain');
      start({ staminaEnabled, chainEnabled, rule: selectedRule, seed, pace: selectedPace, normalLimits,
        triangleUI: selectedUI === 'default' ? undefined : selectedUI === 'triangle',
        multiplierDifference: selectedMultipliers === 'default' ? undefined : selectedMultipliers === 'different',
        reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        cpu: cpuKind === 'fixed'
        ? { kind: 'fixed', declaration: fixedDeclaration, execution: fixedExecution } : { kind: cpuKind } });
    });
  }

  function meterLine(side: number, resource: 'hp' | 'ahp', label: string, description: string, max: number) {
    const ticks = Array.from({ length: Math.floor(max / 10) }, (_, index) => {
      const value = (index + 1) * 10;
      return `<i class="meter-tick${value % 50 === 0 ? ' major' : ''}${value === max ? ' end' : ''}" style="--tick-position:${value / max * 100}%"></i>`;
    }).join('');
    return `<div class="meter-line"><span>${label}</span><div class="meter-track">
      <meter id="${resource}-${side}" min="0" max="${max}" aria-label="${description}"></meter>
      <span class="meter-ticks" aria-hidden="true">${ticks}</span>
      </div><span id="${resource}-num-${side}"></span></div>`;
  }

  function fighter(side: number, name: string, view: BattleView) {
    return `<section class="fighter-card fighter-${side}"><div class="fighter-name"><strong>${name}</strong><span id="pts-${side}"></span></div>
      ${meterLine(side, 'hp', 'HP', `${name}のHP`, view.maxHP)}
      ${meterLine(side, 'ahp', 'AHP', `${name}の武器耐久`, view.maxAHP)}
      ${staminaMarkup(side)}</section>`;
  }

  function startDemo() {
    start(demoOptions(crypto.getRandomValues(new Uint32Array(1))[0],
      window.matchMedia('(prefers-reduced-motion: reduce)').matches));
  }

  function start(options: MatchOptions) {
    lastOptions = options;
    battle = new Battle(battleParameters, options);
    const view = battle.view;
    const triangle = battle.triangleUI;
    triangleDisplay = new TriangleDisplay();
    renderedTurns = -1;
    wallStart = performance.now();
    controls.releasePad();
    paused = false;
    gameTime = 0;
    frameTime = performance.now();
    lastRender = '';
    phaseBannerKey = '';
    phaseBannerUntil = 0;
    notice = '';
    shell(`<section class="match ${triangle ? 'match-triangles' : ''}">
      <div class="match-head">${fighter(0, 'あなた', view)}<div class="turn"><span>ターン</span><strong id="turn"></strong>
      <button data-action="pause" type="button">一時停止 <kbd>${label('PAUSE')}</kbd></button></div>${fighter(1, 'CPU', view)}</div>
      ${triangle ? '' : '<div class="declarations"><span id="declaration-0"></span><span id="declaration-1"></span></div>'}
      ${triangle ? '' : arenaMarkup()}
      ${demo ? '' : `<section class="command-panel" aria-label="${triangle ? '戦闘状況' : '戦闘操作'}">
        <div class="phase-info"><strong id="phase"></strong><span id="lock" aria-live="polite"></span><time id="remaining"></time>
          ${triangle && battle.pace === 'normal' ? '<button type="button" data-action="skip" hidden>演出をスキップ</button>' : ''}</div>
        <progress id="countdown" max="1" value="1" aria-label="受付残り時間"></progress>
        ${triangle ? '' : `<div class="command-row">${commandButtons(false)}${decisionButtons()}</div><p id="history"></p>`}
      </section>`}
      ${triangle ? arenaMarkup(`<div class="arena-controls" aria-label="戦闘操作">
        ${triangleMarkup(0, view, label, attackPadLabel)}${triangleMarkup(1, view, label, attackPadLabel)}
        <div class="command-row arena-defense" role="group" aria-label="足元の防御コマンド">${commandButtons(true)}</div>
        <div class="command-row arena-decisions" role="group" aria-label="スキルと決定">${decisionButtons()}</div>
        ${demo ? '<button class="arena-skip" type="button" data-action="skip" hidden>演出をスキップ</button>' : ''}
        <aside id="tendencies" aria-label="CPUの行動傾向"></aside>
      </div>`) : ''}
      ${demo ? `<dialog id="demo-guide" aria-labelledby="demo-guide-title" aria-describedby="demo-guide-text">
        <h2 id="demo-guide-title"></h2><p id="demo-guide-text"></p>
        <button class="primary" data-action="continue-guide" type="button" autofocus></button>
      </dialog>` : ''}
      <div class="critical-flash" aria-hidden="true"></div>
      <dialog id="pause-dialog"><h2>一時停止</h2><div class="actions">
      <button class="primary" data-action="resume" type="button" autofocus>再開</button>
      ${demo ? '<button data-action="restart-demo" type="button">はじめから</button>' : '<button data-action="interrupt" type="button">中断して設定へ</button>'}</div></dialog></section>`);
    $('#pause-dialog').addEventListener('cancel', event => event.preventDefault());
    app.querySelector('#demo-guide')?.addEventListener('cancel', event => event.preventDefault());
    const meterDuration = options.reducedMotion ? 0 : parameters.damageMeterDurationMs;
    damageMeters = view.fighters.map((fighter, side) => ({
      hp: new DamageMeter($<HTMLMeterElement>(`#hp-${side}`), view.maxHP, fighter.hp, meterDuration),
      ahp: new DamageMeter($<HTMLMeterElement>(`#ahp-${side}`), view.maxAHP, fighter.ahp, meterDuration),
    }));
    renderBattle(view);

    function commandButtons(defenseOnly: boolean) {
      return commands.filter(command => !defenseOnly || !isAttack(command)).map(command =>
        `<button type="button" data-command="${command}" aria-pressed="false">
          <strong>${names[command]}${isAttack(command) ? ` <small>${formatMultiplier(view.multipliers[command])}</small>` : ''}</strong>
          <span><kbd>${label(command)}</kbd> <small>${isAttack(command) ? attackPadLabel(command) : pad(command)}</small></span></button>`).join('');
    }

    function decisionButtons() {
      return `<button class="skill-command" type="button" data-action="skill" aria-pressed="false" hidden>
        <strong id="skill-command-name"></strong><span><kbd>${label('SKILL')}</kbd> <small>${pad('SKILL')}</small></span></button>` +
        `<button class="primary confirm" type="button" data-action="confirm"><strong>決定</strong><span><kbd>${label('CONFIRM')}</kbd> <small>${pad('CONFIRM')}</small></span></button>`;
    }
  }

  function renderBattle(view: BattleView) {
    let metersAnimating = false;
    if (!view.hitStop) view.fighters.forEach((fighter, side) => {
      const meters = damageMeters[side];
      const hpAnimating = meters.hp.update(fighter.hp, gameTime);
      const ahpAnimating = meters.ahp.update(fighter.ahp, gameTime);
      metersAnimating ||= hpAnimating || ahpAnimating;
    });
    showGuide(view);
    renderPhaseBanner(view);
    const animating = view.phase === 'reveal' || view.phase === 'reasoning';
    const timed = (view.phase === 'declaration' || view.phase === 'execution') && Number.isFinite(view.remaining);
    const remaining = app.querySelector('#remaining');
    if (remaining) remaining.textContent = timed ? `${(Math.ceil(view.remaining / 100) / 10).toFixed(1)} 秒`
      : view.expired ? '期限到達' : animating || view.phase === 'effect' ? '' : '無制限';
    const countdown = app.querySelector<HTMLProgressElement>('#countdown');
    if (countdown) {
      countdown.hidden = !timed;
      if (timed) countdown.value = view.remaining / Math.max(1, view.inputWindow);
    }
    const skip = app.querySelector<HTMLButtonElement>('[data-action="skip"]');
    if (skip) skip.hidden = !animating;
    const step = view.phase === 'reasoning' ? Math.floor(view.reasoningElapsed / view.thinkingUI.reasoningStepMs) : -1;
    const snapshot = JSON.stringify([view.phase, view.turn, view.picked, view.confirmed, view.selection,
      view.declarations, view.result?.turn, view.expired, view.revealRotating, view.hitStop, step]);
    if (snapshot === lastRender) return metersAnimating;
    lastRender = snapshot;
    $('#turn').textContent = view.maxTurn === null ? `${view.turn} / 上限なし` : `${view.turn} / ${view.maxTurn}`;
    view.fighters.forEach((fighter, side) => {
      for (const resource of ['hp', 'ahp'] as const) {
        $(`#${resource}-num-${side}`).textContent = fighter[resource].toFixed(1);
      }
      $(`#pts-${side}`).textContent = `${fighter.points} 点`;
      renderStamina(app, view, side);
      const declaration = view.declarations[side];
      const text = app.querySelector(`#declaration-${side}`);
      if (text) text.textContent = `${side === 0 ? 'あなた' : 'CPU'}の宣言　${declaration ? names[declaration]
        : view.pace === 'normal' && view.confirmed[side] ? '確定・待機' : '受付中'}`;
    });
    if (!demo) {
      const phaseLabels = { declaration: '宣言', reveal: '同時公開', reasoning: '択の展開', execution: '実行', effect: '判定', result: '終了' };
      $('#phase').textContent = phaseLabels[view.phase];
      $('#lock').textContent = view.phase === 'execution' && view.skills[0].forcedRotation
        ? '展開の最終ターン・五行転回を自動確定'
        : view.phase === 'effect' && view.result
        ? view.result.executions.map((move, side) => `${side === 0 ? 'あなた' : 'CPU'} ${move ? names[move.command] : '未確定'}`).join('　｜　')
        : view.phase === 'reasoning' ? '仮の読み合い'
        : animating ? '双方の宣言を公開'
        : view.pace === 'normal' ? (view.inputLocked ? 'CPUの確定を待っています'
          : view.expired ? '手を選んで決定してください' : '手を選んで決定')
        : view.picked.some(Boolean) ? (view.picked[0] ? 'あなたが先に確定' : 'CPUが先に確定') : '手を選んで決定';
    }
    for (const button of app.querySelectorAll<HTMLButtonElement>('[data-command]')) {
      button.setAttribute('aria-pressed', String(button.dataset.command === view.selection));
      const attackBlocked = view.phase === 'execution' && !view.stamina[0].attackAllowed && isAttack(button.dataset.command as Command);
      button.disabled = view.inputLocked || attackBlocked;
      button.classList.toggle('attack-blocked', attackBlocked);
    }
    const skill = view.skills[0].available;
    const skillButton = app.querySelector<HTMLButtonElement>('[data-action="skill"]');
    if (skillButton) {
      skillButton.hidden = view.phase !== 'execution' || !skill;
      skillButton.disabled = skillButton.hidden || view.inputLocked;
      skillButton.setAttribute('aria-pressed', String(skill !== null && skill === view.selection));
      $('#skill-command-name').textContent = skill ? names[skill] : '';
    }
    $<HTMLButtonElement>('[data-action="confirm"]').disabled = view.inputLocked || !view.selection;
    const history = app.querySelector('#history');
    if (history) history.textContent = view.cpuHistory.length ? `CPUの実行履歴　${view.cpuHistory.map(command => names[command]).join(' → ')}` : 'CPUの実行履歴　—';
    else {
      triangleDisplay.render(app, view, directionLabel);
      if (battle && view.completedTurns !== renderedTurns) {
        renderedTurns = view.completedTurns;
        renderTendencies($('#tendencies'), battle.completedTurns, view, view.historyDisplayCount);
      }
    }
    renderArena(app, view);
    return metersAnimating;
  }

  function renderPhaseBanner(view: BattleView) {
    const banner = $<HTMLElement>('.phase-banner');
    const inputPhase = view.phase === 'declaration' || view.phase === 'execution';
    if (!inputPhase || app.querySelector('#demo-guide[open]')) {
      if (!banner.hidden) banner.hidden = true;
      return;
    }
    const key = `${view.turn}:${view.phase}`;
    if (key !== phaseBannerKey) {
      phaseBannerKey = key;
      phaseBannerUntil = view.time + view.thinkingUI.phaseBannerMs;
      banner.textContent = view.phase === 'declaration' ? '宣言' : '実行';
    }
    const hidden = view.time >= phaseBannerUntil;
    if (banner.hidden !== hidden) banner.hidden = hidden;
  }

  function showGuide(view: BattleView) {
    if (!demo || view.turn !== 1 || view.phase !== guideStep) return;
    const dialog = $<HTMLDialogElement>('#demo-guide');
    if (dialog.open) return;
    const step = demoGuide[guideStep];
    $('#demo-guide-title').textContent = step.title;
    $('#demo-guide-text').textContent = step.text;
    $('[data-action="continue-guide"]').textContent = step.button;
    controls.resetQueue();
    dialog.showModal();
  }

  function closeGuide() {
    const dialog = app.querySelector<HTMLDialogElement>('#demo-guide[open]');
    if (!dialog) return;
    guideStep = guideStep === 'declaration' ? 'execution' : 'done';
    controls.resetQueue();
    frameTime = performance.now();
    dialog.close();
  }

  function result() {
    if (!battle) return;
    const log = battle.exportLog(false, performance.now() - wallStart);
    const { winner, reasons } = log.outcome!;
    const ending = winner === 0 ? 'あなたの勝利' : winner === 1 ? 'CPUの勝利' : '引き分け';
    const final = battle.view.fighters;
    shell(`<section class="menu result"><p class="result-reason">${reasons.join('・')}</p><h1>${ending}</h1>
      <div class="result-stats"><div><span>ターン数</span><strong>${log.turns.length}</strong></div>
      <div><span>試合時間</span><strong>${(log.activeTimeMs / 1000).toFixed(1)} 秒</strong></div>
      <div><span>ポイント（あなた / CPU）</span><strong>${final[0].points} / ${final[1].points}</strong></div></div>
      <div class="actions"><button class="primary" data-action="rematch">${demo ? '再戦する' : '同じ条件で再戦'}</button>
      ${demo ? '' : '<button data-action="settings">設定</button><button data-action="home">タイトル</button>'}</div>
      ${battleLogMarkup(log, !demo)}</section>`);
    battle = null;
    controls.releasePad();
  }

  function setPaused(next: boolean) {
    if (!playActive() || paused === next || app.querySelector('#demo-guide[open]')) return;
    paused = next;
    controls.resetQueue();
    frameTime = performance.now();
    const dialog = $<HTMLDialogElement>('#pause-dialog');
    if (paused) dialog.showModal();
    else dialog.close();
  }

  function abort() {
    notice = '対戦を中断しました。';
    settings();
  }

  app.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>('button');
    if (!button || button.disabled) return;
    if (event instanceof PointerEvent && playActive()) {
      controls.hintDevice = event.pointerType === 'touch' ? 'touch' : 'keyboard';
    }
    const command = button.dataset.command as BasicCommand | undefined;
    if (command && !paused) controls.press(command);
    switch (button.dataset.action) {
      case 'home': if (playActive()) setPaused(true); else title(); break;
      case 'modes': modes(); break;
      case 'versus': mode = 'versus'; settings(); break;
      case 'training': mode = 'training'; settings(); break;
      case 'settings': settings(); break;
      case 'rematch': if (demo) startDemo(); else if (lastOptions) start(lastOptions); break;
      case 'restart-demo': startDemo(); break;
      case 'continue-guide': closeGuide(); break;
      case 'skill': if (!paused) controls.press('SKILL'); break;
      case 'confirm': if (!paused) controls.press('CONFIRM'); break;
      case 'skip': if (!paused && battle) {
        controls.resetQueue();
        battle.advance(gameTime, { skip: true });
        renderBattle(battle.view);
      } break;
      case 'pause': setPaused(true); break;
      case 'resume': setPaused(false); break;
      case 'interrupt': abort(); break;
    }
  });

  function frame(at: number) {
    const elapsed = Math.max(0, at - frameTime);
    frameTime = at;
    const wasPaused = paused;
    controls.poll(playActive(), paused, battle?.triangleUI ? triangleDisplay.attackOrder(0) : defaultAttackOrder);
    if (app.dataset.hints !== controls.hintDevice) app.dataset.hints = controls.hintDevice;
    if (demo && app.querySelector('#demo-guide[open]')) {
      if (controls.consume().confirm) closeGuide();
    } else if (battle && !paused) {
      if (!wasPaused) gameTime += elapsed;
      const input = controls.consume();
      if (battle.view.phase !== 'result') battle.advance(gameTime, input);
      const view = battle.view;
      const metersAnimating = renderBattle(view);
      if (view.phase === 'result' && !metersAnimating) result();
    }
    requestAnimationFrame(frame);
  }
  if (demo) startDemo();
  else title();
  requestAnimationFrame(frame);
}
