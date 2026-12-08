import NextAuth, { type Session } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { compare } from "bcryptjs";
import { cookies } from "next/headers";
import prisma from "./prisma";
import { PREVIEW_COOKIE, verifyPreviewToken } from "./agencies/preview-token";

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
 * src/proxy.ts, agencyAuth(), clientAuth() and the portal preview may use it;
 * everything else uses `auth()`.
 */
export const baseAuth = nextAuth.auth;

/**
 * The session for team code. Returns null for AGENCY staff and CLIENT users,
 * so every existing check that relies on auth() (server actions, /api routes,
 * pages) treats them as signed out, however the request got there (spec §6.4).
 * End clients are view-only: their one page, /my-report, uses clientAuth().
 */
export async function auth(): Promise<Session | null> {
  const session = await baseAuth();
  const role = session?.user?.role;
  if (role === "AGENCY" || role === "CLIENT") return null;
  return session;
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
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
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
  | { userId: string; agencyId: string; agencyRole: AgencyUserRole; preview: false }
  | { agencyId: string; agencyRole: "OWNER"; preview: true; actorUserId: string };

/**
 * The portal's one auth call. A real AGENCY user gets their own agency, as
 * agencyAuth() returns it. Otherwise, a platform ADMIN previewing an agency
 * ("Preview as agency") gets that agency as its OWNER, read-only (portal writes
 * refuse through requirePortalWrite), and only when all hold: the session is an
 * active ADMIN in the database, the preview cookie verifies and hasn't expired,
 * and the cookie was signed for this same admin. Anything else is null.
 */
export async function portalAuth(): Promise<PortalContext | null> {
  const me = await agencyAuth();
  if (me) return { ...me, preview: false };
  return previewAuth();
}

async function previewAuth(): Promise<PortalContext | null> {
  const session = await baseAuth();
  const sessionUserId = session?.user?.id;
  if (session?.user?.role !== "ADMIN" || !sessionUserId) return null;
  const token = (await cookies()).get(PREVIEW_COOKIE)?.value;
  const preview = verifyPreviewToken(token);
  if (!preview || preview.adminUserId !== sessionUserId) return null;
  const user = await prisma.user.findUnique({ where: { id: sessionUserId }, select: { role: true, isActive: true } });
  if (!user || user.role !== "ADMIN" || !user.isActive) return null;
  const agency = await prisma.agency.findUnique({ where: { id: preview.agencyId }, select: { id: true } });
  if (!agency) return null;
  return { agencyId: agency.id, agencyRole: "OWNER", preview: true, actorUserId: sessionUserId };
}
