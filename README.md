# OmAIbar

See how much AI usage you have left, and whether you're burning through it too
fast, in the [Omarchy](https://omarchy.org) bar.

![Three agents' meters in the bar](docs/bar.png)

OmAIbar shows up when you use an AI agent and hides an hour after you stop.
Hover it for charts of your usage and where your current pace ends up.

![Cards for Claude, Codex and Cursor](docs/cards.png)

*(Screenshots use made-up numbers.)*

## Install

```bash
omarchy plugin add https://github.com/MitchSmoot/omaibar --enable
```

It needs Omarchy 4 with its Agents usage tracking, which is where the numbers
come from. It was built on 4.0.0.alpha. Update it with
`omarchy plugin update mitchsmoot.omaibar`, and remove it with
`omarchy plugin remove mitchsmoot.omaibar`.

To move it: `omarchy bar put mitchsmoot.omaibar --after omarchy.keyboard-layout`,
or `omarchy bar move`.

**Dragged it off the bar?** That takes it out of your layout but doesn't
uninstall it, and your history and choices are kept. Put it back with:

```bash
omarchy bar put mitchsmoot.omaibar --section right
```

## Reading it

**In the bar**, each agent gets its logo and up to two meters of what's left:

| agent | top (left on a vertical bar) | bottom (right) |
|---|---|---|
| with a session limit, like Claude | the week or month | the session |
| Cursor | Auto models | models you select |
| others | the week or month | none |

**Color is pace, not level.** Green means you're using it at half the even
rate or less, yellow that you'd run out right as it resets, and red 1.5 times
that rate or more, with a smooth gradient in between.

**In the card**, each limit has:

- a meter of what's left, with a tick marked *on pace*: where an even pace
  would have you by now. Fill past the tick is good
- a chart of usage per 20 minutes for a session, or per day for a week or
  month. The dashed line is the even rate
- where this pace ends up: how much you'd use by the reset, or when you'd run
  out

Point at a bar or a meter for its numbers. Faded bars are estimates of usage
from before OmAIbar was watching.

**Hover** opens the card and moving away closes it. **Click** pins it until you
click elsewhere; while it's pinned, click another agent to switch to it.

**Show**, at the bottom of the card, picks which agents are in the bar:

- **Recent**: every agent used in the last hour (the default)
- **Last used**: only the latest of those
- **All**: every agent with limits, always

## Privacy

- To tell which agents are in use, it looks at when their session files last
  changed. It doesn't open them, so it never sees your conversations.
- Usage numbers come from the records Omarchy's Agents panel keeps on your
  machine. OmAIbar's own history stays in
  `~/.local/state/omarchy/omaibar.json`.
- It makes no network requests itself. While an agent is in use, it asks
  Omarchy's `omarchy-agent-usage-update` to refresh that agent's limits, which
  contacts the provider, at most every 5 minutes. Set `refreshWhileActive` to
  `false` to turn that off.

## Settings

`omarchy bar set mitchsmoot.omaibar <key> <value>`

| key | default | |
|---|---|---|
| `display` | `recent` | `recent`, `last` or `all`, until you pick one in the card |
| `activeMinutes` | 60 | how long after the last use an agent counts as recent |
| `refreshWhileActive` | true | refresh limits while an agent is in use |
| `refreshWhileActiveSec` | 300 | how often, at most (120 or more) |
| `showMark` | true | the agent's logo beside its meters |

Colors, fonts and transparency follow your theme and bar.

## Contributing

Translations, bug reports and fixes are welcome. See
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 Mitch Smoot
