# Relay reader

An ebook reader for one person that runs as a Relay app. The library is kept on the home server and
read on any device; the page, bookmarks, highlights and notes stay in step.

- **Books:** EPUB, MOBI, AZW3 and TXT, with text size, typeface, spacing, margins, four themes, pages
  or scrolling. A page turn slides, or decodes: the words break into pixels and settle as the next ones. Chinese books can run downwards and change between 繁體 and 简体.
- **PDFs:** whole page, full width, or one column at a time in reading order. A figure can be boxed,
  marked and copied. A prepared PDF (below) also has a Text view, for a phone: "Read as" in the View panel, kept for each
  device. It reads like an ebook, with real formulas, figures to tap for a closer look, and wide tables that scroll sideways.
  A "?" stands where a number may be misread or a small picture was left out, and shows the printed part. The reading place is the same in both views. Text
  cannot be highlighted there yet.
- **Notes:** highlights in four colours with notes, over several pages of a chapter if you like, and a notebook across all
  books that exports to Markdown.
- **Relay's agent:** ask about what you read. To find words it searches the open book, then the library, then
  the web; it turns to a passage, lights it up and explains it. Your own page is kept, and an explanation
  can be saved as a note. It can also look at a PDF page, for a figure or to check an equation.
- **Engineering books:** a PDF can be prepared: the server reads its text, tables and equations from the pages. That
  gives it the Text view, marks it "PDF · Text" in the library, and Relay then answers a question from the passages
  that fit it best, with their pages. Numbers that may have been misread are marked, and listed for you to check. From
  2 to 7 o'clock at night, its own time, the server prepares by itself every PDF that is not prepared yet, except
  scans. If two fail one after the other, it stops for that night, since the fault may be the computer's, and later
  tries those two once more, after the others. To have a book sooner, or to try again one that failed, choose "Prepare
  for Relay" in its menu; it comes next.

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
| `READER_TOOLS_DIR` | none | The tools that prepare a PDF for Relay (below). Without them the library offers no such thing, and nothing runs at night |
| `READER_HOSTS` | none | Other host names the reader is reached by, separated by commas |
| `RELAY_ALLOWED_ORIGINS` | Relay on this computer | Relay addresses allowed to show the reader |

Preparing a PDF needs an NVIDIA graphics card and about 6 GB of its memory. The tools folder holds three things:
`marker/`, a Python environment with [Marker](https://github.com/datalab-to/marker) (`marker-pdf` 2.2.1); `llama/`,
llama.cpp with CUDA, such as conda-forge's `llama.cpp`; and `hf/`, where Marker puts its model at the first run.
Marker's model is free for personal use; read its licence for any other.

Preparing also takes up to 6 GB of the computer's own memory. When systemd runs the reader, set `MemoryMax=7G`,
`MemorySwapMax=0` and `OOMPolicy=continue`, so that running out of memory stops the book and not the reader.

The Ask button beside selected text needs a Relay whose app helper has `ask()`. With an older Relay the
button says to ask in the chat.

## Check

```sh
npm run check          # types
npm test               # import, saving, search, Relay's operations, PDF columns, the Text view's places
npm run test:browser   # the real page in Chromium (Playwright's, already installed)
```

Once in each clone, `git config core.hooksPath tools/hooks` turns on the check of import boundaries before a
commit (Python 3). `python3 tools/check_structure.py` runs it by hand.
