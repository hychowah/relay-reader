# Architecture

TypeScript on Node 24 without a build step for the server; React and Vite for the page.

## One text for everyone

Everything points into a book the same way: section number and offset in that section's text (`{s, o}`,
in `src/shared/types.ts`). Highlights, the reading place, search hits, links and the agent's targets
(`"12:3400-3520"`) all use it. So the server and the page must count text alike:

- **Books** are cleaned at import into safe, well-formed markup. The section's text is its text nodes
  joined, and the page parses the same markup as XHTML.
- **PDFs** have one section a page. Both sides build its text with `pageText` in `src/shared/text.ts`.

Changing either rule moves saved highlights; it needs a new import of the library.

## Where code lives

| Path | Holds |
| --- | --- |
| `src/shared/` | Types, positions, page numbers, search folding |
| `src/server/import/` | One file for each format, and `clean.ts`, the only place that decides which markup is safe |
| `src/server/store.ts` | SQLite and the book files; the rules for the latest page and for notes changed twice |
| `src/server/app.ts` | The page's API, live events and safety headers |
| `src/server/relay.ts` | What Relay's agent can read, and its instructions |
| `src/client/surface.ts` | What the reader needs from a page of either kind, and the agent's light |
| `src/client/book/` | The book page: layout, turning, highlights |
| `src/client/pdf/` | The PDF page; `columns.ts` finds the reading order |
| `src/client/reader/` | The reader around a page: bars, panels, selection tools, the way back |
| `src/client/library/` | Library and notebook |
| `src/client/sync.ts` | Changes waiting for a connection, and live events |
| `src/client/relay.ts` | The link to Relay: context, presenting, Ask |
| `tests/relay-parent/app-bridge.js` | A copy of Relay's `public/app-bridge.js`; copy it again when Relay's changes |

## Rules worth knowing

- **Whose page it is.** Only turning a page moves the saved place. A page the agent opens never does,
  until "Read from here". A link, search hit or chapter counts once the user reads on from it.
- **Two devices.** The latest page read wins. A device in use is offered the newer page, never moved.
  A note changed on two devices keeps both texts.
- **No connection.** An open book is fetched in full, so it stays readable; changes wait in the browser's
  storage. Opening a book without a connection is not supported.
- **Relay's frame** blocks `confirm()`, forms and downloads, so the page has its own dialogs, saves from
  buttons and opens files in a new tab. Relay is plain http, so the clipboard has a fallback.
- **Relay's helper** treats each `updateContext` as the user taking over. Publish only the user's own changes.
- **Vertical Chinese** uses the device's fonts. WenQuanYi reports no vertical spacing and piles the
  characters up, so the font lists name others before the generic one.

## Not built

Look up (English definitions; Chinese with Mandarin and Cantonese), search that finds 繁體 from 简体, opening
books offline, bundled Chinese fonts, scanned PDFs without text.
