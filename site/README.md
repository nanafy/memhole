# memhole site

The landing page and the docs page for memhole, built with React and Vite. The landing page's
scroll scene is drawn with three.js, which loads after the page.

```bash
npm install
npm run dev      # local dev server
npm run build    # static output in dist/, the landing page at / and the docs at /docs/
```

Every command on the two pages comes from the root `README.md` or `docs/REFERENCE.md`. Change it
there first, then here.

## Structure

```
index.html, docs/index.html   the two pages, each with its own entry script
src/
  main.jsx                    landing page entry
  docs.jsx                    docs page entry
  data/
    site.js                   every name a reader types (NAMES), install commands, links, contact email
    docs.js                   everything the docs page says, chapter by chapter
  hero/                       the landing page, ported from the v14 prototype
    MemoryHero.jsx            the scroll scene: the fall, the memory cards, the tesseract, the end screen
    copy.js                   every word the landing page shows
    data.js                   themes, scroll ranges, the 3D layout and the shaders
    Window.jsx, Terminal.jsx  one memory card, and the terminal card
    style.js, hero.css        the prototype's CSS strings as objects, and the page reset
  docs/                       the docs page
    DocsPage.jsx              the page: chapters, the chapter meter, the scroll through the landing page's colours
    Chapter.jsx               text, commands and COPY buttons as data/docs.js writes them
    Term.jsx, scripts.js      the terminal, and the scripts that play when a chapter scrolls into view
    Demos.jsx, GuideDemos.jsx, MachineDemos.jsx, SearchDemos.jsx
                              the click demos beside each chapter
    Mocks.jsx, Controls.jsx   mock-ups of memhole's own screens, and the controls the demos share
    Search.jsx                the ⌘K dialog
    Hole.jsx                  the hole at the top, drawn the way the landing page draws it
    zones.js, docs.css        which colour band each chapter sits in, and the page's styles
  hooks/                      useInView, useClipboard, useReducedMotion
```

## Motion

Both pages read `prefers-reduced-motion: reduce`. The landing page then shows each terminal line at
once, and the docs page jumps to a chapter instead of scrolling to it and keeps its cards still.
