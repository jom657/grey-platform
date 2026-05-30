import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { checkInboxApiToken } from "@/lib/email-tasks/auth";

const GENERIC_DOMAINS = new Set([
  "gmail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "icloud.com",
  "live.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
]);

function extractDomain(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return null;
  // Handle URLs
  try {
    const u = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
    const host = u.hostname.replace(/^www\./, "");
    return host || null;
  } catch {
    // Maybe an email
    const at = trimmed.indexOf("@");
    if (at > 0 && at < trimmed.length - 1) return trimmed.slice(at + 1);
    return null;
  }
}

function nonGeneric(domain: string | null): domain is string {
  return !!domain && !GENERIC_DOMAINS.has(domain);
}

interface InboxProjectDto {
  id: string;
  name: string;
  domains: string[];
  clientUserEmails: string[];
  websiteUrl: string | null;
  primaryContactName: string | null;
}

// Simple in-process cache — Next route handlers reuse the module so this
// survives across calls within a single server instance. 5-min TTL.
let cache: { at: number; payload: InboxProjectDto[] } | null = null;
const TTL_MS = 5 * 60 * 1000;

export async function GET(req: Request): Promise<Response> {
  const auth = checkInboxApiToken(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.reason }, { status: auth.status });
  }

  const now = Date.now();
  if (cache && now - cache.at < TTL_MS) {
    return NextResponse.json(cache.payload);
  }

  const projects = await prisma.project.findMany({
    where: { status: { notIn: ["COMPLETED", "CANCELED"] } },
    select: {
      id: true,
      name: true,
      clientUsers: { select: { name: true, email: true } },
      clientLinks: {
        select: {
          client: {
            select: {
              websiteUrl: true,
              contactEmail: true,
              ccEmails: true,
            },
          },
        },
      },
    },
  });

  const payload: InboxProjectDto[] = projects.map((p) => {
    const domains = new Set<string>();
    const websites = new Set<string>();

    for (const link of p.clientLinks) {
      const c = link.client;
      if (!c) continue;
      const fromWebsite = extractDomain(c.websiteUrl);
      if (nonGeneric(fromWebsite)) {
        domains.add(fromWebsite);
        if (c.websiteUrl) websites.add(c.websiteUrl);
      }
      const fromContact = extractDomain(c.contactEmail);
      if (nonGeneric(fromContact)) domains.add(fromContact);
      for (const cc of c.ccEmails ?? []) {
        const d = extractDomain(cc);
        if (nonGeneric(d)) domains.add(d);
      }
    }

    const clientUserEmails = p.clientUsers
      .map((u) => u.email?.toLowerCase())
      .filter((e): e is string => !!e);

    return {
      id: p.id,
      name: p.name,
      domains: Array.from(domains),
      clientUserEmails,
      websiteUrl: Array.from(websites)[0] ?? null,
      primaryContactName: p.clientUsers[0]?.name ?? null,
    };
  });

  cache = { at: now, payload };
  return NextResponse.json(payload);
}
