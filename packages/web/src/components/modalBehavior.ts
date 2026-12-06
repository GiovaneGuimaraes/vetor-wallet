import { useEffect, useRef, type RefObject } from 'react';

/**
 * Comportamento comum dos modais do app (`.vw-modal*`): trava a rolagem da
 * página, Esc fecha, Tab fica preso no diálogo e o foco volta a quem abriu.
 * A casca visual e o portal no `body` vivem em cada modal + `pluggyImport.css`.
 */

let lockCount = 0;
let restoreScroll: (() => void) | null = null;

/**
 * Trava a rolagem da página (contador: modais empilhados não se destravam um
 * ao outro). `overflow: hidden` no `<html>` cobre a viewport; a barra de
 * rolagem que some é compensada com padding para o fundo não "pular".
 */
export function lockPageScroll(): () => void {
  if (lockCount === 0) {
    const root = document.documentElement;
    const prevOverflow = root.style.overflow;
    const prevPadding = root.style.paddingRight;
    const scrollbar = window.innerWidth - root.clientWidth;
    root.style.overflow = 'hidden';
    if (scrollbar > 0) root.style.paddingRight = `${scrollbar}px`;
    restoreScroll = () => {
      root.style.overflow = prevOverflow;
      root.style.paddingRight = prevPadding;
    };
  }
  lockCount += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    lockCount -= 1;
    if (lockCount === 0) {
      restoreScroll?.();
      restoreScroll = null;
    }
  };
}

interface Options {
  dialogRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** Falso enquanto o modal não pode ser dispensado (ex.: importação em curso). */
  canDismiss?: boolean;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

export function useModalBehavior({ dialogRef, onClose, canDismiss = true }: Options) {
  const closeRef = useRef(onClose);
  const dismissRef = useRef(canDismiss);
  // Atualiza os refs depois do render: o listener de teclado sempre vê o
  // `onClose`/`canDismiss` mais novos sem re-registrar nem refazer o foco.
  useEffect(() => {
    closeRef.current = onClose;
    dismissRef.current = canDismiss;
  });

  useEffect(() => lockPageScroll(), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (dismissRef.current) closeRef.current();
        return;
      }
      const dialog = dialogRef.current;
      if (e.key !== 'Tab' || !dialog) return;
      const focusable = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === dialog)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [dialogRef]);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => opener?.focus();
  }, [dialogRef]);
}
