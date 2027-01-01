import type { EventBus, GameEvents } from './contracts';

type Handler = (payload: unknown) => void;

export function createEvents(): EventBus {
  const handlers = new Map<string, Set<Handler>>();

  return {
    on<K extends keyof GameEvents>(type: K, fn: (payload: GameEvents[K]) => void): () => void {
      let set = handlers.get(type);
      if (!set) {
        set = new Set();
        handlers.set(type, set);
      }
      set.add(fn as Handler);
      return () => {
        set.delete(fn as Handler);
      };
    },

    emit<K extends keyof GameEvents>(type: K, payload: GameEvents[K]): void {
      const set = handlers.get(type);
      if (!set) return;
      // Copy so a handler may unsubscribe while we iterate.
      for (const fn of [...set]) {
        try {
          fn(payload);
        } catch (err) {
          // One broken listener must not take the whole game down.
          console.error(`[events] handler for "${type}" failed`, err);
        }
      }
    },
  };
}
