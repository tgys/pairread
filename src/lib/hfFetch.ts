/** Route Hugging Face downloads through the Vite `/hf/` proxy (COEP-safe). */

const HF_HOSTS = [
  'https://huggingface.co/',
  'https://cdn-lfs.huggingface.co/',
  'https://cdn-lfs-us-1.huggingface.co/',
  'https://cdn-lfs-eu-1.huggingface.co/',
];

let patched = false;

export function patchHfFetches(): void {
  if (patched || typeof window === 'undefined') return;
  patched = true;
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const raw =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    for (const host of HF_HOSTS) {
      if (raw.startsWith(host)) {
        const path = raw.slice(host.length);
        // Preserve which host so the proxy can fetch the right upstream.
        const prefix = host.includes('cdn-lfs')
          ? `lfs/${host.replace('https://', '').replace(/\/$/, '')}/`
          : '';
        return original(`/hf/${prefix}${path}`, init);
      }
    }
    return original(input, init);
  };
}

export function hfRemoteHost(): string {
  if (typeof window === 'undefined') return 'https://huggingface.co';
  return `${window.location.origin}/hf`;
}
