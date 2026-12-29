import { cache } from "react";
import NextAuth, { type Session } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { compare } from "bcryptjs";
import prisma from "./prisma";
import { getAgencyScope } from "./agencies/scope";
import { teamMayConnectReportingLogin } from "./agency-workspace/team-access";
import { activeTeamRole, isTeamRole, type TeamRole } from "./team-role";

type AgencyUserRole = "OWNER" | "STAFF";

/**
 * Email-code sign-in (6-digit code from requestClientCode). For CLIENT users
 * and AGENCY staff; team roles keep the password form for now. Exported for tests.
 */
export async function authorizeEmailCode(credentials: Partial<Record<"email" | "code", unknown>> | undefined) {
  const email = String(credentials?.email ?? "").toLowerCase();
  const code = String(credentials?.code ?? "");
  if (!email || !code) return null;

  // Dynamic import to avoid a circular dependency with the action file
  const { verifyClientCode } = await import("@/actions/client-auth");
  const result = await verifyClientCode(email, code);
  if (!("success" in result) || !result.success) return null;

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.isActive) return null;
  if (user.role === "AGENCY") {
    if (!user.agencyId || !user.agencyRole) return null;
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      image: user.image,
      role: user.role,
      agencyId: user.agencyId,
      agencyRole: user.agencyRole,
    };
  }
  if (user.role !== "CLIENT") return null;
  return { id: user.id, email: user.email, name: user.name, image: user.image, role: user.role };
}

/**
 * Sign-in by agency invite link (/join/<token>, the Join button). Claims the
 * invite once (claimAgencyInvite: open + unexpired, single use, activates the
 * user) and returns the same shape as authorizeEmailCode for AGENCY users.
 * The token is never logged. Exported for tests.
 */
export async function authorizeAgencyInvite(credentials: Partial<Record<"token", unknown>> | undefined) {
  const token = credentials?.token;
  if (typeof token !== "string" || !token || token.length > 200) return null;
  // Dynamic import, like authorizeEmailCode, to keep this module's import graph small.
  const { claimAgencyInvite } = await import("@/lib/agencies/invites");
  const claimed = await claimAgencyInvite(token);
  if (!claimed) return null;
  const user = await prisma.user.findUnique({ where: { id: claimed.userId } });
  if (!user || !user.isActive || user.role !== "AGENCY") return null;
  if (user.agencyId !== claimed.agencyId || !user.agencyRole) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    image: user.image,
    role: user.role,
    agencyId: user.agencyId,
    agencyRole: user.agencyRole,
  };
}

const nextAuth = NextAuth({
  providers: [
    Credentials({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) {
          return null;
        }

        const email = credentials.email as string;
        const password = credentials.password as string;

        const user = await prisma.user.findUnique({
          where: { email },
        });

        if (!user || !user.password) {
          return null;
        }

        // Check if user is disabled
        if (!user.isActive) {
          return null;
        }

        // Agency staff sign in by emailed code only.
        if (user.role === "AGENCY") {
          return null;
        }

        const isPasswordValid = await compare(password, user.password);

        if (!isPasswordValid) {
          return null;
        }

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          image: user.image,
          role: user.role,
        };
      },
    }),
    // Email-code sign-in for CLIENT users and AGENCY staff. Credentials are
    // {email, code}; code is verified against EmailVerificationCode.
    Credentials({
      id: "client-code",
      name: "Client code",
      credentials: {
        email: { label: "Email", type: "email" },
        code: { label: "Code", type: "text" },
      },
      authorize: authorizeEmailCode,
    }),
    // Agency invite link: credentials are {token}; the invite is claimed once.
    Credentials({
      id: "agency-invite",
      name: "Agency invite",
      credentials: { token: {} },
      authorize: authorizeAgencyInvite,
    }),
  ],
  pages: {
    signIn: "/login",
  },
  callbacks: {
    async session({ session, token }) {
      if (token.sub && session.user) {
        session.user.id = token.sub;
        session.user.role = token.role as string;
        if (token.name) session.user.name = token.name as string;
        if (token.picture !== undefined) session.user.image = token.picture as string | null;
      }
      return session;
    },
    async jwt({ token, user, trigger }) {
      if (user) {
        token.sub = user.id;
        token.role = (user as { role?: string }).role;
        // Explicitly store image so it persists in the JWT cookie
        token.picture = (user as { image?: string | null }).image ?? null;
        const agency = user as { agencyId?: string; agencyRole?: AgencyUserRole };
        if (agency.agencyId) {
          token.agencyId = agency.agencyId;
          token.agencyRole = agency.agencyRole;
        }
      }
      if (trigger === "update" && token.sub) {
        const dbUser = await prisma.user.findUnique({
          where: { id: token.sub },
          select: { name: true, image: true },
        });
        if (dbUser) {
          token.name = dbUser.name;
          token.picture = dbUser.image;
        }
      }
      return token;
    },
  },
  session: {
    strategy: "jwt",
  },
});

export const { handlers, signIn, signOut } = nextAuth;

