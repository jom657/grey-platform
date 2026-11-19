import { appUrl } from "@/lib/app-url";

describe("appUrl", () => {
  const saved = { app: process.env.NEXT_PUBLIC_APP_URL, auth: process.env.NEXTAUTH_URL };
  const restore = (key: "NEXT_PUBLIC_APP_URL" | "NEXTAUTH_URL", v: string | undefined) => {
    if (v === undefined) delete process.env[key];
    else process.env[key] = v;
  };
  afterEach(() => {
    restore("NEXT_PUBLIC_APP_URL", saved.app);
    restore("NEXTAUTH_URL", saved.auth);
  });

  it("builds on the public app URL, not the address the server listens on", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://magnetos.io";
    expect(appUrl("/tools/content").toString()).toBe("https://magnetos.io/tools/content");
  });

  it("ignores a trailing slash on the base", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://magnetos.io/";
    expect(appUrl("/tools/content").toString()).toBe("https://magnetos.io/tools/content");
  });

  it("falls back to NEXTAUTH_URL, then localhost", () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    process.env.NEXTAUTH_URL = "https://staging.magnetos.io";
    expect(appUrl("/x").origin).toBe("https://staging.magnetos.io");
    delete process.env.NEXTAUTH_URL;
    expect(appUrl("/x").origin).toBe("http://localhost:3000");
  });
});
