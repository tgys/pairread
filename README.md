# Pairread

Bilingual reading for **your own files** — DuoReader-style sentence alignment, dictionary lookup, word pairing, and text-to-speech, built around uploads instead of a built-in catalog.

## Features

- Upload **EPUB**, **PDF**, **TXT**, or **Markdown**
- Side-by-side (or stacked) sentence-aligned reading
- On-demand translation with local caching (IndexedDB)
- Tap a sentence for approximate **word-by-word** pairing
- Tap any word for dictionary / translation lookup
- Browser **text-to-speech** with adjustable speed
- **Piper audio reader**: neural voices trained on real speech; pick a **language-specific** voice per language
- Bookmarks and reading progress saved locally
- Files never leave your browser (except text sent to free translation APIs)

## Run

```bash
cd pairread
npm install
npm run dev
```

Then open the printed local URL.

## Piper voices

Audio uses **[Piper](https://github.com/OHF-Voice/piper1-gpl)** in the browser (`@mintplex-labs/piper-tts-web`). Models download on first use and cache in OPFS.

- Library → **Piper voices**: choose a voice **for that language only**
- Reader → **Read translation** + language-specific voice dropdown
- Voices come from the Piper catalog (real neural voices).
- Gaps: **Korean** → Meta **MMS-TTS** (`Xenova/mms-tts-kor`); **Japanese** → neural **piper-plus** (MMS/Silero have no browser-ready Japanese ONNX).

## Notes

- Translations use MyMemory (with LibreTranslate fallback). Rate limits may apply for heavy use.
- PDF text extraction quality depends on whether the PDF has a real text layer (scanned image PDFs will be empty).
- Dictionary definitions are richest for English source words; other languages fall back to translation.
