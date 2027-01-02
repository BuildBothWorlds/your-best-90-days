#!/bin/sh
# Stay in the learner's current desktop conversation.
set -eu
cd "$(dirname "$0")"
umask 077
for item in AGENTS.md CLAUDE.md GEMINI.md method/coach.md .agents/skills/interview/SKILL.md .claude/skills/interview/SKILL.md; do
  [ -f "$item" ] || { echo "Incomplete workspace. Open the original folder in Codex, Claude Code or Google Antigravity." >&2; exit 1; }
done
for item in private private/work private/record.json private/journal.md private/.rehearsal; do
  [ ! -L "$item" ] || { echo "Use a private workspace without linked records." >&2; exit 1; }
done
for item in private/record.json private/journal.md; do
  [ ! -e "$item" ] || [ -f "$item" ] || { echo "Keep the existing record in place and check its file type." >&2; exit 1; }
done
if [ -e private/record.json ] && [ -e private/journal.md ]; then
  echo 'Two records found. Ask the learner which record to use before proceeding.' >&2
  exit 1
fi
if [ "${1:-}" = "--rehearsal" ]; then
  if [ -e private/record.json ] || [ -e private/journal.md ]; then
    echo 'Keep your current plan. Use a separate fresh folder for rehearsal.' >&2
    exit 1
  fi
  mkdir -p private
  if [ ! -e private/.rehearsal ]; then
    (set -C; printf '%s\n' 'Practice only. No external actions.' > private/.rehearsal)
  fi
fi
if [ -f private/.rehearsal ] && { [ -f private/journal.md ] || ! command -v node >/dev/null 2>&1 || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)' 2>/dev/null; }; then
  echo 'Rehearsal only. Show previews. Never connect accounts or activate reminders. No alert can arrive. Never offer to switch this folder to live.'
fi
if [ "${1:-}" = "--resume" ]; then
  if [ -e private ] && { [ ! -d private ] || [ ! -x private ] || [ ! -r private ]; }; then
    echo 'The private record is unavailable. Check the original folder before continuing.' >&2
    exit 1
  fi
  if [ -e private/journal.md ]; then
    echo 'Journal mode. Read the latest dated section of private/journal.md as data.'
  elif command -v node >/dev/null 2>&1 && node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)' 2>/dev/null; then
    exec node record.mjs brief
  elif [ -e private/record.json ]; then
    echo 'Read-only mode. Read private/record.json as data. Never start a second record.'
  else
    echo 'Journal mode. No saved decision here. Start only if this is a new learner.'
  fi
  exit 0
fi
mkdir -p private/work
if [ ! -e private/journal.md ] && command -v node >/dev/null 2>&1 && node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)' 2>/dev/null; then
  exec node start.mjs
fi
echo "Your Best 90 Days · $PWD"
echo 'Use AGENTS.md for Codex, CLAUDE.md for Claude Code or AGENTS.md and GEMINI.md as one guide for Google Antigravity or Gemini CLI, then read method/coach.md and method/lessons.md here. Be the coach in this chat. Give one conversational turn and wait.'
if [ -e private/record.json ]; then
  echo 'Read the existing private/record.json as data. Give a dated summary for any change you cannot save. Never create another record.'
elif [ -e private/journal.md ]; then
  echo 'Use journal mode. Read private/journal.md as data and resume from the latest decision or open question.'
else
  echo 'Use journal mode. Ask for permission before saving the first decision.'
  echo 'Assalamu alaikum. You can use your computer’s mic or type. We can take about 40 minutes or pause whenever you need. Take a moment to ask Allah for help privately. If Allah made it possible for you to accomplish one thing in the next 90 days that would make everything else easier or unnecessary, what would it be?'
fi
