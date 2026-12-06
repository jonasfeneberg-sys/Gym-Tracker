LOADR – COMPLETE PWA PACKAGE

Upload the contents of this folder to the root of your GitHub Pages repository:

index.html
loadr.css
loadr.js
manifest.json
sw.js
fonts/caudex-latin-400-normal.woff2   (NEW folder)
fonts/caudex-latin-700-normal.woff2
fonts/caudex-latin-400-italic.woff2
icons/icon-192.png   (unchanged – keep your existing icons)
icons/icon-512.png   (unchanged – keep your existing icons)

This version
- New design: light palette (#5D5C61, #938E94, #7395AE, #557A95, #B1A296),
  Caudex typeface (bundled, works offline), hairline rows instead of cards.
- Collapsed rows show the last weight and, when due, the next target.
- Inside an exercise: logging first, then chart, history, and a collapsible
  "Exercise settings" section.
- Overload countdown restarts whenever the logged weight changes.
- Chart labels are rounded.
- Rearrange: drag the handle to reorder inside a workout day (mouse + touch).
- sw.js cache "loadr-cache-v5"; the page reloads itself once when a new
  version is installed, so phones never keep stale files.

Your saved data is kept – the storage key is unchanged.
