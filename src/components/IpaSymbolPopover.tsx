import { useEffect } from 'react';
import {
  describeSymbol,
  playSymbolAudio,
} from '../lib/ipaSymbols';

interface Props {
  symbol: string;
  x: number;
  y: number;
  onClose: () => void;
  /** Keep open while pointer is over the popover itself. */
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
}

export function IpaSymbolPopover({
  symbol,
  x,
  y,
  onClose,
  onPointerEnter,
  onPointerLeave,
}: Props) {
  const info = describeSymbol(symbol);
  const left = Math.min(Math.max(8, x - 20), window.innerWidth - 300);
  // Keep popup just under the glyph; ::before bridge covers the few px gap.
  const top = Math.min(y + 6, window.innerHeight - 200);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <>
      <button
        className="popover-backdrop"
        aria-label="Close"
        onClick={onClose}
      />
    <aside
      className="ipa-symbol-popover"
      style={{ left, top }}
      role="tooltip"
      aria-label={`${info.symbol}: ${info.name}`}
      onMouseEnter={onPointerEnter}
      onMouseLeave={onPointerLeave}
      onClick={(e) => e.stopPropagation()}
    >
      <header>
        <span className="ipa-glyph" lang="und" translate="no">
          {info.symbol}
        </span>
        <strong>{info.name}</strong>
        <button
          type="button"
          className="ipa-play"
          onClick={(e) => {
            e.stopPropagation();
            playSymbolAudio(info);
          }}
          aria-label={`Play sound for ${info.symbol}`}
          title="Play this sound"
        >
          ▶
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          aria-label="Close"
        >
          ×
        </button>
      </header>
      <p>{info.tip}</p>
      <p className="ipa-example">
        Example: <em>{info.example}</em>
      </p>
    </aside>
    </>
  );
}
