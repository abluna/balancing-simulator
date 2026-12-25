#!/usr/bin/env bash
# Turns the reviewer's JSON (in $REVIEW) into a pass or fail. Anything other than
# a clear "pass" fails, so a skipped or broken review never lets a PR through.
# $LOG is Claude's own log; $REPORT is the file to post on the pull request.
set -u

verdict=$(jq -r '.verdict // empty' <<<"${REVIEW:-}" 2>/dev/null)
summary=$(jq -r '.summary // empty' <<<"${REVIEW:-}" 2>/dev/null)

if [ -z "$summary" ]; then
  # When Claude itself failed, its last message says why. Nothing else in its log is
  # shown, as that may hold more than a public page should.
  error=$(jq -rs 'flatten | map(select(.type? == "result")) | last
    | select(.is_error == true or ((.subtype // "success") != "success"))
    | [.result, (.errors // [] | map(tostring) | join("; ")), .subtype]
    | map(select(. != null and . != "")) | first // empty' \
    "${LOG:-/dev/null}" 2>/dev/null | head -c 300)

  # The message can name an account, so the pull request gets only the kind of failure.
  # The job log gets the message, where GitHub masks saved secrets.
  shopt -s nocasematch
  case "$error" in
    '') reason='' ;;
    *401* | *403* | *authenticat* | *'api key'*) reason='Claude could not sign in: check the saved token or key.' ;;
    *limit* | *429* | *credit*) reason='Claude reached a usage limit.' ;;
    *max_turns* | *'maximum number of turns'*) reason='Claude ran out of turns.' ;;
    *) reason='Claude stopped with an error.' ;;
  esac
  shopt -u nocasematch
  summary="The review produced no result. ${reason:+$reason }See the job log."
  [ -n "$error" ] && printf 'Claude error: %s\n\n' "$error"
fi

printf 'Claude review: %s\n\n%s\n' "${verdict:-no result}" "$summary" | tee "${REPORT:-/dev/null}"

[ "$verdict" = "pass" ]