/**
 * NextAuth's own `auth`, which also sees AGENCY and CLIENT sessions. Only
 * src/proxy.ts, agencyAuth(), clientAuth() and portalAuth() may use it;
 * everything else uses `auth()`.
 */
export const baseAuth = nextAuth.auth;

// One read while a page renders, however many times auth() is called; an action or route reads per call.
const teamRoleNow = cache(activeTeamRole);

/**
 * The session for team code: an active ADMIN, MANAGER or MEMBER. The cookie only says who is asking;
 * the user row decides, on every request, so someone who is switched off, deleted or taken off the
 * team is signed out at once, and a changed role counts at once (session.user.role is the row's).
 *
 * Returns null for AGENCY staff and CLIENT users,
 * so every existing check that relies on auth() (server actions, /api routes,
 * pages) treats them as signed out, however the request got there (spec §6.4).
 * End clients are view-only: their one page, /my-report, uses clientAuth().
 */
export async function auth(): Promise<Session | null> {
  const session = await baseAuth();
  if (!session?.user?.id || !isTeamRole(session.user.role)) return null;
  const role = await teamRoleNow(session.user.id);
  return role ? { ...session, user: { ...session.user, role } } : null;
}

/**
 * The signed-in CLIENT user, re-read from the database on every call so a
 * deactivated client loses access at once. Null unless the user is an active
 * CLIENT. Only the client surface (/my-report, /client-login) may use it;
 * never a server action or /api route (guard: src/lib/__tests__/auth-client.test.ts).
 */
export async function clientAuth(): Promise<{ userId: string } | null> {
  const session = await baseAuth();
  if (session?.user?.role !== "CLIENT" || !session.user.id) return null;
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, role: true, isActive: true },
  });
  if (!user || user.role !== "CLIENT" || !user.isActive) return null;
  return { userId: user.id };
}

/**
 * The signed-in agency user, re-read from the database on every call so a
 * removed or deactivated user loses access at once. Null unless the user is
 * an active AGENCY user with an agency.
 */
export async function agencyAuth(): Promise<{ userId: string; agencyId: string; agencyRole: AgencyUserRole } | null> {
  const session = await baseAuth();
  if (session?.user?.role !== "AGENCY" || !session.user.id) return null;
  return activeAgencyUser(session.user.id);
}

async function activeAgencyUser(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, isActive: true, agencyId: true, agencyRole: true },
  });
  if (!user || user.role !== "AGENCY" || !user.isActive || !user.agencyId || !user.agencyRole) return null;
  return { userId: user.id, agencyId: user.agencyId, agencyRole: user.agencyRole };
}

/**
 * The display name of an agency user, for "updated by" stamps. Takes the id
 * from portalAuth()/requirePortalWrite() so portal code never calls baseAuth().
 * Null when the user has no name (callers use a label, never the email).
 */
export async function agencyUserName(userId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
  return user?.name?.trim() || null;
}

/** What every portal entry point (pages, layout, actions) acts as. */
export type PortalContext =
  | { viewer: "agency"; userId: string; agencyId: string; agencyRole: AgencyUserRole; canWrite: true }
  | { viewer: "team"; userId: string; agencyId: string; teamRole: TeamRole; canWrite: boolean };

/**
 * The portal's one auth call. A real AGENCY user gets their own agency, as
 * agencyAuth() returns it (never the switcher's cookie). Otherwise an active
 * team user (ADMIN / MANAGER / MEMBER, from auth()) works in the agency picked in the sidebar switcher
 * (getAgencyScope(), which checks the agency exists). They may write only if
 * teamMayConnectReportingLogin() says so (active ADMIN or MANAGER); a MEMBER
 * is read-only (portal writes refuse through requirePortalWrite). No agency
 * picked, or anything else, is null.
 */
export async function portalAuthUncached(): Promise<PortalContext | null> {
  const me = await agencyAuth();
  if (me) return { viewer: "agency", ...me, canWrite: true };
  return teamPortalAuth();
}

/**
 * portalAuthUncached(), memoised per server request with React cache(): the layout, the page and
 * its sections call it many times per render and should share one set of reads. (Outside a React
 * server request, e.g. Jest, cache() does not memoise.)
 */
export const portalAuth: () => Promise<PortalContext | null> = cache(portalAuthUncached);

async function teamPortalAuth(): Promise<PortalContext | null> {
  const user = (await auth())?.user;
  if (!user || !isTeamRole(user.role)) return null;
  const agencyId = await getAgencyScope();
  if (!agencyId) return null;
  const canWrite = await teamMayConnectReportingLogin(user.id);
  return { viewer: "team", userId: user.id, agencyId, teamRole: user.role, canWrite };
}

/**
 * May this portal viewer still see the agency they opened a live stream in? Asked while the stream is
 * open, when there is no request (and so no cookie) any more.
 */
export async function portalViewerActive(me: PortalContext): Promise<boolean> {
  if (me.viewer === "team") return (await activeTeamRole(me.userId)) !== null;
  return (await activeAgencyUser(me.userId))?.agencyId === me.agencyId;
}
