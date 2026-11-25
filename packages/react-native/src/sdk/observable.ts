export type Subscription = () => void;

export type Observable<T> = {
  subscribe: (listener: (value: T) => void) => Subscription;
};

/** Minimal broadcast observable used by the Xecutioner facade (Stream-like). */
export class Emitter<T> implements Observable<T> {
  private readonly listeners = new Set<(value: T) => void>();
  private closed = false;

  subscribe(listener: (value: T) => void): Subscription {
    if (this.closed) {
      return () => undefined;
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(value: T): void {
    if (this.closed) {
      return;
    }
    for (const listener of this.listeners) {
      listener(value);
    }
  }

  close(): void {
    this.closed = true;
    this.listeners.clear();
  }
}
