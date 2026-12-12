# Wikipedia Featured Articles and Pictures JSON Mirror

Generates and publishes compact JSON snapshots of Wikipedia’s featured articles and local front-page selections, updated every 6 hours and served via GitHub Pages.

## Overview

- Data source: `tfa` from `https://api.wikimedia.org/feed/v1/wikipedia/{language}/featured/{yyyy}/{mm}/{dd}`
- Time basis: “Today” is computed in UTC+12. If `tfa` is unavailable for that date, the script walks backwards day-by-day until an available `tfa` is found (up to 60 days).
- Update cadence: Every 6 hours via GitHub Actions.
- Featured article output: One JSON per language in `dist/`, published to GitHub Pages.

## Supported Languages

`bn, de, el, en, he, hu, ja, sd, sv, ur, vi, zh`

Based on [Wikimedia API Language Support](https://api.wikimedia.org/wiki/Feed_API/Language_support).

Each language is published as `/<repo>/{lang}.json` once deployed.

## JSON Schema

Each file contains the following fields:

- `timestamp`: ISO timestamp string of the date retrieved
- `title`: Fallback in this order: `tfa.titles.display` → `tfa.titles.normalized` → `tfa.title`
- `description`: From `tfa.description` (or `null`)
- `extract`: From `tfa.extract` (or `null`)
- `extract_html`: From `tfa.extract_html` (or `null`)

If no `tfa` can be found within the lookback window, a JSON with all fields `null` is emitted for that language.

## Featured picture snapshots

- English: [Today’s featured picture — en_potd.json](https://blueset.github.io/wikipedia-featured/en_potd.json)
- Chinese: [每日图片 — zh_potd.json](https://blueset.github.io/wikipedia-featured/zh_potd.json)
- Japanese: [今日の一枚 — ja_potd.json](https://blueset.github.io/wikipedia-featured/ja_potd.json)

Each snapshot reflects the picture section displayed on that edition’s main page, **not** the Commons picture of the day. The collector reads the section via the MediaWiki Action API and looks up the selected files using [imageinfo](https://www.mediawiki.org/wiki/API:Imageinfo). Images are linked, not downloaded or archived.

The envelope contains `language`, `source_url`, `retrieved_at` (UTC collection time, not the picture’s publication date), and `images` in display order. Most days there is one image. Each entry contains:

| Fields | Meaning |
| --- | --- |
| `file_title`, `file_page_url` | File identity and its Wikimedia description/rights page. |
| `original`, `thumbnail` | Direct media `url`, `width`, and `height`. The original also has `mime`. The thumbnail is requested at 1280 px; use the actual returned dimensions. |
| `alt`, `caption`, `caption_html`, `description` | Alt text, the **local editorial caption** in plain text and HTML, and the separate file description (which may be in a fallback language). |
| `display_credit`, `artist`, `credit`, `attribution` | Editorial credit line, file creator, file source/credit, and explicit attribution. Each also has an `_html` field for retaining links. |
| `license` | For example, `{"name":"CC BY 4.0","url":"https://creativecommons.org/licenses/by/4.0/"}`. If only a name or URL is supplied, the other is `null`. |

Unavailable optional fields are `null`. In particular, `license: null` means **unknown**, not permission to reuse: follow `file_page_url` to check the terms. If an edition cannot be collected, its file contains `language`, `source_url`, `retrieved_at`, and `error` instead of `images`; the other editions are still collected.

## Live URLs (after first deployment)

- Index: `https://blueset.github.io/wikipedia-featured/`
- Language JSON: `https://blueset.github.io/wikipedia-featured/<lang>.json` (e.g., `/en.json`, `/de.json`)

The index page lists links to all supported language files.

## Local Development

Requirements: Node.js 20+

```
npm install
npm run build
```

- Outputs to `dist/`:
  - `dist/index.html`
  - `dist/<lang>.json` for each language
  - `dist/{en,zh,ja}_potd.json` for the three featured-picture feeds

## Extending

- Add languages: Edit `LANGUAGES` in `scripts/fetch.js`.
- Change schedule: Update the cron in `.github/workflows/fetch-and-deploy.yml`.
- Output shape: Adjust field selection/ordering in `scripts/fetch.js`.

## Disclaimer

This project consumes the Wikimedia API. Respect their terms of use and rate limits. Data and availability depend on the upstream API.
