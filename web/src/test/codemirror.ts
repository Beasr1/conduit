// jsdom lays nothing out, and CodeMirror measures text by ranges, which
// jsdom's lack; a browser needs none of this.
if (!Range.prototype.getClientRects)
  Range.prototype.getClientRects = () =>
    Object.assign([], { item: () => null }) as unknown as DOMRectList;
if (!Range.prototype.getBoundingClientRect)
  Range.prototype.getBoundingClientRect = () => new DOMRect();
