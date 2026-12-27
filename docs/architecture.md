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

A part of a PDF page that is no run of words, such as a table or a boxed figure, is a section and a box in points
instead (`"12@86,51,213,43"`; `Target` in `types.ts`).

## Where code lives

| Path | Holds |
| --- | --- |
| `src/shared/` | Types, positions, page numbers, search folding; `places.ts` turns places in a PDF into places in its Text view, and back |
| `src/server/pdf.ts` | pdf.js on the server: a page's text with its boxes, contents, and pictures of pages |
| `src/server/import/` | One file for each format, and `clean.ts`, the only place that decides which markup is safe |
| `src/server/store.ts` | SQLite and the book files; the rules for the latest page and for notes changed twice |
| `src/server/transcript/` | The better text of a prepared PDF. `marker.ts` is the only file that knows the tool that reads the pages; `build.ts` turns its output into items and passages and checks the numbers; `chapters.ts` makes the chapters of the Text view from the same blocks; `transcripts.ts` keeps and searches them; `queue.ts` chooses the next book, by request or at night, and starts `worker.ts`, a process that makes one book's transcript |
| `src/server/app.ts` | The page's API, live events and safety headers |
| `src/server/relay.ts` | What Relay's agent can read, and its instructions |
| `src/client/surface.ts` | What the reader needs from a page of either kind, and the agent's light |
| `src/client/gestures.ts` | Swipes, for both kinds of page |
| `src/client/selecting.ts` | What the user selects with the browser's own selection, and which end moved, for both kinds of page |
| `src/client/book/` | The book page: layout, turning, highlights, and turning the page under a held selection. `TextPage.tsx` shows a prepared PDF on it, with `Printed.tsx` for a part of the printed page |
| `src/client/pdf/` | The PDF page; `columns.ts` finds the reading order, `parts.ts` fetches the file |
| `src/client/reader/` | The reader around a page: bars, panels, selection tools, the way back |
| `src/client/library/` | Library and notebook |
| `src/client/sync.ts` | Changes waiting for a connection, and live events |
| `src/client/relay.ts` | The link to Relay: context, presenting, Ask, and what a bug recording is told |
| `tests/fixtures.ts`, `tests/harness.ts` | Made-up books, and a real server with a browser, for the tests |
| `tests/relay-parent/app-bridge.js` | A copy of Relay's `public/app-bridge.js`; copy it again when Relay's changes |

## Where new code goes

- **A book format:** its own file in `src/server/import/`, chosen in `index.ts`. Its markup goes through `clean.ts`.
- **Something the reader needs from both kinds of page:** a method or event in `surface.ts`, then each kind's own
  version. Other behaviour they share gets its own file in `src/client/`, as `gestures.ts` is.
- **A panel or tool around the page:** its own file in `src/client/reader/`. State with its own rules gets its
  own file too, instead of more state in `Reader.tsx`.
- **Another tool that reads pages, or a change in what it writes:** `marker.ts`, which gives `build.ts` the same blocks.
- **A new screen:** its own folder in `src/client/`, opened by `App.tsx`.
- **A call to the server:** a route in `app.ts` and a function in `src/client/api.ts`. What the agent may read goes
  in `src/server/relay.ts`.
- **An action or handled failure worth a bug report:** a name in `Activity` in `src/client/relay.ts`, recorded where
  the outcome is known.
- **A rule about text or positions:** `src/shared/`, once.

## Boundaries

The rules in `tools/structure.json` check these:

- `src/shared/` imports only its own files (`shared-stays-neutral`).
- The page never imports server code or Node (`client-stays-in-browser`); the server never imports page code or
  React (`server-stays-headless`).
- `book/` and `pdf/` never import each other, `reader/`, `library/` or `App.tsx` (`page-kinds-stay-apart`).

The pre-commit hook runs the check. Fix a failure by removing the import; allowing it is the orchestrator's or the
user's decision. A note about a file over 800 lines is a reason to look at it, not to split it.

## Known debt

| Where | Problem | Where it should go |
| --- | --- | --- |
| `src/client/reader/Reader.tsx` | "Whose page it is" (`place`, `away`, `moved`, `stands`, `save`, `follow`) is mixed with highlights, keys and the screen itself | Its own file in `src/client/reader/` |
| `Reader.tsx` (`toggleBookmark`), `book/flow.ts` (`#open`) | Both turn a section's markup into text, the rule highlights depend on | One function in `src/client/book/` |
| `Reader.tsx` (`passage`), `library/Notebook.tsx` | Call the server themselves | `src/client/api.ts` |

