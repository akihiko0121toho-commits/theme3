export class DamageMeter {
  private readonly element: HTMLMeterElement;
  private readonly durationMs: number;
  private target: number;
  private from: number;
  private startedAt = 0;

  constructor(
    element: HTMLMeterElement,
    maximum: number,
    initialValue: number,
    durationMs: number,
  ) {
    this.element = element;
    this.durationMs = durationMs;
    this.target = initialValue;
    this.from = initialValue;
    element.max = maximum;
    element.value = initialValue;
  }

  update(target: number, now: number): boolean {
    if (target !== this.target) {
      this.from = this.valueAt(now);
      this.target = target;
      this.startedAt = now;
    }

    const value = this.valueAt(now);
    if (this.element.value !== value) this.element.value = value;
    return this.target < this.from && now - this.startedAt < this.durationMs;
  }

  private valueAt(now: number): number {
    if (this.target >= this.from || now - this.startedAt >= this.durationMs) return this.target;
    const remaining = 1 - (now - this.startedAt) / this.durationMs;
    // 開始時に最も速く減らし、終点で傾きがゼロになる。
    return this.target + (this.from - this.target) * remaining ** 3;
  }
}
