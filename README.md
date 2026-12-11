# block-preview

See every block of a website at 1920, 1400, 1024, 768, 480 and 320px on one page, to check responsive styling quickly.

It is a [Claude Code](https://claude.com/claude-code) skill, and the script also runs on its own.

## What you get

- `index.html`: every block, side by side or one width at a time, with a jump menu and click-to-enlarge
- `sheets/`: contact sheets (30 shots per image) for a fast look through
- flags for blocks that stick out of the screen, text wider than its box and missing pictures

The flags do not catch poor contrast or cut-off text, so look through the shots as well.

## You need

- Node 22 or newer
- Google Chrome or Microsoft Edge
- For the WordPress option only: PHP on the command line and a local install

No npm packages.

## Install as a Claude Code skill

```
git clone https://github.com/Tebbott/block-preview.git ~/.claude/skills/block-preview
```

Then ask Claude something like "make a block preview of this site".

## Run it yourself

Create `config.json`:

```json
{
  "out": "block-preview-output",
  "pages": [{ "name": "Home", "url": "https://example.com/" }]
}
```

```
node ~/.claude/skills/block-preview/scripts/blockshots.mjs config.json
```

Open `block-preview-output/index.html`. All settings, including rendering private WordPress pages, are in
[SKILL.md](SKILL.md).

## Take care

The WordPress option renders pages as an administrator. It refuses to run on a non-local site, and you should never upload
its output folder.
