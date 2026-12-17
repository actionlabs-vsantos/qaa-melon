// Checks of the E2E journeys that are expected to fail because of a bug already known. A check tagged with one of these
// keys is reported as "Known bug" (not as a new failure) when it fails, and with "did not reproduce, fixed?" when it passes.
// Jira keys are open bugs of the STS board (GET /api/jira/bugs, 2026-11-22). DEV-* are Dev findings the automation
// documented that have no Jira ticket (yet): the tester decides whether to file them.
// Not bugs (tester 2026-11-25), so no longer tagged: audit entries show the actor id; redemptions and amendments need
// the 1st-level approval only; a posted redemption issues no new certificate (accepted for now, to be confirmed); Stockholdings per Stock Certificate
// lists every certificate, retired ones too (it is not a consolidated view; STS-307 no longer checked).
// When a bug is fixed and its check passes for a few runs, remove the tag from the check (and the line here).

export const KNOWN_ISSUES = {
  'STS-284': 'Uploaded transaction documents show placeholder file names and cannot be opened in Review transaction',
  'STS-308': 'Replacement source list hides a certificate whose number is also used by another stock type',
  'STS-309': 'Transfer Report is not renamed "Stock Transfer Report"',
  'STS-310': 'Transfer Report has no Transfer Reason column',
  'STS-324': 'Amendment Report "Generated" date/time is UTC, not Philippine time',
  'STS-328': '"View audit log" is missing from the replacement Transaction detail pop-up',
  'STS-330': 'Stock Certificate History shows the transfer date in UTC (can show the previous day)',
  'STS-332': 'Stock Certificate History: "Open R-n" / "View audit log" on a replaced certificate do nothing',
  'DEV-UNDO-TOTALS': 'Dev finding (2026-10-29, not filed): an approved undo / correction does not reverse the issued shares of the share record',
  'DEV-AVAILABLE-NEGATIVE': 'Dev finding (2026-10-28): availableAuthorizedShares is not authorized minus issued after posting',
  'DEV-RETURN-AS-REJECT': 'Dev finding (2026-11-24, confirmed by the tester, not filed yet): Return works like Reject: a returned transaction cannot be corrected (no Edit) or resubmitted (no Submit for approval) under the same reference',
} as const;

export type KnownIssue = keyof typeof KNOWN_ISSUES;
export const knownIssueText = (key: string) => (KNOWN_ISSUES as Record<string, string>)[key] ?? '';
