# Patches

pnpm applies each patch here as it installs, from `patchedDependencies` in
`../pnpm-workspace.yaml`. A patch names one exact version, so an update that
brings another version fails `pnpm install` ("The following patches were not
used") until the patch is dropped or made again with `pnpm patch`.

## style-mod@4.1.5: the CSP nonce, kept out of the markup

Plan 10. Still to do: report it to style-mod (the draft is at the end).

### 1. The page has a rule about styles

nginx sends every page with a Content Security Policy. Ours includes:

```
style-src 'self' 'nonce-5a3b5d5c…'
```

That tells the browser to apply only two kinds of styles:

- stylesheets from our own site, the CSS files under `/assets/`;
- `<style>` tags carrying this exact nonce, a random 32-character code
  nginx makes fresh for each page load.

Any other `<style>` is refused. If an attacker gets some HTML into the page,
through a field that wasn't escaped say, their `<style>` doesn't run, because
they can't know this load's code.

### 2. CodeMirror needs the nonce

CodeMirror doesn't ship a CSS file. When the first editor appears, it writes
its CSS into a new `<style>` tag in the page. Under our rule that tag would be
refused, unless it carries the nonce. So:

1. nginx writes the nonce into the page:
   `<meta property="csp-nonce" nonce="5a3b…">`.
2. `src/lib/csp.ts` reads it.
3. We give it to CodeMirror, which passes it to style-mod, the small library
   that actually creates the `<style>` tag. style-mod puts it on the tag:
   `<style nonce="5a3b…">`.

### 3. The browser hides nonces

The nonce only protects us while an attacker can't read it. Injected CSS can
read attribute values, with selectors like `style[nonce^="a"]` ("a style tag
whose nonce starts with a"). Trying each character in turn spells out the
nonce.

So browsers hide it. When an element with a nonce goes into the page, the
browser empties the visible attribute, so the markup shows `nonce=""`, and
keeps the real value in a hidden slot that only JavaScript can read, as
`element.nonce`. CSS selectors only see the empty attribute.

That's also why our `<meta>` carries the nonce in `nonce="…"`, not
`content="…"`: `content` is never hidden.

### 4. The catch: it hides only once

The hiding happens once, at the moment the element goes into the page. If
something sets the attribute again afterwards, it stays showing.

### 5. What style-mod 4.1.5 does

With two editors on a page, as an upstream's page has:

1. **First editor.** style-mod creates the `<style>`, sets
   `nonce="5a3b…"` with `setAttribute`, and inserts it. The browser hides
   it: the markup shows `nonce=""`, and the hidden slot holds `5a3b…`. Fine.
2. **Second editor.** style-mod reuses the same `<style>` and calls
   `setNonce`, which checks whether the tag already has the nonce. It checks
   the visible attribute, `getAttribute("nonce")`, which is now `""`, so it
   decides the nonce is missing and sets it again with `setAttribute`.
3. **Result.** The tag is already in the page, so the browser doesn't hide
   it again. The markup shows `nonce="5a3b…"`, readable by CSS selectors.

style-mod undid the browser's protection by checking the one place the
browser deliberately emptied. Measured in Chromium 156 through nginx: the
`<style>` was the only element whose nonce showed.

### 6. How much it mattered

Not much. To use a leaked nonce, an attacker would first have to get CSS
into the page. That CSS would then have to send what it learned somewhere,
by loading an image or a font from the attacker's server. Our policy allows
images, fonts and styles only from our own site, so it had nowhere to send
it. It was a weakness in one layer of protection, not an open hole.

### 7. The fix

Use the hidden slot directly, through the `.nonce` property, instead of the
attribute:

```js
style.nonce = nonce          // instead of style.setAttribute("nonce", nonce)
if (style.nonce != nonce)    // instead of getAttribute("nonce") != nonce
```

The HTML standard says setting `.nonce` "does not update the corresponding
content attribute"
([Nonce attributes](https://html.spec.whatwg.org/multipage/urls-and-fetching.html#nonce-attributes)).
The value goes straight into the hidden slot and never appears in the
markup, before or after insertion, and the browser still accepts it for the
policy. Measured: a `<style>` given only `.nonce` applied, with no attribute
at all.

That's the whole patch: four lines, in each of style-mod's two builds,
`src/style-mod.js` and `dist/style-mod.cjs`.

### 8. Why it needed a real browser to test

The unit tests run in jsdom, a simulated browser that doesn't follow the
standard here: setting `.nonce` there also writes the attribute, so the bug
and the fix look the same.

So a browser test, the second in `e2e/expressions.spec.ts`, does what nginx
does. It serves the built page with a nonce and the `style-src` rule, opens
a page with two editors, and checks that the editors are styled, nothing is
refused, and no element shows the nonce. It failed before the patch, on
CodeMirror's `<style>`, and passes after.

### When to drop it

Once a style-mod release sets the nonce through `.nonce`. Delete the patch
file and its line in `../pnpm-workspace.yaml`, then install. The browser test
says whether the new version still needs it.

### The report for style-mod

Its tracker is https://code.haverbeke.berlin/marijn/style-mod/issues, which
probably needs an account. On 2026-12-22 its `main` still had the old code,
and no issue, open or closed, mentioned "nonce".

---

**Title:** setNonce puts the CSP nonce back into the style tag's markup after
the browser hides it

When a page's CSP comes in a header, browsers hide an element's nonce once
it's connected. The `nonce` content attribute becomes `""`, and the value is
kept only in the `nonce` IDL property (HTML,
[Nonce attributes](https://html.spec.whatwg.org/multipage/urls-and-fetching.html#nonce-attributes)).
That keeps selectors from reading the nonce out of the markup.

`StyleSet` sets the nonce with `setAttribute` before inserting the
`<style>`, so it's hidden on insertion. The next
`StyleModule.mount(root, modules, {nonce})`, from a second CodeMirror editor
for example, calls `setNonce`. That compares against `getAttribute("nonce")`,
which is now `""`, and sets the attribute again on an element that's already
connected. That one isn't hidden, so the nonce is back in the markup.

Reproduced in Chromium 156, on a page served with
`Content-Security-Policy: style-src 'nonce-abc123'`:

```js
const style = document.createElement("style");
style.setAttribute("nonce", "abc123");
document.head.append(style);
style.getAttribute("nonce"); // ""
if (style.getAttribute("nonce") != "abc123")
  style.setAttribute("nonce", "abc123");
style.getAttribute("nonce"); // "abc123"
```

Using the property fixes it. Its setter "does not update the corresponding
content attribute" (same section), and a `<style>` given only `.nonce`
passes the policy with no attribute at all:

```diff
-      if (nonce) this.styleTag.setAttribute("nonce", nonce)
+      if (nonce) this.styleTag.nonce = nonce
 ...
-    if (this.styleTag && this.styleTag.getAttribute("nonce") != nonce)
-      this.styleTag.setAttribute("nonce", nonce)
+    if (this.styleTag && this.styleTag.nonce != nonce)
+      this.styleTag.nonce = nonce
```

The same change applies to `dist/style-mod.cjs`. jsdom 30 copies a `.nonce`
set into the attribute, so a jsdom test can't tell the two versions apart; it
needs a real browser.
