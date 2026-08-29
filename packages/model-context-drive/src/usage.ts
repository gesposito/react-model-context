/** What `mcd --help` prints, and the reminder attached to a usage error. */
export const USAGE = `mcd - drive a page's WebMCP tools from outside the tab

Usage:
  mcd list <url>                    list the tools the page registers
  mcd call <url> <tool> [json]      call one tool and print its result
  mcd watch <url>                   stream tool events until interrupted
  mcd run <url> <steps.json>        run a steps script

Options:
  --chrome <path>   Chrome for Testing binary (default: $CHROME_PATH)
  --as <actor>      add "as": <actor> to a call whose schema declares it
  --headful         show the browser window instead of running headless
  --timeout <ms>    navigation timeout, default 60000
  --help            print this

The browser has to speak WebMCP: Chrome for Testing 151+ launched with
--enable-features=WebMCP, which is what mcd passes.

Output: the transcript as JSON on stdout, progress on stderr. Exit 0 when the
drive is ok, 1 when a step failed, 2 when the browser could not be reached.`;
