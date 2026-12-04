import { attackDirections, type Action, type Parameters } from '../config/parameters.ts';
import type { Attack, BasicCommand } from '../battle/types.ts';

export function controlLabel(code: string) {
  return code.startsWith('Key') ? code.slice(3) : code === 'Escape' ? 'Esc' : code;
}

const padNames: Record<number, string> = { 0: 'A', 1: 'B', 2: 'X', 3: 'Y', 4: 'LB', 5: 'RB', 6: 'LT', 7: 'RT', 8: 'View', 9: 'Menu',
  12: '↑', 13: '↓', 14: '←', 15: '→' };

export function padLabel(index: number) {
  return padNames[index] ?? `#${index}`;
}

export class Controls {
  private selection?: BasicCommand | 'SKILL';
  private confirm = false;
  private keys = new Set<string>();
  private pads = new Map<number, Set<number>>();
  private activePad: number | null = null;
  private initialized = false;
  hintDevice: 'keyboard' | 'gamepad' | 'touch' = 'keyboard';

  constructor(
    privateConfig: Parameters['input'],
    active: () => boolean,
    togglePause: () => void,
    suspend: () => void,
    showPadStatus: (status: string) => void,
  ) {
    this.config = privateConfig;
    this.togglePause = togglePause;
    this.suspend = suspend;
    this.showPadStatus = showPadStatus;

    window.addEventListener('keydown', event => {
      const action = (Object.entries(this.config.keyboard) as [Action, string][]).find(([, code]) => code === event.code)?.[0];
      if (!active() || !action) return;
      // ポーズ中のダイアログはSpaceでフォーカス中のボタンを操作できる。
      if (event.target instanceof HTMLElement && event.target.closest('dialog') && action !== 'PAUSE') return;
      event.preventDefault();
      if (event.repeat || this.keys.has(event.code)) return;
      this.keys.add(event.code);
      this.hintDevice = 'keyboard';
      this.press(action);
    });
    window.addEventListener('keyup', event => this.keys.delete(event.code));
    window.addEventListener('blur', () => this.loseFocus());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.loseFocus();
    });
  }

  private readonly config: Parameters['input'];
  private readonly togglePause: () => void;
  private readonly suspend: () => void;
  private readonly showPadStatus: (status: string) => void;

  private loseFocus() {
    this.keys.clear();
    this.resetQueue();
    this.suspend();
  }

  resetQueue() {
    this.selection = undefined;
    this.confirm = false;
  }

  press(action: Action) {
    if (action === 'PAUSE') this.togglePause();
    else if (action === 'CONFIRM') this.confirm = true;
    else this.selection = action;
  }

  consume() {
    const input = { selection: this.selection, confirm: this.confirm };
    this.resetQueue();
    return input;
  }

  poll(gameActive: boolean, paused: boolean, attackOrder: readonly [Attack, Attack, Attack]) {
    const devices = Array.from(navigator.getGamepads?.() ?? []).filter((pad): pad is Gamepad => pad !== null);
    if (this.activePad !== null && !devices.some(device => device.index === this.activePad)) {
      this.activePad = null;
      if (this.hintDevice === 'gamepad') this.hintDevice = 'keyboard';
      this.resetQueue();
      this.suspend();
      gameActive = false;
    }
    const next = new Map<number, Set<number>>();
    let standard = false;
    for (const pad of devices) {
      if (pad.mapping !== 'standard') continue;
      standard = true;
      const held = new Set<number>();
      pad.buttons.forEach((button, index) => {
        if (button.pressed || (button.value > 0 && button.value >= this.config.triggerThreshold)) held.add(index);
      });
      next.set(pad.index, held);
      const previous = this.pads.get(pad.index);
      if (!this.initialized || !previous || !gameActive || (this.activePad !== null && this.activePad !== pad.index)) continue;
      for (const [action, index] of Object.entries(this.config.gamepad) as [keyof Parameters['input']['gamepad'], number][]) {
        if ((paused && action !== 'PAUSE') || !held.has(index) || previous.has(index)) continue;
        this.activePad = pad.index;
        this.hintDevice = 'gamepad';
        if (action === 'UP' || action === 'LEFT' || action === 'RIGHT') {
          this.press(attackOrder[attackDirections.indexOf(action)]);
        } else this.press(action);
      }
    }
    this.initialized = true;
    this.pads = next;
    this.showPadStatus(standard ? '標準ゲームパッド接続中' : devices.length ? 'このゲームパッドのマッピングには未対応です' : '');
  }

  releasePad() {
    this.activePad = null;
    this.resetQueue();
  }
}
