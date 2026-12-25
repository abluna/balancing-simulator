#!/usr/bin/env bash
# Turns the reviewer's JSON (in $REVIEW) into a pass or fail. Anything other than
# a clear "pass" fails, so a skipped or broken review never lets a PR through.
set -u

verdict=$(jq -r '.verdict // empty' <<<"${REVIEW:-}" 2>/dev/null)
summary=$(jq -r '.summary // empty' <<<"${REVIEW:-}" 2>/dev/null)

printf 'Claude review: %s\n\n%s\n' "${verdict:-no result}" \
  "${summary:-The review produced no result. See the job log.}" | tee "${REPORT:-/dev/null}"

[ "$verdict" = "pass" ]
