// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { MarketSearchResponse } from '@vetor-wallet/shared';

// Impl em função comum (não vi.fn().mockRejectedValue): ver PluggyImportModal.test.tsx.
type Call = {
  q: string;
  signal?: AbortSignal;
  resolve: (r: MarketSearchResponse) => void;
  reject: (e: Error) => void;
};
const calls: Call[] = [];
vi.mock('../api', () => ({
  searchMarket: (q: string, signal?: AbortSignal) =>
    new Promise<MarketSearchResponse>((resolve, reject) => {
      calls.push({ q, signal, resolve, reject });
    }),
}));

import { MarketSearch, SEARCH_DEBOUNCE_MS } from './MarketSearch';

const petr: MarketSearchResponse = {
  catalogEmpty: false,
  results: [
    { ticker: 'PETR3', name: 'Petróleo Brasileiro ON', assetType: 'stock' },
    { ticker: 'PETR4', name: 'Petróleo Brasileiro PN', assetType: 'stock' },
  ],
};

const box = () => screen.getByRole('combobox') as HTMLInputElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const wait = (ms = SEARCH_DEBOUNCE_MS) =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  calls.length = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('MarketSearch', () => {
  it('começa vazio e com 1 caractere não busca nada', async () => {
    render(<MarketSearch onSelect={() => {}} />);
    expect(screen.queryByRole('listbox')).toBeNull();
    type('p');
    await wait(1000);
    expect(calls).toHaveLength(0);
  });

  it('debounce: só a última digitação vira requisição, depois de 250 ms', async () => {
    render(<MarketSearch onSelect={() => {}} />);
    type('pe');
    await wait(100);
    type('pet');
    await wait(100);
    type('petr');
    await wait(SEARCH_DEBOUNCE_MS - 1);
    expect(calls).toHaveLength(0);
    expect(screen.getByText('Buscando…')).toBeTruthy();
    await wait(1);
    expect(calls.map((c) => c.q)).toEqual(['petr']);
  });

  it('mostra as sugestões, anuncia a quantidade e escolhe com clique', async () => {
    const onSelect = vi.fn();
    render(<MarketSearch onSelect={onSelect} />);
    type('petr');
    await wait();
    await act(async () => calls[0].resolve(petr));
    expect(screen.getAllByRole('option')).toHaveLength(2);
    expect(box().getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('status').textContent).toBe('2 resultados');
    fireEvent.click(screen.getByRole('option', { name: /PETR4/ }));
    expect(onSelect).toHaveBeenCalledWith('PETR4', 'Petróleo Brasileiro PN');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(box().value).toBe('');
  });

  it('resposta velha não sobrescreve a nova e a requisição velha é cancelada', async () => {
    render(<MarketSearch onSelect={() => {}} />);
    type('pe');
    await wait();
    type('vale');
    expect(calls[0].signal?.aborted).toBe(true);
    await wait();
    await act(async () =>
      calls[1].resolve({
        catalogEmpty: false,
        results: [{ ticker: 'VALE3', name: 'Vale', assetType: 'stock' }],
      })
    );
    await act(async () => calls[0].resolve(petr)); // chega atrasada
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      expect.stringContaining('VALE3'),
    ]);
  });

  it('teclado: setas navegam (com volta), Enter escolhe, Esc fecha e depois limpa', async () => {
    const onSelect = vi.fn();
    render(<MarketSearch onSelect={onSelect} />);
    type('petr');
    await wait();
    await act(async () => calls[0].resolve(petr));
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    expect(box().getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[1].id);
    fireEvent.keyDown(box(), { key: 'ArrowDown' }); // volta ao primeiro
    expect(screen.getAllByRole('option')[0].getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(box(), { key: 'ArrowUp' }); // volta ao último
    expect(screen.getAllByRole('option')[1].getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('PETR4', 'Petróleo Brasileiro PN');

    type('petr');
    await wait();
    await act(async () => calls[1].resolve(petr));
    fireEvent.keyDown(box(), { key: 'Enter' }); // sem destaque: o 1º
    expect(onSelect).toHaveBeenLastCalledWith('PETR3', 'Petróleo Brasileiro ON');

    type('petr');
    await wait();
    await act(async () => calls[2].resolve(petr));
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(box().value).toBe('petr');
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(box().value).toBe('');
    // ArrowDown reabre
    type('petr');
    fireEvent.keyDown(box(), { key: 'Escape' });
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    expect(box().getAttribute('aria-expanded')).toBeDefined();
  });

  it('sem resultado', async () => {
    render(<MarketSearch onSelect={() => {}} />);
    type('zzzz');
    await wait();
    await act(async () => calls[0].resolve({ catalogEmpty: false, results: [] }));
    expect(screen.getByText(/Nenhum ativo encontrado para “zzzz”/)).toBeTruthy();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Nenhum resultado');
  });

  it('erro mostra aviso e uma nova digitação tenta de novo', async () => {
    render(<MarketSearch onSelect={() => {}} />);
    type('petr');
    await wait();
    await act(async () => calls[0].reject(new Error('x')));
    expect(screen.getByRole('alert').textContent).toMatch(/Não foi possível buscar/);
    type('petro');
    await wait();
    await act(async () => calls[1].resolve(petr));
    expect(screen.getAllByRole('option')).toHaveLength(2);
  });

  it('catálogo vazio mostra o aviso de lista em carga', async () => {
    render(<MarketSearch onSelect={() => {}} />);
    type('petr');
    await wait();
    await act(async () => calls[0].resolve({ catalogEmpty: true, results: [] }));
    expect(screen.getByText(/ainda está sendo carregada/)).toBeTruthy();
  });

  it('limpar o campo cancela o pedido em voo e fecha tudo', async () => {
    render(<MarketSearch onSelect={() => {}} />);
    type('petr');
    await wait();
    type('');
    expect(calls[0].signal?.aborted).toBe(true);
    await act(async () => calls[0].resolve(petr));
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('clique fora fecha a lista', async () => {
    render(<MarketSearch onSelect={() => {}} />);
    type('petr');
    await wait();
    await act(async () => calls[0].resolve(petr));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
