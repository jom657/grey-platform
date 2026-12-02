/**
 * @jest-environment node
 */
import type { gmail_v1 } from "googleapis";
import {
  parseThread,
  replyAllRecipients,
  replySubject,
  buildReplyRaw,
  type ThreadMessage,
} from "@/lib/email-replies/gmail";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");

function apiMessage(
  id: string,
  headers: Record<string, string>,
  body: { text?: string; html?: string },
  internalDate: string
): gmail_v1.Schema$Message {
  const parts: gmail_v1.Schema$MessagePart[] = [];
  if (body.text) parts.push({ mimeType: "text/plain", body: { data: b64(body.text) } });
  if (body.html) parts.push({ mimeType: "text/html", body: { data: b64(body.html) } });
  return {
    id,
    internalDate,
    payload: {
      mimeType: "multipart/alternative",
      headers: Object.entries(headers).map(([name, value]) => ({ name, value })),
      parts,
    },
  };
}

const msg = (over: Partial<ThreadMessage>): ThreadMessage => ({
  id: "m",
  rfcMessageId: "<m@x>",
  from: "Client <c@client.com>",
  fromEmail: "c@client.com",
  to: ["info@magnetmarketingseo.com"],
  cc: [],
  subject: "Site",
  date: new Date("2026-10-01T10:00:00Z"),
  text: "hi",
  ...over,
});

beforeEach(() => {
  process.env.GMAIL_USER_EMAIL = "info@magnetmarketingseo.com";
  // No built-in own address any more (E2 review): the agency domain comes from the env here.
  process.env.AGENCY_EMAIL_DOMAINS = "magnetmarketingseo.com";
  process.env.AGENCY_NAME = "Magnet Marketing SEO";
});

describe("parseThread", () => {
  it("returns messages oldest first with headers and plain text, quoted history trimmed", () => {
    const thread: gmail_v1.Schema$Thread = {
      messages: [
        apiMessage(
          "2",
          { From: "Bob <bob@client.com>", To: "info@magnetmarketingseo.com", Cc: "Ann <ann@client.com>", "Message-ID": "<b@x>", Subject: "Re: Site" },
          { text: "Thanks!\n\nOn Mon, Oct 1, 2026 at 9:00 AM Info wrote:\n> old stuff" },
          "1759400000000"
        ),
        apiMessage(
          "1",
          { From: "bob@client.com", To: "info@magnetmarketingseo.com", "Message-ID": "<a@x>", Subject: "Site" },
          { text: "Please update the hero." },
          "1759300000000"
        ),
      ],
    };
    const out = parseThread(thread);
    expect(out.map((m) => m.id)).toEqual(["1", "2"]);
    expect(out[1]).toMatchObject({
      fromEmail: "bob@client.com",
      rfcMessageId: "<b@x>",
      cc: ["ann@client.com"],
      subject: "Re: Site",
      text: "Thanks!",
    });
  });

  it("falls back to the HTML part as text", () => {
    const out = parseThread({
      messages: [apiMessage("1", { From: "a@b.com" }, { html: "<p>Hello <b>there</b></p><br>Bye" }, "1")],
    });
    expect(out[0].text).toBe("Hello there\n\nBye");
  });
});

