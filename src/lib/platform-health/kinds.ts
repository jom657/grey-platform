// Problem kinds that are setup still to finish, not something that broke (Health redesign
// 2026-12-09): client email that isn't set up yet. Still tracked by reconcile (the row resolves
// itself once it's set up), but never listed, counted or alerted as a problem. The Health page
// shows it under Setup to finish, from the agency's client email state.
export const SETUP_KINDS: readonly string[] = ["CLIENT_EMAIL_OFF"];
