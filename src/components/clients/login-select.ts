// The Login dropdown on a data sources card: Automatic / Client's own / Agency's /
// Platform account, plus one entry per agency reporting login when the agency has
// several (GA and Search Console), so the team picks which account is read. A
// data source already tied to a login always shows that login, whatever the service.
import type { AgencyLoginOption, DataSourceView } from "@/lib/platform/data-source-card";

export const LOGIN_VALUE_PREFIX = "login:";

export type LoginSelectOption = AgencyLoginOption & { value: string; disabled: boolean };

export function loginSelect(view: Pick<DataSourceView, "pinned" | "reportingLogin" | "agencyLogins">): {
  value: string;
  logins: LoginSelectOption[];
} {
  const tiedId = view.reportingLogin?.id ?? null;
  const listed: AgencyLoginOption[] = view.agencyLogins.length >= 2 ? [...view.agencyLogins] : [];
  if (view.reportingLogin && !listed.some((l) => l.id === tiedId)) {
    const known = view.agencyLogins.find((l) => l.id === tiedId);
    listed.push(known ?? { id: view.reportingLogin.id, email: view.reportingLogin.email ?? "(address unknown)", working: true });
  }
  return {
    value: tiedId ? `${LOGIN_VALUE_PREFIX}${tiedId}` : (view.pinned ?? ""),
    logins: listed.map((l) => ({ ...l, value: `${LOGIN_VALUE_PREFIX}${l.id}`, disabled: !l.working && l.id !== tiedId })),
  };
}

/** The reporting login id a dropdown value names, or null for a pin value. */
export function loginIdOf(value: string): string | null {
  return value.startsWith(LOGIN_VALUE_PREFIX) ? value.slice(LOGIN_VALUE_PREFIX.length) || null : null;
}