describe("replyAllRecipients", () => {
  it("answers the latest client message: from → to, its to/cc → cc, minus our own addresses", () => {
    const r = replyAllRecipients(
      [msg({ id: "1", fromEmail: "bob@client.com", to: ["info@magnetmarketingseo.com", "ann@client.com"], cc: ["boss@client.com"] })],
      "fallback@client.com"
    );
    expect(r.to).toEqual(["bob@client.com"]);
    expect(r.cc).toEqual(["ann@client.com", "boss@client.com"]);
    expect(r.answers?.id).toBe("1");
  });

  it("replyAllRecipients skips our own messages", () => {
    const r = replyAllRecipients(
      [
        msg({ id: "1", fromEmail: "bob@client.com" }),
        msg({ id: "2", fromEmail: "info@magnetmarketingseo.com", to: ["bob@client.com"] }),
      ],
      "fallback@client.com"
    );
    expect(r.answers?.id).toBe("1");
    expect(r.to).toEqual(["bob@client.com"]);
  });

  it("treats any agency-domain address as ours (a teammate's reply is not the client)", () => {
    const r = replyAllRecipients(
      [
        msg({ id: "1", fromEmail: "bob@client.com", cc: ["jom@magnetmarketingseo.com"] }),
        msg({ id: "2", fromEmail: "jom@magnetmarketingseo.com", to: ["bob@client.com"] }),
      ],
      "fallback@client.com"
    );
    expect(r.answers?.id).toBe("1");
    expect(r.cc).toEqual([]);
  });

  it("falls back to the task sender when there is no client message", () => {
    expect(replyAllRecipients([], "c@client.com")).toEqual({ to: ["c@client.com"], cc: [], answers: null });
  });
});

it("replySubject adds Re: once", () => {
  expect(replySubject("Hi")).toBe("Re: Hi");
  expect(replySubject("RE: Hi")).toBe("RE: Hi");
  expect(replySubject("re: Hi")).toBe("re: Hi");
});

describe("buildReplyRaw", () => {
  it("threads with In-Reply-To and References", () => {
    const raw = buildReplyRaw({
      to: ["bob@client.com"],
      cc: ["ann@client.com"],
      subject: "Re: Site",
      body: "Done.",
      inReplyTo: "<abc@x>",
      references: ["<a@x>", "<abc@x>"],
      fromName: "Magnet Marketing SEO",
      fromEmail: "info@magnetmarketingseo.com",
    });
    expect(raw).toMatch(/^From: Magnet Marketing SEO <info@magnetmarketingseo\.com>\r\n/);
    expect(raw).toContain("To: bob@client.com\r\n");
    expect(raw).toContain("Cc: ann@client.com\r\n");
    expect(raw).toContain("In-Reply-To: <abc@x>\r\n");
    expect(raw).toContain("References: <a@x> <abc@x>\r\n");
    expect(raw).toContain('Content-Type: text/plain; charset="UTF-8"');
  });

  it("sets our own Message-ID so a send can be found in the thread later", () => {
    const raw = buildReplyRaw({ to: ["a@b.com"], cc: [], subject: "Re: x", body: "y", inReplyTo: null, references: [], messageId: "<reply-r1@magnetmarketingseo.com>", fromName: "Bravo Digital", fromEmail: "hello@bravo.test" });
    expect(raw).toContain("Message-ID: <reply-r1@magnetmarketingseo.com>\r\n");
  });

  it("encodes non-ASCII subject and body", () => {
    const subject = "Re: Café “quote” 🚀";
    const body = "Olá, ação é ✓\nLine 2";
    const raw = buildReplyRaw({ to: ["a@b.com"], cc: [], subject, body, inReplyTo: null, references: [], fromName: "Bravo Digital", fromEmail: "hello@bravo.test" });
    const subjLine = raw.split("\r\n").find((l) => l.startsWith("Subject: "))!;
    expect(subjLine).toMatch(/^Subject: =\?UTF-8\?B\?/);
    const decodedSubj = Buffer.from(subjLine.replace(/^Subject: =\?UTF-8\?B\?|\?=$/g, ""), "base64").toString("utf8");
    expect(decodedSubj).toBe(subject);
    const encodedBody = raw.split("\r\n\r\n")[1].replace(/\r\n/g, "");
    // Mail needs CRLF line endings; the text is otherwise unchanged.
    expect(Buffer.from(encodedBody, "base64").toString("utf8")).toBe(body.replace(/\n/g, "\r\n"));
    expect(raw).not.toContain("In-Reply-To");
  });
});
