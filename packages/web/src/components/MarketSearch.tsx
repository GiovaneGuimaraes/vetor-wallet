import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { MarketSearchResult } from '@vetor-wallet/shared';
import { searchMarket } from '../api';

/** Espera depois da última tecla antes de buscar. */
export const SEARCH_DEBOUNCE_MS = 250;
const MIN_CHARS = 2;
const MAX_CHARS = 40;

type Status = 'idle' | 'loading' | 'ok' | 'error';

const ASSET_LABEL: Record<string, string> = { stock: 'Ação', fund: 'Fundo', bdr: 'BDR' };

/**
 * Busca de ativos por ticker ou nome na aba Mercado (T-126). Combobox
 * acessível: sugestões vêm de `GET /api/market/search` (só o nosso banco — não
 * gasta cota da brapi), com debounce, e a resposta obsoleta nunca sobrescreve
 * a nova (cancelamento + guarda por número do pedido). Escolher uma sugestão
 * só avisa o pai (que abre o gráfico); o histórico NUNCA é pedido ao digitar.
 */
export function MarketSearch({
  onSelect,
}: {
  onSelect: (ticker: string, name: string | null) => void;
}) {
  const [text, setText] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [results, setResults] = useState<MarketSearchResult[]>([]);
  const [catalogEmpty, setCatalogEmpty] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const requestRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const baseId = useId();
  const listId = `${baseId}-list`;

  const typed = text.trim();
  const ready = typed.length >= MIN_CHARS;

  useEffect(() => {
    const id = ++requestRef.current;
    controllerRef.current?.abort();
    controllerRef.current = null;
    if (!ready) {
      setStatus('idle');
      setResults([]);
      setCatalogEmpty(false);
      return;
    }
    setStatus('loading');
    const timer = setTimeout(() => {
      const controller = new AbortController();
      controllerRef.current = controller;
      searchMarket(typed, controller.signal).then(
        (res) => {
          if (requestRef.current !== id) return;
          setResults(res.results);
          setCatalogEmpty(res.catalogEmpty);
          setActive(-1);
          setStatus('ok');
        },
        () => {
          if (requestRef.current !== id) return;
          setStatus('error');
        }
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controllerRef.current?.abort();
    };
  }, [typed, ready]);

  // Fecha ao clicar/tocar fora.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, []);

  function choose(r: MarketSearchResult) {
    setOpen(false);
    setText('');
    onSelect(r.ticker, r.name);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const hasList = open && status === 'ok' && results.length > 0;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      else if (hasList) setActive((a) => (a + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (hasList) setActive((a) => (a <= 0 ? results.length - 1 : a - 1));
    } else if (e.key === 'Enter') {
      if (hasList) {
        e.preventDefault();
        choose(results[active >= 0 ? active : 0]);
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        setOpen(false);
        setActive(-1);
      } else if (text) {
        setText('');
      }
    }
  }

  const showList = open && ready && status === 'ok' && results.length > 0;
  const message =
    !open || !ready
      ? null
      : status === 'loading'
        ? { text: 'Buscando…', warn: false }
        : status === 'error'
          ? { text: 'Não foi possível buscar agora. Tente de novo.', warn: true }
          : status === 'ok' && catalogEmpty
            ? {
                text: 'A lista de ativos ainda está sendo carregada, tente em instantes.',
                warn: false,
              }
            : status === 'ok' && results.length === 0
              ? { text: `Nenhum ativo encontrado para “${typed}”.`, warn: false }
              : null;
  const announce =
    open && ready && status === 'ok' && !catalogEmpty
      ? results.length === 0
        ? 'Nenhum resultado'
        : `${results.length} ${results.length === 1 ? 'resultado' : 'resultados'}`
      : '';

  return (
    <div className="vw-msearch" ref={rootRef}>
      <label className="vw-msearch-label" htmlFor={`${baseId}-input`}>
        Buscar ativo
      </label>
      <input
        id={`${baseId}-input`}
        className="vw-msearch-input"
        type="text"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && active >= 0 ? `${baseId}-opt-${active}` : undefined}
        placeholder="Buscar por nome ou ticker (ex.: petr, vale)"
        autoComplete="off"
        spellCheck={false}
        maxLength={MAX_CHARS}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      <span className="vw-msearch-live" role="status" aria-live="polite">
        {announce}
      </span>
      {showList && (
        <ul id={listId} role="listbox" aria-label="Sugestões de ativos" className="vw-msearch-pop">
          {results.map((r, i) => (
            <li
              key={r.ticker}
              id={`${baseId}-opt-${i}`}
              role="option"
              aria-selected={i === active}
              className={`vw-msearch-opt ${i === active ? 'vw-msearch-opt--active' : ''}`}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => choose(r)}
              onMouseMove={() => active !== i && setActive(i)}
            >
              <span className="vw-msearch-ticker">{r.ticker}</span>
              <span className="vw-msearch-name">{r.name ?? '—'}</span>
              {r.assetType && (
                <span className="vw-msearch-type">{ASSET_LABEL[r.assetType] ?? r.assetType}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {message && (
        <p
          className={`vw-msearch-pop vw-msearch-msg ${message.warn ? 'vw-msearch-msg--warn' : ''}`}
          role={message.warn ? 'alert' : undefined}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
