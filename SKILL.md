---
name: block-preview
description: Screenshot every block or section of a website at 1920, 1400, 1024, 768, 480 and 320px and build one local page to compare them, then check the shots by eye and fix responsive and contrast faults. Use when asked for a block preview page, block screenshots, "show me every block at every width", a responsive check across a site, "make sure the responsive styling is good", or a visual QA pass before handover. Works on any URL; for WordPress it can also render private example or master pages on a local install.
---

# Block preview

One command photographs every block at six widths and writes `index.html` (side by side or one width at a time, jump menu,
click to enlarge) plus contact sheets for a quick look through. The automated flags only catch overflow and missing
pictures, so the by-eye pass is where most faults are found. Do not skip it.

## 1. Choose the pages

Pick pages that between them show every block and option. Private "master" or style-guide pages are ideal.

## 2. Write a config

Put it in a folder that is not part of what gets deployed (for example `<project>/_dev/blocks/config.json`).

Any site:

```json
{
  "out": ".",
  "pages": [
    { "name": "Home", "url": "http://localhost/site/" },
    { "name": "Contact", "url": "http://localhost/site/contact/" }
  ]
}
```

Local WordPress, including private pages (`out` must be inside the WordPress folder):

```json
{
  "out": ".",
  "wordpress": { "root": "../..", "ids": [12, 34] }
}
```

Optional keys:

| Key | Use |
| --- | --- |
| `selector` | What counts as a block. Default: `[data-qa]`, else elements with a `block-*` or `wp-block-*` class, else `main > *` |
| `widths` | Default `[1920, 1400, 1024, 768, 480, 320]` |
| `block` | URL patterns not to load, e.g. `["*feedback*"]` to keep review toolbars out of the shots |
| `labelBlock` | A block whose heading labels the blocks after it (an editor's note block) |
| `title` | Heading of the page |
| `browser` | Path to Chrome or Edge if it is not found |
| `wordpress.php` | PHP command as a list, e.g. `["E:/MAMP/bin/php/php8.0.1/php.exe", "-c", "E:/MAMP/conf/php8.0.1/php.ini"]` |

## 3. Run

```
node <skill folder>/scripts/blockshots.mjs path/to/config.json
```

Needs Node 22+ and Chrome or Edge. A few minutes for a hundred or so blocks. Run it in the background if it may pass two
minutes.

## 4. Check by eye

Read the PNGs in `<out>/sheets/` for at least 320, 768, 1024 and 1400. Look for:

- text or buttons that vanish into their background, especially on dark sections and on white cards inside dark sections
- the top or bottom of text cut off in fixed-height or aspect-ratio cards at narrow widths
- label and value rows that spread apart, and centred text that should be left aligned when it wraps
- tables or carousels running past the edge, headings and notes breaking awkwardly
- empty boxes, missing pictures, overlays or toolbars that are not part of the site

Confirm anything odd in a real browser before changing code. Headless shots can miss a picture or catch an animation part
way, and a page that repeats the same form twice may only initialise one.

## 5. Fix and report

Fix at the source (the shared rule, not the one example), run again, and give the user the page address. Say which widths
you looked at yourself, which faults you fixed, what is left, and that these are headless desktop-browser shots rather than
real phones.

## Limits

- Pages behind a login or HTTP password are not signed in to. Use a local copy.
- The WordPress option renders as an administrator, refuses non-local sites, and its output holds private content: never
  upload the output folder.
