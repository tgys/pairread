import { cpSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ortSrc = join(root, 'node_modules/onnxruntime-web/dist');
const ortDest = join(root, 'public/ort');
const piperDest = join(root, 'public/piper');
const plusWasmSrc = join(root, 'node_modules/piper-plus/dist/rust-wasm');
const plusWasmDest = join(root, 'public/piper-plus-wasm');

mkdirSync(ortDest, { recursive: true });
mkdirSync(piperDest, { recursive: true });
mkdirSync(plusWasmDest, { recursive: true });

for (const name of [
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.asyncify.mjs',
  'ort-wasm-simd-threaded.asyncify.wasm',
  'ort-wasm-simd-threaded.jsep.mjs',
  'ort-wasm-simd-threaded.jsep.wasm',
  'ort-wasm-simd-threaded.jspi.mjs',
  'ort-wasm-simd-threaded.jspi.wasm',
]) {
  const from = join(ortSrc, name);
  if (existsSync(from)) cpSync(from, join(ortDest, name));
}

const piperFiles = {
  'piper_phonemize.wasm':
    'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.wasm',
  'piper_phonemize.data':
    'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.data',
};

for (const [name, url] of Object.entries(piperFiles)) {
  const dest = join(piperDest, name);
  if (existsSync(dest)) continue;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to download ${url}: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await import('node:fs/promises').then((fs) => fs.writeFile(dest, buf));
  console.log('downloaded', name);
}

if (existsSync(plusWasmSrc)) {
  for (const name of [
    'piper_plus_wasm.js',
    'piper_plus_wasm_bg.wasm',
    'package.json',
  ]) {
    const from = join(plusWasmSrc, name);
    if (existsSync(from)) cpSync(from, join(plusWasmDest, name));
  }
  console.log('piper-plus WASM copied to public/piper-plus-wasm/');
}

console.log('Piper/ONNX assets synced to public/');
