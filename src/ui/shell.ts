/**
 * UI department: what every screen gets from the UI core (src/ui/index.ts).
 */
import type { GameContext, SfxId } from '../core/contracts';

export type ToastKind = 'info' | 'good' | 'bad' | 'xp' | 'level';

/** A full-screen layer that freezes play while it is open. */
export interface Modal {
  el: HTMLElement;
  /** Enter, Space or F on a keyboard. */
  onPrimary?: () => void;
  /** Escape or Backspace on a keyboard. */
  onBack?: () => void;
  /** Number keys 1 to 9. */
  onDigit?: (n: number) => void;
}

export interface Shell {
  readonly ctx: GameContext;
  open(modal: Modal): void;
  close(modal: Modal): void;
  isOpen(modal: Modal): boolean;
  /** UI sound. Never throws, even when the audio module is not ready. */
  sfx(id: SfxId): void;
  toast(text: string, kind?: ToastKind, lead?: string): void;
  /** Paint the interface in this kit colour. */
  crew(color: number): void;
  /** Run `fn` every frame until the returned function is called. */
  tick(fn: (dt: number) => void): () => void;
  reducedMotion(): boolean;
  /** Call another department. Returns `fallback` when it throws. */
  safe<T>(fn: () => T, fallback: T): T;
}
