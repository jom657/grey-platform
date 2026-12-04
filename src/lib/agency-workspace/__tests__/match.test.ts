import { domainsOverlap, matchBusinesses, normalizeDomain, normalizeName, overlapSearchTerms } from "../match";
import type { FoundProperty, LoginRef } from "../lister";
import type { ServiceKey } from "../board";

const REPORTING: LoginRef = { kind: "reporting", loginId: "l1" };
const GREY: LoginRef = { kind: "grey" };

function prop(service: ServiceKey, externalId: string, label: string, website: string | null, via: LoginRef = REPORTING): FoundProperty {
  return { service, externalId, label, website, via, viaLabel: via.kind === "grey" ? "Platform account" : "a@agency.com" };
}

const client = (id: string, businessName: string, website: string | null) => ({ id, businessName, website });
const base = { owners: new Map(), agencyId: "A", viewer: "team" as const };

describe("normalizeDomain", () => {
  it.each(["www.JNTdental.com", "https://www.jntdental.com/", "http://jntdental.com/page?x=1", "sc-domain:jntdental.com", "JNTDENTAL.COM."])(
    "normalizes %s",
    (raw) => expect(normalizeDomain(raw)).toBe("jntdental.com"),
  );
  it("returns null for empty and nullish", () => {
    expect(normalizeDomain("")).toBeNull();
    expect(normalizeDomain("  ")).toBeNull();
    expect(normalizeDomain(null)).toBeNull();
    expect(normalizeDomain(undefined)).toBeNull();
  });
});

describe("normalizeName", () => {
  it("ignores punctuation and legal suffixes", () => {
    expect(normalizeName("J & J Locksmith Services, LLC")).toBe(normalizeName("J&J Locksmith Services"));
  });
});

describe("domainsOverlap and overlapSearchTerms", () => {
  it("overlaps on equality and subdomains in both directions, never on a shared tail", () => {
    expect(domainsOverlap("acme.com", "acme.com")).toBe(true);
    expect(domainsOverlap("order.acme.com", "acme.com")).toBe(true);
    expect(domainsOverlap("acme.com", "shop.acme.com")).toBe(true);
    expect(domainsOverlap("notacme.com", "acme.com")).toBe(false);
    expect(domainsOverlap("order.acme.com", "shop.acme.com")).toBe(false);
  });
  it("searches the domain and its parents, never a bare public suffix", () => {
    expect(overlapSearchTerms("order.acme.com")).toEqual(["order.acme.com", "acme.com"]);
    expect(overlapSearchTerms("acme.com")).toEqual(["acme.com"]);
    expect(overlapSearchTerms("shop.acme.co.uk")).toEqual(["shop.acme.co.uk", "acme.co.uk"]);
  });
});

