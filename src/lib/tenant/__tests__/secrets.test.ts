import { assertNoSecretArgs, stripSecretFields } from "../secrets";

describe("stripSecretFields", () => {
  it("removes every ...Enc field at any depth and keeps everything else", () => {
    const when = new Date("2026-12-02T00:00:00Z");
    const out = stripSecretFields({
      id: "c1",
      secretsEnc: "k1:aa",
      createdAt: when,
      clientConnections: [{ id: "x", secretsEnc: "k1:bb", status: "CONNECTED" }],
      nested: { pageTokenEnc: "k1:cc", ok: 1 },
    });
    expect(out).toEqual({
      id: "c1",
      createdAt: when,
      clientConnections: [{ id: "x", status: "CONNECTED" }],
      nested: { ok: 1 },
    });
    expect(out.createdAt).toBeInstanceOf(Date);
  });

  it("passes counts, nulls and arrays of scalars through", () => {
    expect(stripSecretFields(3)).toBe(3);
    expect(stripSecretFields(null)).toBeNull();
    expect(stripSecretFields(["a"])).toEqual(["a"]);
  });
});

describe("assertNoSecretArgs", () => {
  it("refuses a secret in where, select, include or orderBy", () => {
    expect(() => assertNoSecretArgs("ClientConnection", { where: { secretsEnc: { startsWith: "k" } } })).toThrow(/secretsEnc/);
    expect(() => assertNoSecretArgs("ClientConnection", { select: { secretsEnc: true } })).toThrow(/secretsEnc/);
    expect(() => assertNoSecretArgs("ClientAccount", { include: { clientConnections: { select: { secretsEnc: true } } } })).toThrow();
    expect(() => assertNoSecretArgs("ClientConnection", { orderBy: [{ secretsEnc: "asc" }] })).toThrow();
  });

  it("allows a write payload to set one", () => {
    expect(() => assertNoSecretArgs("ClientConnection", { data: { secretsEnc: "k1:aa" } })).not.toThrow();
    expect(() => assertNoSecretArgs("ClientConnection", { where: { id: "1" }, create: { secretsEnc: "x" }, update: { secretsEnc: "y" } })).not.toThrow();
  });
});