## Rules worth knowing

- **One renderer.** pdf.js draws the page the user sees and the picture the agent gets, so a box names the same place
  in both: points from the top left of the page as the user sees it. Only pictures from `src/server/pdf.ts` turn a
  page that is printed sideways; it turns their boxes back.
- **Two texts of a prepared PDF.** The text the PDF stores owns every place: highlights, search on the page and the page
  itself use only that one. The transcript is for Relay's agent and for the Text view. It points into the stored text where it can and at a box
  on the page where it cannot, so it can be made again, or deleted, and nothing the user marked moves.
- **The Text view is another page of the same book.** Outside `TextPage.tsx` every place is the PDF's own, so the reading place,
  contents, search and the agent know nothing of chapters. Its figures are cut from the PDF when they are asked for.
  An open prepared book shows the contents of its transcript, whose entries lead to the headings themselves; the notebook and
  `book.contents` use the PDF's own.
- **A misread number is worse than none.** `build.ts` compares each item's numbers with those the PDF stores in the same box.
  The item keeps what was read, with the difference as its `doubt`. Only Chinese characters are put right, from the stored
  text, where their neighbours leave no doubt: the tool takes rare ones for common ones, and those are often the terms that matter.
- **What a tool wrote is kept** in `transcripts/<book>/`, 40 pages a file, as it came. Reading a book takes an hour, so work that
  stopped goes on after the last file. After a change to what a book is built into (`build.ts`, `chapters.ts`, or what
  they take from `marker.ts`, `pdf.ts` and `clean.ts`), raise `BUILT`: the reader then builds every prepared book again from those files when it starts, one after the other.
- **Only the user or the night starts the graphics card.** `transcripts/queue.json` holds what the user asked for and what failed.
  The night's books are worked out from the library each time and never asked for there, so a restart by day starts none of them. Building a book again never uses the card.
  Two that fail in a row end the night, since the fault may be the computer's. They are marked `again` there, for one more try after the others.
- **Whose page it is.** Only turning a page moves the saved place. A page the agent opens never does,
  until "Read from here". A link, search hit or chapter counts once the user reads on from it.
- **Two devices.** The latest page read wins. A device in use is offered the newer page, never moved.
  A note changed on two devices keeps both texts.
- **A page keeps its size once turned.** When a bar over or under it goes, `book/flow.ts` leaves the room empty until the next
  chapter: taller pages would hold other words, and the reader would miss some or stay on the same page.
- **What is wider than a column scrolls in its own box,** at most a page high, also in ebooks. `book/flow.ts` counts the text in it
  as standing where the box is; else what the box hides would add pages. A swipe turns the page only when the box is at its end.
- **A page turn's effect never changes the text.** The page has already turned when it plays: slide moves the whole page, decode
  covers it. Places, highlights and a held selection depend on the text.
- **Selecting over pages** is the browser's own selection throughout: its drag survives the page turning under it, on a computer
  and with Android's handles. Never set the selection from code during a drag. Android does not tell the page when a finger
  leaves a handle, so the page turns only when the end rests at the very end of the page.
- **No connection.** An open book is fetched in full, so it stays readable; changes wait in the browser's
  storage. Opening a book without a connection is not supported.
- **The first load is small,** for a phone on a slow link: the server compresses what it sends, and `App.tsx` fetches
  `src/client/pdf/` when a PDF is opened. Elsewhere import `pdf/` only as a type. pdf.js's styles arrive with it
  and win over the page's rules of equal weight, so avoid its class names, such as `.dialog`, and its plain `:root`.
- **Relay's frame** blocks `confirm()`, forms and downloads, so the page has its own dialogs, saves from
  buttons and opens files in a new tab. Relay is plain http, so the clipboard has a fallback.
- **Relay's helper** treats each `updateContext` as the user taking over. Publish only the user's own changes.
- **Vertical Chinese** uses the device's fonts. WenQuanYi reports no vertical spacing and piles the
  characters up, so the font lists name others before the generic one.

## Not built

Look up (English definitions; Chinese with Mandarin and Cantonese), search that finds 繁體 from 简体, opening
books offline, highlights across two chapters or two PDF pages, highlights in the Text view, bundled Chinese fonts, scanned PDFs without text.
