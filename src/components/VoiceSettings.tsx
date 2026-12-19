import { useMemo, useState } from 'react';
import { LANGUAGES, langName } from '../lib/languages';
import {
  hasPiperVoices,
  piperVoicesForLang,
  resolvePiperVoice,
} from '../lib/piperVoices';
import { preloadPiperVoice, type PiperProgress } from '../lib/piperTts';
import { hasMmsVoice, preloadMmsVoice } from '../lib/mmsTts';
import { hasPlusVoice, preloadPlusVoice } from '../lib/plusTts';
import type { AppSettings, LangCode } from '../types';

interface Props {
  settings: AppSettings;
  onSettingsChange: (s: AppSettings) => void;
  focusLang?: LangCode;
}

function engineLabel(lang: LangCode): string {
  if (hasPiperVoices(lang)) return 'Piper';
  if (hasMmsVoice(lang)) return 'MMS-TTS';
  if (hasPlusVoice(lang)) return 'Neural (piper-plus)';
  return 'unavailable';
}

export function VoiceSettings({
  settings,
  onSettingsChange,
  focusLang,
}: Props) {
  const [lang, setLang] = useState<LangCode>(
    focusLang ?? settings.learningLang,
  );
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const usePiper = hasPiperVoices(lang);
  const useMms = !usePiper && hasMmsVoice(lang);
  const usePlus = !usePiper && !useMms && hasPlusVoice(lang);
  const piperVoices = useMemo(() => piperVoicesForLang(lang), [lang]);
  const selectedPiper =
    settings.piperVoiceByLang[lang] ??
    resolvePiperVoice(lang, null) ??
    '';

  function setPiperVoice(voiceId: string) {
    if (voiceId && !piperVoices.some((v) => v.id === voiceId)) return;
    onSettingsChange({
      ...settings,
      piperVoiceByLang: {
        ...settings.piperVoiceByLang,
        [lang]: voiceId || undefined,
      },
    });
  }

  async function downloadSelected() {
    setBusy(true);
    setStatus('Downloading voice model…');
    try {
      if (usePiper) {
        const id = resolvePiperVoice(lang, selectedPiper || null);
        if (!id) return;
        await preloadPiperVoice(lang, id, (p: PiperProgress) => {
          if (p.total > 0) {
            const pct = Math.round((p.loaded / p.total) * 100);
            setStatus(
              `${p.phase === 'download' ? 'Downloading' : 'Preparing'} ${pct}%`,
            );
          }
        });
        setStatus(`Ready: ${id}`);
      } else if (useMms) {
        await preloadMmsVoice(lang, (p) => {
          if (p.total > 0) {
            setStatus(
              `MMS-TTS ${Math.round((p.loaded / p.total) * 100)}%`,
            );
          }
        });
        setStatus('Ready: MMS-TTS');
      } else if (usePlus) {
        await preloadPlusVoice(lang, (p) => {
          if (p.total > 0) {
            setStatus(
              `Downloading ${Math.min(100, Math.round((p.loaded / p.total) * 100))}%`,
            );
          }
        });
        setStatus('Ready: neural TTS');
      }
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Download failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="voice-settings">
      <h3>Voices</h3>
      <p className="muted">
        Piper when available. Gaps use Meta <strong>MMS-TTS</strong> (e.g.
        Korean) or neural piper-plus for Japanese — Silero/MMS have no
        browser-ready Japanese ONNX model.
      </p>

      <div className="voice-settings-row">
        <label className="confirm-field">
          Language
          <select
            value={lang}
            onChange={(e) => {
              setLang(e.target.value as LangCode);
              setStatus(null);
            }}
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name} · {engineLabel(l.code)}
              </option>
            ))}
          </select>
        </label>

        <label className="confirm-field">
          Voice for {langName(lang)}
          {usePiper ? (
            <select
              value={selectedPiper}
              disabled={!piperVoices.length || busy}
              onChange={(e) => setPiperVoice(e.target.value)}
            >
              {piperVoices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          ) : (
            <select value={engineLabel(lang)} disabled>
              <option value={engineLabel(lang)}>{engineLabel(lang)}</option>
            </select>
          )}
        </label>
      </div>

      <div className="voice-settings-actions">
        <button
          type="button"
          className="primary small"
          disabled={(!usePiper && !useMms && !usePlus) || busy}
          onClick={() => void downloadSelected()}
        >
          {busy ? 'Working…' : 'Download / cache voice'}
        </button>
        {status && <span className="muted">{status}</span>}
      </div>
    </div>
  );
}
