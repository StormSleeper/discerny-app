# Dismissed
<!-- One line per feed key of a Proposal the user dismissed, kept until its feed can no longer read
     the message again: `- <feed key> {feed: <feed name>; received-datetime: YYYY-MM-DD HH:MM;
     dismissed-date: YYYY-MM-DD; reason: not actionable}`, local time in `timezone`.
     A line from a horizon feed has `event-date: YYYY-MM-DD` in place of `received-datetime`.
     Parse the braces from the final " {".
     tools/discern.mjs removes a line on commit once its feed has moved past it. -->
