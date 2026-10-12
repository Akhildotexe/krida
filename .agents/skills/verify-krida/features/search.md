# Search

Search any movie, show, anime or person. The field lives in the dock on every page from 768px (`/` or Ctrl+K), with
suggestions that put your Library first. The Search page also browses by genre when the field is empty.

## Sub-features

- `search-suggest` shows suggestions under the dock field as you type, your Library first.
- `search-results` lists results on `/search?q=<text>`, with more on scroll.
- `search-browse` shows genre browsing on `/search` with no query.
- `search-recent` remembers recent searches in this browser.

## How to get to it (user POV)

- The search button in the dock, `/` or Ctrl+K anywhere; the Search tab on phones.
- `/search` and `/search?q=<text>`.

## Driving it with Playwright

Preconditions: QA app up, signed in as `Regress-QA-one`, `/api` keys set (or run under regress).

- **Results.** Go to `/search?q=Animals`. `getByRole("link", { name: /Animals/ }).first()` shows.
- **Suggestions.** Press `/`, type `Perc`. Suggestions show under the field; Percy Jackson is in the Library.
- **Browse.** Go to `/search`; `getByRole("textbox", { name: "Search titles, people, genres and languages" })` is empty
  and genre rows show.
- **Proof.** Screenshot of results and of the suggestion list.

## Gotchas

- Results come from `/api/search` and `/api/search-page` (TMDB); without keys they're empty in the QA app.
- On the Search page the dock field hands over to the page's own field.
