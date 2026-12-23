#!/bin/bash
# OmAIbar probe. Prints one JSON object:
#   now       - epoch seconds
#   activity  - { agentId: epochSeconds } newest session-file write per agent
#               within the last N minutes (argument 1, default 60)
#   records   - a compact copy of each record omarchy-agent-usage-update keeps
#               in ~/.local/state/omarchy/agents/usage/
# Read-only: it lists file times and reads the agents panel's own records.
set -u

minutes=${1:-60}
[[ $minutes =~ ^[0-9]{1,4}$ ]] || minutes=60

state=${XDG_STATE_HOME:-$HOME/.local/state}
data=${XDG_DATA_HOME:-$HOME/.local/share}
usage="$state/omarchy/agents/usage"

# agent id | directory | find depth. Missing directories are skipped.
sources=(
  "claude|$HOME/.claude/projects|3"
  "codex|${CODEX_HOME:-$HOME/.codex}/sessions|5"
  "opencode|$data/opencode/log|1"
  "agy|$HOME/.gemini/tmp|4"
  "agy|$HOME/.gemini/antigravity|4"
  "qwen|$HOME/.qwen/tmp|4"
  "kimi|$HOME/.kimi/sessions|4"
  "copilot|$HOME/.copilot/session-state|3"
  "cursor|$HOME/.cursor/chats|4"
  "grok|$HOME/.grok/sessions|4"
  "hermes|$HOME/.hermes/sessions|4"
  "vibe|$HOME/.vibe/logs|4"
)

activity=$(
  for source in "${sources[@]}"; do
    IFS='|' read -r id dir depth <<<"$source"
    [[ -d $dir ]] || continue
    newest=$(find "$dir" -maxdepth "$depth" -type f -mmin "-$minutes" -printf '%T@\n' 2>/dev/null | sort -n | tail -n 1)
    [[ -n $newest ]] && printf '%s %s\n' "$id" "${newest%.*}"
  done | jq -Rn '[inputs | split(" ") | select(length == 2) | {key: .[0], value: (.[1] | tonumber)}]
                 | group_by(.key) | map(max_by(.value)) | from_entries'
)
[[ -n $activity ]] || activity='{}'

records=$(
  shopt -s nullglob
  for file in "$usage"/*.json; do
    jq -c 'select(type == "object" and (.id | type) == "string")
           | {id, name, tierLabel, limits: ((.limits // []) | if type == "array" then .[:12] else [] end),
              limitsFetchedAt, limitsStale, todayTotalTokens, todayPrompts, updatedAt,
              recentDays: ((.recentDays // []) | if type == "array" then .[-31:] else [] end)}' "$file" 2>/dev/null
  done | jq -s '.[:64]'
)
[[ -n $records ]] || records='[]'

jq -cn --argjson now "$(date +%s)" --argjson activity "$activity" --argjson records "$records" \
  '{now: $now, activity: $activity, records: $records}'
