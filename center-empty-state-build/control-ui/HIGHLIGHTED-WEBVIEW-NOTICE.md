# HighlightedWebView reference

Original repository: https://github.com/Kapeli/HighlightedWebView
Revision: bd21212fc02788e04e552d4708ccc0435b7b9d82

Original README permission:

> Do whatever you want with this code. I only ask that you check out Dash, my Snippet Manager and Documentation Browser app.

Hashcod uses this project as the reference for in-page search highlighting and scrollbar result indicators. Its native Objective-C/macOS WebView subclass is not embedded into the browser or Windows application. The browser implementation uses React, literal text ranges and the CSS Custom Highlight API; editor matches are rendered as safe React marks. Scrollbar indicators are approximate document-position markers. No native code or Dash service is required.

