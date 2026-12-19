import { useMemo, useState } from 'react';
import {
  describeSymbols,
  playSymbolAudio,
  type IpaSymbolInfo,
} from '../lib/ipaSymbols';

interface Props {
  symbols: string[];
  emptyHint?: string;
}

export function IpaGuide({ symbols, emptyHint }: Props) {
  const entries = useMemo(() => describeSymbols(symbols), [symbols]);
  const [playing, setPlaying] = useState<string | null>(null);

  function play(info: IpaSymbolInfo) {
    setPlaying(info.symbol);
    playSymbolAudio(info);
    window.setTimeout(() => {
      setPlaying((cur) => (cur === info.symbol ? null : cur));
    }, 900);
  }

  if (!entries.length) {
    return (
      <div className="ipa-guide empty">
        <p className="muted">
          {emptyHint ??
            'IPA symbols from this page will appear here once pronunciations are ready.'}
        </p>
      </div>
    );
  }

  return (
    <div className="ipa-guide">
      <p className="ipa-guide-intro">
        Symbols used in this page’s pronunciations. Tap play to hear each sound.
      </p>
      <ul className="ipa-symbol-list">
        {entries.map((info) => (
          <li key={info.symbol} className="ipa-symbol-row">
            <span className="ipa-glyph" lang="und" translate="no">
              {info.symbol}
            </span>
            <div className="ipa-symbol-meta">
              <strong>{info.name}</strong>
              <span>{info.tip}</span>
              <span className="ipa-example">
                Example: <em>{info.example}</em>
              </span>
            </div>
            <button
              type="button"
              className={`ipa-play ${playing === info.symbol ? 'on' : ''}`}
              onClick={() => play(info)}
              aria-label={`Play sound for ${info.symbol}`}
              title="Play this sound"
            >
              {playing === info.symbol ? '…' : '▶'}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
