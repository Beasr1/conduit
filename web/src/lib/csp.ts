// cspNonce is the page's CSP nonce, which nginx puts in each response's
// page and policy (plan 10), for what styles the page from script:
// CodeMirror. Undefined where nothing filled it in, as under Vite, which
// sends no policy.
export const cspNonce = ((): string | undefined => {
  const value = document.querySelector<HTMLMetaElement>(
    'meta[name="csp-nonce"]',
  )?.content;
  return value && value !== "__CSP_NONCE__" ? value : undefined;
})();
