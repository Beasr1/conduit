// cspNonce is the page's CSP nonce, which nginx puts in each response's
// page and policy (plan 10), for what styles the page from script:
// CodeMirror. It's in the <meta>'s nonce attribute, which a browser empties
// once a policy came in a header, so the page's markup can't read it out and
// only .nonce holds it. Undefined where nothing filled it in, as under Vite,
// which sends no policy.
export const cspNonce = ((): string | undefined => {
  const value = document.querySelector<HTMLMetaElement>(
    'meta[property="csp-nonce"]',
  )?.nonce;
  return value && value !== "__CSP_NONCE__" ? value : undefined;
})();
