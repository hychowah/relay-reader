# Relay reader

An ebook reader for one person that runs as a Relay app. The library is kept on the home server and
read on any device; the page, bookmarks, highlights and notes stay in step.

- **Books:** EPUB, MOBI, AZW3 and TXT, with text size, typeface, spacing, margins, four themes, pages
  or scrolling. A page turn slides, or decodes: the words break into pixels and settle as the next ones. Chinese books can run downwards and change between 繁體 and 简体.
- **PDFs:** whole page, full width, or one column at a time in reading order. A figure can be boxed,
  marked and copied.
- **Notes:** highlights in four colours with notes, over several pages of a chapter if you like, and a notebook across all
  books that exports to Markdown.
- **Relay's agent:** ask about what you read. It searches the open book, then the library, then the
  web; it turns to a passage, lights it up and explains it. Your own page is kept, and an explanation
  can be saved as a note. It can also look at a PDF page, for a figure or to check an equation.

Copy-protected books cannot be opened.

## Run

Node 24 or later.

```sh
npm ci --ignore-scripts
npm start        # builds the page, then serves http://127.0.0.1:3267
```

| Variable | Default | Use |
| --- | --- | --- |
| `PORT`, `HOST` | `3267`, `127.0.0.1` | Where the server listens |
| `READER_DATA_DIR` | `~/.local/share/relay-reader` | The library: back up this folder |
| `READER_HOSTS` | none | Other host names the reader is reached by, separated by commas |
| `RELAY_ALLOWED_ORIGINS` | Relay on this computer | Relay addresses allowed to show the reader |

The Ask button beside selected text needs a Relay whose app helper has `ask()`. With an older Relay the
button says to ask in the chat.

## Check

```sh
npm run check          # types
npm test               # import, saving, search, Relay's operations, PDF columns
npm run test:browser   # the real page in Chromium (Playwright's, already installed)
```

Once in each clone, `git config core.hooksPath tools/hooks` turns on the check of import boundaries before a
commit (Python 3). `python3 tools/check_structure.py` runs it by hand.
