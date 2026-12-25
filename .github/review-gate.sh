#!/usr/bin/env bash
# Turns the reviewer's JSON (in $REVIEW) into a pass or fail. Anything other than
# a clear "pass" fails, so a skipped or broken review never lets a PR through.
set -u

verdict=$(jq -r '.verdict // empty' <<<"${REVIEW:-}" 2>/dev/null)
summary=$(jq -r '.summary // empty' <<<"${REVIEW:-}" 2>/dev/null)

# When Claude itself failed, its last message says why. Only that is shown, as the
# rest of its log may hold more than a public page should.
error=$(jq -rs 'flatten | map(select(.type? == "result" and .is_error == true)) | last | .result // empty' \
  "${LOG:-/dev/null}" 2>/dev/null | head -c 300)

printf 'Claude review: %s\n\n%s\n' "${verdict:-no result}" \
  "${summary:-The review produced no result. ${error:-See the job log.}}" | tee "${REPORT:-/dev/null}"

[ "$verdict" = "pass" ]
