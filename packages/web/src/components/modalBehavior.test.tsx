// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { lockPageScroll, useModalBehavior } from './modalBehavior';

function Harness({ onClose, canDismiss }: { onClose: () => void; canDismiss?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useModalBehavior({ dialogRef: ref, onClose, canDismiss });
  return (
    <div ref={ref} tabIndex={-1} role="dialog">
      <button>primeiro</button>
      <button>último</button>
    </div>
  );
}

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('style');
});

describe('lockPageScroll', () => {
  it('trava a rolagem do <html> e restaura o valor anterior ao soltar', () => {
    document.documentElement.style.overflow = 'auto';
    const release = lockPageScroll();
    expect(document.documentElement.style.overflow).toBe('hidden');
    release();
    expect(document.documentElement.style.overflow).toBe('auto');
  });

  it('conta travas: só destrava quando o último modal solta, e soltar duas vezes é inócuo', () => {
    const a = lockPageScroll();
    const b = lockPageScroll();
    a();
    a();
    expect(document.documentElement.style.overflow).toBe('hidden');
    b();
    expect(document.documentElement.style.overflow).toBe('');
  });
});

describe('useModalBehavior', () => {
  it('trava a página enquanto montado e libera ao desmontar', () => {
    const { unmount } = render(<Harness onClose={() => {}} />);
    expect(document.documentElement.style.overflow).toBe('hidden');
    unmount();
    expect(document.documentElement.style.overflow).toBe('');
  });

  it('Esc fecha, a menos que canDismiss seja falso', () => {
    const onClose = vi.fn();
    const { rerender } = render(<Harness onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    rerender(<Harness onClose={onClose} canDismiss={false} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('prende o Tab no diálogo e devolve o foco a quem abriu', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const { unmount } = render(<Harness onClose={() => {}} />);
    expect(document.activeElement).toBe(screen.getByRole('dialog'));

    screen.getByRole('button', { name: 'último' }).focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'primeiro' }));
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'último' }));

    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});
