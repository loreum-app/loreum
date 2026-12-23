/**
 * Whether the Team plan, the only plan with Authors/GMs besides the owner,
 * is available. Until it is, no account can add an Author/GM by invite or
 * role change, whether or not billing is on; existing Authors/GMs stay.
 * Turning Team on is this one change.
 */
export const TEAM_PLAN_AVAILABLE = false;
