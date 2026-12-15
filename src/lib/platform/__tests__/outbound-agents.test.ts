/** @jest-environment node */
import {
  agentWorkerExpected,
  agentsCarveOut,
  assertOutboundAllowed,
  outboundAllowed,
} from "@/lib/platform/outbound";

const OLD = { mode: process.env.OUTBOUND_MODE, agents: process.env.AGENTS };
beforeEach(() => {
  process.env.OUTBOUND_MODE = "off";
  delete process.env.AGENTS;
  jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
  if (OLD.mode === undefined) delete process.env.OUTBOUND_MODE; else process.env.OUTBOUND_MODE = OLD.mode;
  if (OLD.agents === undefined) delete process.env.AGENTS; else process.env.AGENTS = OLD.agents;
});

describe("AGENTS=on carve-out", () => {
  it("allows an agent deliverable Drive write under off", () => {
    process.env.AGENTS = "on";
    expect(outboundAllowed("drive", "f1", { reason: "agent-deliverable" })).toBe(true);
  });
  it("refuses it without AGENTS=on", () => {
    expect(outboundAllowed("drive", "f1", { reason: "agent-deliverable" })).toBe(false);
  });
  it("refuses a Drive write with no reason even with AGENTS=on", () => {
    process.env.AGENTS = "on";
    expect(outboundAllowed("drive", "f1")).toBe(false);
  });
  it("still refuses every other channel with AGENTS=on", () => {
    process.env.AGENTS = "on";
    expect(() => assertOutboundAllowed("wordpress", "https://x.test")).toThrow();
    expect(() => assertOutboundAllowed("email", "a@b.test", { reason: "agent-deliverable" })).toThrow();
  });
  it('only the exact value "on" counts', () => {
    for (const v of ["ON", "true", "1", ""]) {
      process.env.AGENTS = v;
      expect(outboundAllowed("drive", "f1", { reason: "agent-deliverable" })).toBe(false);
      expect(agentWorkerExpected()).toBe(false);
    }
  });
  it("allows the deliverable Drive write under test, but not other channels", () => {
    process.env.OUTBOUND_MODE = "test";
    process.env.AGENTS = "on";
    expect(outboundAllowed("drive", "f1", { reason: "agent-deliverable" })).toBe(true);
    expect(outboundAllowed("wordpress", "https://x.test")).toBe(false);
  });
  it("agentWorkerExpected is live or AGENTS=on", () => {
    expect(agentsCarveOut()).toBe(false);
    expect(agentWorkerExpected()).toBe(false);
    process.env.AGENTS = "on";
    expect(agentWorkerExpected()).toBe(true);
    delete process.env.AGENTS;
    process.env.OUTBOUND_MODE = "live";
    expect(agentWorkerExpected()).toBe(true);
  });
});

describe("agent-upload reason (team MCP uploads)", () => {
  it("is refused under off without AGENTS=on", () => {
    expect(outboundAllowed("drive", "f1", { reason: "agent-upload" })).toBe(false);
    expect(() => assertOutboundAllowed("drive", "f1", { reason: "agent-upload" })).toThrow();
  });
  it("is allowed under off with AGENTS=on", () => {
    process.env.AGENTS = "on";
    expect(outboundAllowed("drive", "f1", { reason: "agent-upload" })).toBe(true);
  });
  it("is allowed in live", () => {
    process.env.OUTBOUND_MODE = "live";
    expect(outboundAllowed("drive", "f1", { reason: "agent-upload" })).toBe(true);
  });
  it("opens no other channel, even with AGENTS=on", () => {
    process.env.AGENTS = "on";
    for (const ch of ["email", "whatsapp", "gbp", "wordpress", "social", "vault"] as const) {
      expect(outboundAllowed(ch, "x", { reason: "agent-upload" })).toBe(false);
    }
    expect(outboundAllowed("drive", "f1")).toBe(false);
  });
});
