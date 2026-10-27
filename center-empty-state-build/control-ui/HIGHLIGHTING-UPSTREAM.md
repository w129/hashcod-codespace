# Markdown preview highlighting

Prism React Renderer is used through its original `Highlight` component and the shared Prism grammars prepared by the source-highlighting module. React renders token text, never untrusted highlighter HTML. Small blocks are tokenized (at most16KiB and400lines); larger/unsupported blocks remain literal readable code with an explicit label. Inline code remains literal and monospaced.

The split-diff alignment in `../git-split-diff.js` adapts the unified-hunk padding algorithm from `src/iterSideBySideDiffs.ts` in [banga/git-split-diffs](https://github.com/banga/git-split-diffs), revision `e08c4e09bd7e233d82127131d36b02abb9f035bb`, MIT Copyright(c)2021 Shrey Banga. Its notice is preserved in `GIT-SPLIT-DIFFS-LICENSE`. The browser implementation removes terminal/ANSI, Git configuration, process execution, multi-parent and Shiki dependencies. It renders unified hunks or simple +/-snippets side by side, with original hunk line numbers, missing-line padding and metadata rows. It does not invoke or represent the terminal CLI as browser-native software.

Intraline emphasis is Hashcod's bounded common-prefix/common-suffix comparison, not the original CLI's `diffWords` algorithm. Diff comparison is capped at64KiB/1000lines; above those limits the original diff stays visible as unified literal text. Lines above2048combined characters skip finer comparison. Narrow layouts scroll the comparison horizontally rather than clipping changes.

`remark-mark.js` adds optional `==marked text==` on plain Markdown text only, excluding code, inline code, rawHTML and links. The existing Streamdown rehype pipeline is preserved, with only the inert `mark` tag added to its existing sanitize tag list. No new HTML attributes or scripts are enabled. The original Markdown text is never rewritten by preview rendering.

For documents above128KiB UTF-8, preview code blocks and diffs remain plain and carry an explicit large-document label. Manual marks remain enabled. This global budget prevents many individually small blocks from accumulating main-thread tokenization work; source highlighting retains its separate Worker limits.

Manual highlighting is limited to2000marks per document; remaining markers stay literal. Documents with more than4000delimiter tokens use one Markdown parse block so the remark cap cannot reset for each paragraph. Normal documents retain Streamdown block memoization. Intraline diff comparisons split Unicode code points and preserve complete surrogate pairs such as emoji.
