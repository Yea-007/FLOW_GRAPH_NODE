/** Per-note content history. Consecutive typing is grouped until a pause or an explicit edit. */
export class ContentHistory<T = string> {
  private past: T[] = [];
  private future: T[] = [];
  private current: T;
  private lastTypingAt = 0;

  constructor(initial: T) { this.current = initial; }

  record(next: T, typing = false, now = Date.now()): void {
    if (next === this.current) return;
    if (!typing || !this.lastTypingAt || now - this.lastTypingAt > 750) {
      this.past.push(this.current);
      if (this.past.length > 200) this.past.shift();
    }
    this.current = next;
    this.future = [];
    this.lastTypingAt = typing ? now : 0;
  }

  undo(): T | undefined {
    const previous = this.past.pop();
    if (previous === undefined) return;
    this.future.push(this.current);
    this.current = previous;
    this.lastTypingAt = 0;
    return previous;
  }

  redo(): T | undefined {
    const next = this.future.pop();
    if (next === undefined) return;
    this.past.push(this.current);
    this.current = next;
    this.lastTypingAt = 0;
    return next;
  }
}
