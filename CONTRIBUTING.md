# Contributing

## Translating

OmAIbar follows the language set in Omarchy. To add one:

1. Copy `i18n/en.json` to `i18n/<code>.json`, using Omarchy's code for the
   language, such as `da` or `pt-BR`. They're listed in
   `/usr/share/omarchy/default/i18n/locales.json`.
2. Translate the values and leave the keys alone. Keep every `%1`, `%2` and
   `%3`; you can reorder them to suit the language. A `%` right after one is a
   percent sign.
3. Leave out anything you're unsure of. Missing strings fall back to English.
4. Run `node tests/i18n.test.mjs`, then open a pull request.

Keep strings short: the card is narrow, so `card.show`, the `display.*` labels
and `card.onPace` need to be about as long as the English.

## Changing the code

- `BarWidget.qml`: the meters and card, one per monitor
- `Store.qml`: what they all share: probing, refreshing and saved state
- `Pace.js`: the logic: limits, pace, history, charts and colors
- `probe.sh`: finds recently used agents and reads Omarchy's usage records

Before a pull request:

```bash
node tests/pace.test.mjs
node tests/i18n.test.mjs
omarchy plugin validate .
```

The shell can keep an old copy of the widget after an edit. If a change doesn't
show up, run `omarchy-restart-shell`.