describe("matchBusinesses", () => {
  it("groups properties by domain and picks the GBP label as the business name", () => {
    const rows = matchBusinesses({
      ...base,
      clients: [],
      properties: [
        prop("GOOGLE_GSC", "sc-domain:jntdental.com", "jntdental.com", "sc-domain:jntdental.com"),
        prop("GOOGLE_GBP", "locations/1", "JNT Dental", "https://www.jntdental.com/"),
        prop("GOOGLE_GA", "properties/9", "JNT site", "jntdental.com"),
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toBe("jntdental.com");
    expect(rows[0].businessName).toBe("JNT Dental");
    expect(Object.keys(rows[0].properties).sort()).toEqual(["GOOGLE_GA", "GOOGLE_GBP", "GOOGLE_GSC"]);
    expect(rows[0].confidence).toBe("new");
    expect(rows[0].ticked).toBe(false);
  });

  it("website_and_name: domain and name match one client, ticked", () => {
    const rows = matchBusinesses({
      ...base,
      clients: [client("c1", "JNT Dental LLC", "jntdental.com")],
      properties: [prop("GOOGLE_GBP", "locations/1", "JNT Dental", "https://jntdental.com")],
    });
    expect(rows[0]).toMatchObject({ confidence: "website_and_name", ticked: true, client: { id: "c1" } });
    expect(rows[0].candidates).toHaveLength(1);
  });

  it("website: domain matches but names differ, ticked", () => {
    const rows = matchBusinesses({
      ...base,
      clients: [client("c1", "Smile Studio", "https://www.jntdental.com/")],
      properties: [prop("GOOGLE_GBP", "locations/1", "JNT Dental", "jntdental.com")],
    });
    expect(rows[0]).toMatchObject({ confidence: "website", ticked: true, client: { id: "c1" } });
  });

  it("same website on two clients: not ticked, no client, two candidates", () => {
    const rows = matchBusinesses({
      ...base,
      clients: [client("c1", "JNT Dental", "jntdental.com"), client("c2", "JNT Dental East", "www.jntdental.com")],
      properties: [prop("GOOGLE_GBP", "locations/1", "JNT Dental", "jntdental.com")],
    });
    expect(rows[0]).toMatchObject({ confidence: "website", ticked: false, client: null });
    expect(rows[0].candidates).toHaveLength(2);
  });

  it("a client with no website never matches by domain", () => {
    const rows = matchBusinesses({
      ...base,
      clients: [client("c1", "Totally Different", null)],
      properties: [prop("GOOGLE_GBP", "locations/1", "JNT Dental", "jntdental.com")],
    });
    expect(rows[0]).toMatchObject({ confidence: "new", client: null, ticked: false });
  });

  it("a client with no website can still match by name, name_only, unticked", () => {
    const rows = matchBusinesses({
      ...base,
      clients: [client("c1", "JNT Dental, LLC", null)],
      properties: [prop("GOOGLE_GBP", "locations/1", "JNT Dental", "jntdental.com")],
    });
    expect(rows[0]).toMatchObject({ confidence: "name_only", ticked: false, client: { id: "c1" } });
  });

  it("Ads joins a domain group by name equality", () => {
    const rows = matchBusinesses({
      ...base,
      clients: [],
      properties: [
        prop("GOOGLE_GBP", "locations/1", "JNT Dental", "jntdental.com"),
        prop("GOOGLE_ADS", "1234567890", "J.N.T. Dental LLC".replace(/\./g, ""), null),
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].properties.GOOGLE_ADS).toHaveLength(1);
  });

  it("Ads with no name match forms its own name: group", () => {
    const rows = matchBusinesses({
      ...base,
      clients: [],
      properties: [prop("GOOGLE_ADS", "1234567890", "Acme Plumbing Inc", null)],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toBe(`name:${normalizeName("Acme Plumbing Inc")}`);
    expect(rows[0].confidence).toBe("new");
  });

  it("more than one property per service is kept for the picker", () => {
    const rows = matchBusinesses({
      ...base,
      clients: [],
      properties: [
        prop("GOOGLE_GA", "properties/1", "Site A", "jntdental.com"),
        prop("GOOGLE_GA", "properties/2", "Site B", "jntdental.com"),
      ],
    });
    expect(rows[0].properties.GOOGLE_GA).toHaveLength(2);
  });

  it("a name-only group with one equal client is name_only and unticked", () => {
    const rows = matchBusinesses({
      ...base,
      clients: [client("c1", "Acme Plumbing", "acmeplumbing.com")],
      properties: [prop("GOOGLE_ADS", "1234567890", "Acme Plumbing, Inc.", null)],
    });
    expect(rows[0]).toMatchObject({ confidence: "name_only", ticked: false, client: { id: "c1" } });
  });

  it.each(["https://facebook.com/acme", "linktr.ee/x", "https://sites.google.com/view/y", "acme.business.site", "acme.wixsite.com/site", "g.page/acme", "yelp.com/biz/acme"])(
    "shared host %s never groups or matches by domain",
    (site) => {
      const rows = matchBusinesses({
        ...base,
        clients: [client("c1", "Other Co", site)],
        properties: [prop("GOOGLE_GBP", "locations/1", "Acme", site), prop("GOOGLE_GBP", "locations/2", "Beta", site)],
      });
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.confidence === "new" && !r.ticked && r.client === null)).toBe(true);
    },
  );

  it("shared-host website falls to name_only, unticked", () => {
    const rows = matchBusinesses({
      ...base,
      clients: [client("c1", "Acme", "facebook.com/acme")],
      properties: [prop("GOOGLE_GBP", "locations/1", "Acme", "facebook.com/acme")],
    });
    expect(rows[0]).toMatchObject({ confidence: "name_only", ticked: false, client: { id: "c1" } });
  });

  it("name_only with two equal-name clients: unticked, no client, two candidates", () => {
    const rows = matchBusinesses({
      ...base,
      clients: [client("c1", "Acme LLC", null), client("c2", "Acme Inc", "acme2.com")],
      properties: [prop("GOOGLE_ADS", "1", "Acme", null)],
    });
    expect(rows[0]).toMatchObject({ confidence: "name_only", ticked: false, client: null });
    expect(rows[0].candidates).toHaveLength(2);
  });

  it("a no-domain property whose name matches two groups does not join either", () => {
    const rows = matchBusinesses({
      ...base,
      clients: [],
      properties: [
        prop("GOOGLE_GBP", "locations/1", "Acme", "acme-a.com"),
        prop("GOOGLE_GBP", "locations/2", "Acme", "acme-b.com"),
        prop("GOOGLE_ADS", "1", "Acme", null),
      ],
    });
    expect(rows).toHaveLength(3);
    expect(rows.find((r) => r.key === "name:acme")?.properties.GOOGLE_ADS).toHaveLength(1);
    expect(rows.find((r) => r.key === "acme-a.com")?.properties.GOOGLE_ADS).toBeUndefined();
  });

  it("blank-named properties each form their own id: group", () => {
    const rows = matchBusinesses({
      ...base,
      clients: [],
      properties: [prop("GOOGLE_ADS", "1", "", null), prop("GOOGLE_ADS", "2", "  ", null)],
    });
    expect(rows.map((r) => r.key)).toEqual(["id:GOOGLE_ADS:1", "id:GOOGLE_ADS:2"]);
    expect(rows.every((r) => r.confidence === "new" && !r.ticked)).toBe(true);
  });

  describe("grey properties", () => {
    const greyProps = [
      prop("GOOGLE_GBP", "locations/1", "Mine Dental", "minedental.com", GREY),
      prop("GOOGLE_GBP", "locations/2", "Other Agency Client", "otherclient.com", GREY),
      prop("GOOGLE_GSC", "sc-domain:otherclient.com", "otherclient.com", null, GREY),
      prop("GOOGLE_ADS", "999", "Other Agency Client", null, GREY),
      prop("GOOGLE_ADS", "888", "Mine Dental", null, GREY),
    ];
    const clients = [client("c1", "Mine Dental", "minedental.com")];

    it("agency viewer: drops grey properties for domains that are not its clients", () => {
      const rows = matchBusinesses({ ...base, viewer: "agency", clients, properties: greyProps });
      expect(rows.map((r) => r.key)).toEqual(["minedental.com"]);
    });

    it("agency viewer: grey Ads survives only by name equality with a kept group", () => {
      const rows = matchBusinesses({ ...base, viewer: "agency", clients, properties: greyProps });
      expect(rows[0].properties.GOOGLE_ADS?.map((p) => p.externalId)).toEqual(["888"]);
      const all = rows.flatMap((r) => Object.values(r.properties).flat()).map((p) => p?.externalId);
      expect(all).not.toContain("999");
      expect(all).not.toContain("sc-domain:otherclient.com");
    });

    it("team viewer: sees every grey property", () => {
      const rows = matchBusinesses({ ...base, viewer: "team", clients, properties: greyProps });
      expect(rows.map((r) => r.key).sort()).toEqual(["minedental.com", "otherclient.com"]);
      expect(rows.find((r) => r.key === "otherclient.com")?.properties.GOOGLE_ADS?.[0].externalId).toBe("999");
    });

    it("agency viewer: non-grey properties are never filtered", () => {
      const rows = matchBusinesses({
        ...base,
        viewer: "agency",
        clients,
        properties: [prop("GOOGLE_GBP", "locations/5", "Fresh Co", "fresh.com", REPORTING)],
      });
      expect(rows).toHaveLength(1);
    });
  });

  describe("shared account across agencies (I1)", () => {
    // Agency B's client bclient.com is shared with the grey account, unlinked so far. Agency A also
    // has a client on bclient.com (whichever was created first does not matter: no first-come).
    const bShared = [
      prop("GOOGLE_GBP", "locations/b1", "B Client", "bclient.com", GREY),
      prop("GOOGLE_GSC", "sc-domain:bclient.com", "bclient.com", null, GREY),
      prop("GOOGLE_ADS", "ads-b", "B Client", null, GREY),
    ];
    const aClients = [client("a1", "B Client", "https://bclient.com")];
    const bClients = [client("b1", "B Client", "bclient.com")];
    const claimed = new Set(["bclient.com"]);
    const ids = (rows: ReturnType<typeof matchBusinesses>) => rows.flatMap((r) => Object.values(r.properties).flat()).map((p) => p?.externalId);

    it("(a) agency A, whose client was created first, can't see B's shared properties", () => {
      const rows = matchBusinesses({ ...base, agencyId: "A", viewer: "agency", clients: aClients, properties: bShared, foreignClaims: claimed });
      expect(rows).toEqual([]);
    });

    it("(a) agency B can't see them either while A has a client on the same domain", () => {
      const rows = matchBusinesses({ ...base, agencyId: "B", viewer: "agency", clients: bClients, properties: bShared, foreignClaims: claimed });
      expect(rows).toEqual([]);
    });

    it("(e) a shared property on a domain only this agency uses is still visible, and its no-domain Ads joins", () => {
      const rows = matchBusinesses({ ...base, agencyId: "B", viewer: "agency", clients: bClients, properties: bShared, foreignClaims: new Set() });
      expect(rows).toHaveLength(1);
      expect(rows[0].key).toBe("bclient.com");
      expect(Object.keys(rows[0].properties).sort()).toEqual(["GOOGLE_ADS", "GOOGLE_GBP", "GOOGLE_GSC"]);
      expect(rows[0].ticked).toBe(true);
    });

    it("(b) a grey no-domain Ads never joins a row matched by name only", () => {
      const aOwn = [prop("GOOGLE_GBP", "locations/a-own", "B Client", null, REPORTING)]; // A's own login, no website
      const greyAds = prop("GOOGLE_ADS", "ads-b", "B Client", null, GREY);
      const rows = matchBusinesses({ ...base, agencyId: "A", viewer: "agency", clients: [client("a1", "B Client", null)], properties: [...aOwn, greyAds] });
      expect(rows.map((r) => r.key)).toEqual(["name:bclient"]);
      expect(ids(rows)).toEqual(["locations/a-own"]);
    });

    it("(b) a grey no-domain Ads never joins a row made only of the agency's own reporting-login properties", () => {
      const aOwn = [prop("GOOGLE_GBP", "locations/a-own", "B Client", "aclient.com", REPORTING)];
      const greyAds = prop("GOOGLE_ADS", "ads-b", "B Client", null, GREY);
      const rows = matchBusinesses({ ...base, agencyId: "A", viewer: "agency", clients: [client("a1", "B Client", "aclient.com")], properties: [...aOwn, greyAds] });
      expect(rows.map((r) => r.key)).toEqual(["aclient.com"]);
      expect(ids(rows)).toEqual(["locations/a-own"]);
    });

    it("a shared property another agency already owns is hidden, even with no foreign client domain", () => {
      const owners = new Map([["GOOGLE_GBP:locations/b1", { clientAccountId: "b1", agencyId: "B", businessName: "B Client" }]]);
      const rows = matchBusinesses({ ...base, agencyId: "A", viewer: "agency", clients: aClients, properties: bShared, owners });
      expect(ids(rows)).not.toContain("locations/b1");
    });

    it("(d) the agency's own reporting login is unaffected by a foreign claim", () => {
      const own = bShared.map((p) => ({ ...p, via: REPORTING }));
      const rows = matchBusinesses({ ...base, agencyId: "A", viewer: "agency", clients: aClients, properties: own, foreignClaims: claimed });
      expect(rows).toHaveLength(1);
      expect(Object.keys(rows[0].properties).sort()).toEqual(["GOOGLE_ADS", "GOOGLE_GBP", "GOOGLE_GSC"]);
    });

    it("A on order.acme.com is blocked by B's client on acme.com", () => {
      const props = [prop("GOOGLE_GBP", "locations/o", "Acme Order", "https://order.acme.com/", GREY), prop("GOOGLE_ADS", "ads-o", "Acme Order", null, GREY)];
      const rows = matchBusinesses({ ...base, agencyId: "A", viewer: "agency", clients: [client("a1", "Acme Order", "order.acme.com")], properties: props, foreignClaims: new Set(["acme.com"]) });
      expect(rows).toEqual([]);
    });

    it("A on acme.com is blocked by B's client on shop.acme.com", () => {
      const props = [prop("GOOGLE_GSC", "sc-domain:acme.com", "acme.com", null, GREY)];
      const rows = matchBusinesses({ ...base, agencyId: "A", viewer: "agency", clients: [client("a1", "Acme", "acme.com")], properties: props, foreignClaims: new Set(["shop.acme.com"]) });
      expect(rows).toEqual([]);
    });

    it("notacme.com is not blocked by another agency's acme.com", () => {
      const props = [prop("GOOGLE_GBP", "locations/n", "Not Acme", "notacme.com", GREY)];
      const rows = matchBusinesses({ ...base, agencyId: "A", viewer: "agency", clients: [client("a1", "Not Acme", "notacme.com")], properties: props, foreignClaims: new Set(["acme.com", "shop.acme.com"]) });
      expect(ids(rows)).toEqual(["locations/n"]);
    });

    it("the agency's own side stays exact: a grey property on a subdomain of its client's site is not shown", () => {
      const props = [prop("GOOGLE_GBP", "locations/s", "Acme Shop", "shop.acme.com", GREY)];
      const rows = matchBusinesses({ ...base, agencyId: "A", viewer: "agency", clients: [client("a1", "Acme", "acme.com")], properties: props, foreignClaims: new Set() });
      expect(rows).toEqual([]);
    });

    it("the team still sees every shared property", () => {
      const rows = matchBusinesses({ ...base, agencyId: "A", viewer: "team", clients: aClients, properties: bShared, foreignClaims: claimed });
      expect(rows).toHaveLength(1);
      expect(ids(rows).sort()).toEqual(["ads-b", "locations/b1", "sc-domain:bclient.com"]);
    });
  });

  describe("owners", () => {
    const clients = [client("c1", "JNT Dental", "jntdental.com"), client("c2", "Other Client", "other.com")];
    const properties = [prop("GOOGLE_GBP", "locations/1", "JNT Dental", "jntdental.com")];

    it("owner in another agency: used_by_other_agency, no name", () => {
      const owners = new Map([["GOOGLE_GBP:locations/1", { clientAccountId: "x", agencyId: "B", businessName: "Secret Co" }]]);
      const rows = matchBusinesses({ ...base, clients, properties, owners });
      expect(rows[0].blocked).toEqual({ GOOGLE_GBP: "used_by_other_agency" });
      expect(rows[0].blockedClientName).toEqual({});
    });

    it("owner is another client of the same agency: linked_to_other_client with the name", () => {
      const owners = new Map([["GOOGLE_GBP:locations/1", { clientAccountId: "c2", agencyId: "A", businessName: "Other Client" }]]);
      const rows = matchBusinesses({ ...base, clients, properties, owners });
      expect(rows[0].blocked).toEqual({ GOOGLE_GBP: "linked_to_other_client" });
      expect(rows[0].blockedClientName).toEqual({ GOOGLE_GBP: "Other Client" });
    });

    it("owner is the matched client: not blocked, flagged already linked", () => {
      const owners = new Map([["GOOGLE_GBP:locations/1", { clientAccountId: "c1", agencyId: "A", businessName: "JNT Dental" }]]);
      const rows = matchBusinesses({ ...base, clients, properties, owners });
      expect(rows[0].blocked).toEqual({});
      expect(rows[0].alreadyLinked).toEqual({ GOOGLE_GBP: ["locations/1"] });
    });

    it("a blocked property is dropped from the picker when another property of the service is free", () => {
      const owners = new Map([["GOOGLE_GA:properties/1", { clientAccountId: "x", agencyId: "B", businessName: "Z" }]]);
      const rows = matchBusinesses({
        ...base,
        clients,
        owners,
        properties: [
          prop("GOOGLE_GA", "properties/1", "A", "jntdental.com"),
          prop("GOOGLE_GA", "properties/2", "B", "jntdental.com"),
        ],
      });
      expect(rows[0].blocked).toEqual({});
      expect(rows[0].properties.GOOGLE_GA?.map((p) => p.externalId)).toEqual(["properties/2"]);
    });
  });
});
