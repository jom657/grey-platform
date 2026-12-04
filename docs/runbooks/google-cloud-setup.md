# Google Cloud setup for the platform (Reporting CEO)

One Google Cloud project holds the platform's single, neutral Google sign-in client (`PLATFORM_GOOGLE_CLIENT_ID` / `_SECRET`). Every Google login uses it:

- the grey account (`info@team.marketing`);
- each agency's own Google, Gmail and Drive;
- each client's own GBP, Ads, GA4 and Search Console login.

Callback in the app: `/api/integrations/google/oauth/callback`.

Do the steps in order. Steps 6–8 involve Google reviews that take days to weeks, so start them as soon as Steps 1–5 are done.

## 0. Before you start

- Sign in to https://console.cloud.google.com with an account the company controls long term, ideally a Workspace admin on `team.marketing`, not a personal Gmail.
- Have these ready:
  - the production domain (`reporting.ceo` or the app's subdomain, e.g. `app.reporting.ceo`);
  - a privacy policy URL;
  - a terms of service URL;
  - a support email.

  Google requires all three pages on a domain you own.

## 1. Create the project

1. Top bar → project picker → **New project**.
2. Name: `reporting-ceo-platform`. Organisation: `team.marketing` if you have Workspace, otherwise "No organisation".
3. Create it, then select it in the top bar. Check this before every later step.

## 2. Enable the APIs

**APIs & Services → Library**, search each one, click **Enable**:

| API | Used for |
|---|---|
| Google Search Console API | Search Console analytics |
| Google Analytics Data API | GA4 reports |
| Google Analytics Admin API | listing GA4 properties |
| My Business Account Management API | GBP accounts |
| My Business Business Information API | GBP locations |
| Business Profile Performance API | GBP views, calls, directions |
| Google My Business API (v4) | reviews, replies and posts. Only visible after GBP access is approved (Step 7). |
| Google Ads API | Ads and LSA |
| Gmail API | sending client email (grey and agency Gmail) |
| Google Drive API | client folders, blog delivery to Drive |
| PageSpeed Insights API | optional: Site Health tab (uses an API key, Step 5b) |

## 3. Verify your domain

1. Go to https://search.google.com/search-console and add the production domain as a **Domain** property.
2. Add the TXT record it gives you in your DNS provider (Cloudflare, Namecheap or similar), then click **Verify**.
3. Use the same Google account as in Google Cloud. The consent screen only accepts domains this account has verified.

## 4. OAuth consent screen ("Google Auth Platform")

Go to **APIs & Services → OAuth consent screen**. In newer consoles this is **Google Auth Platform → Branding / Audience / Data access**.

1. **Branding:**
   - App name: `Reporting CEO`.
   - User support email: the support address, e.g. `support@reporting.ceo` or `info@team.marketing`.
   - App logo: optional. Uploading one triggers brand review; you can skip it to go faster.
   - App home page: `https://<production domain>`.
   - Privacy policy: `https://<production domain>/privacy`.
   - Terms of service: `https://<production domain>/terms`.
   - Authorised domains: add `<production domain>`. Add `team.marketing` too if any link uses it.
   - Developer contact email: your address.
2. **Audience:**
   - User type: **External**. Agencies and clients sign in with their own Google accounts.
   - Leave it in **Testing** while you set up, and add yourself and `info@team.marketing` as **test users**.
   - Watch out: in Testing, sign-ins expire after **7 days**. Move it to **In production** (Publish app) before real agencies connect, even while verification is pending.
3. **Data access (scopes)**, via **Add or remove scopes**. Add exactly the ones the app asks for:

| Scope | Google's category |
|---|---|
| `openid`, `email` (`.../auth/userinfo.email`) | basic |
| `https://www.googleapis.com/auth/webmasters.readonly` | sensitive |
| `https://www.googleapis.com/auth/analytics.readonly` | sensitive |
| `https://www.googleapis.com/auth/business.manage` | sensitive |
| `https://www.googleapis.com/auth/adwords` | sensitive |
| `https://www.googleapis.com/auth/gmail.send` | sensitive |
| `https://www.googleapis.com/auth/drive.file` | non-sensitive |

Don't add `gmail.readonly` or full `drive`: the app no longer asks for them.

> **Decision (Jom, 2026-12-03): no restricted scopes, so no CASA assessment.** Restricted scopes (`gmail.readonly`, full `drive`) need a yearly third-party security assessment on top of Google's review. The app now asks for:
> - **Drive: `drive.file`** instead of full `drive`. The platform sees only the files and folders it created. Client folders it makes, blog posts and media it uploads into them, and view-only sharing still work. Folders made by hand (a pasted project Drive folder, Drive templates for onboarding, a GBP photo folder, a hand-made `PLATFORM_DRIVE_ROOT_ID`) can't be read: those features say "Can't read files the platform didn't create; move them into the client folder the platform made".
> - **Gmail: `gmail.send` only** (plus `openid`, `email`), no `gmail.readonly`. Sending is unchanged. Email-reply drafts can't read the Gmail thread ("Reading email isn't enabled"), so they draft from the email excerpt on the task.
>
> Logins connected before the change keep their broader scopes and keep working; only new sign-ins get the narrower ones. Only sensitive scopes remain: a normal review, no assessment.
>
> **Client folders the platform creates.** Onboarding no longer copies hand-made Drive templates. Under the agency's Drive login (its own Drive where connected, else the grey account) the platform makes, once:
>
> ```
> <PLATFORM_NAME> Clients/          (or PLATFORM_DRIVE_ROOT_ID when it is visible)
>   <Agency>/
>     <Client>/                      shared view-only with anyone who has the link (not searchable) + the agency owner
>       Blogs/
>       Media/  Photos/, Edited Videos/Thumbnails/
>       Reports/
>       Brand/
>       (package extras, e.g. Ads/, Website/)
> ```
>
> The layout is defined in code (`src/lib/provisioning/drive-layout.ts`). No notification emails are sent when sharing. A project linked to a folder made by hand shows "Create platform folder" on its Drive panel, which makes the platform folder and relinks the project.

## 5. Create the OAuth client

1. **APIs & Services → Credentials → Create credentials → OAuth client ID**. In newer consoles: **Google Auth Platform → Clients → Create client**.
2. Application type: **Web application**. Name: `Reporting CEO web`.
3. **Authorised JavaScript origins:**
   - `https://<production domain>`
   - `http://localhost:3000` (development)
4. **Authorised redirect URIs** (all four; the platform Google account card uses its own callback):
   - `https://<production domain>/api/integrations/google/oauth/callback`
   - `https://<production domain>/api/integrations/platform-google/callback`
   - `http://localhost:3000/api/integrations/google/oauth/callback`
   - `http://localhost:3000/api/integrations/platform-google/callback`
5. Create it, then copy the **Client ID** and **Client secret**:
   - Railway (app service): `PLATFORM_GOOGLE_CLIENT_ID`, `PLATFORM_GOOGLE_CLIENT_SECRET`.
   - Local `.env`: the same two values (for testing on localhost).
   - Vaultwarden: save both.
6. Check that `NEXT_PUBLIC_APP_URL` on Railway is exactly `https://<production domain>`. The app builds the redirect URI from it, and it must match the one in Step 5.4 character for character.

### 5b. Optional: PageSpeed API key

**Credentials → Create credentials → API key**. Restrict it to "PageSpeed Insights API" and set `PAGESPEED_API_KEY` on Railway.

## 6. Submit for verification (days to weeks)

1. Consent screen / Google Auth Platform → **Verification centre** → **Submit for verification**. This is needed because of the sensitive scopes.
2. For each scope, Google asks why you need it. Short answers:
   - **Search Console / Analytics / Business Profile / Ads:** "Shows our agency customers' own marketing performance (search, traffic, profile and ad results) in their reporting dashboard. Read-only except Business Profile, which posts updates and replies to reviews the business approved."
   - **gmail.send:** "Sends the business's reports and notices from the agency's own Gmail, at the agency's request."
   - **drive.file:** "Creates each client's folder and saves delivered blog posts there."
   Google's form has one box ("How will the scopes be used?", 1,000 characters) for the three sensitive scopes (`analytics.readonly`, `gmail.send`, `adwords`). Paste this (884 characters):

   > Reporting CEO is a reporting dashboard for marketing agencies and the local businesses they serve. analytics.readonly: we read GA4 reports (sessions, users, traffic sources, conversions) for the business's own property and show them as charts in its dashboard. Read-only; we never change Analytics settings or data. adwords: we read Google Ads and Local Services Ads performance (spend, clicks, conversions, leads) for the accounts the agency manages, and post Local Services lead replies the agency has approved. We never create or edit campaigns, budgets or billing. Google Ads has no read-only scope, so adwords is required. gmail.send: reports and notices are sent from the agency's own Gmail, in the agency's name. We only send; we never read, list or delete mail, so gmail.send is the narrowest scope that works. Each scope is requested only when the user connects that service.

   The form won't save without the video link, so fill both in at once.
3. **Demo video:** a YouTube video (can be unlisted) showing the consent screen with the app name, the URL bar during sign-in, and where each scope's data is used in the app. Record it once the production app is up. I can write you a shot list.
4. Answer Google's emails quickly. Reviews stall when replies take days.

Until verification passes, users see an "unverified app" warning, and the app is capped at 100 users. That's fine for testing with Magnet and Agency SEO's first clients.

## 7. Google Business Profile API access (separate form)

1. https://developers.google.com/my-business/content/prereqs → **request access** (the "GBP API contact form" for "Application for Basic API Access").
2. Use the project number (Google Cloud home page → Project info) and the same company details. The requester's GBP should manage at least one verified profile for 60+ days, ideally `info@team.marketing` or Magnet's account.
3. Approval usually takes 1–2 weeks. Until then the GBP API quotas are 0 and GBP data won't load.

## 8. Google Ads API access (Cloud Console)

Since September 2026 Google grants Ads API access to the **Cloud project**, not to a developer token, and the API Centre in Google Ads can no longer upgrade access.

1. In this project (`grey-platform`), go to **APIs & Services → Google Ads API** and open its **Google Ads API overview** page.
2. Request **Basic access**. Describe it as a reporting tool for agencies' clients, read-only plus LSA lead replies. Google requires brand verification (Step 6) for Basic access. Approval takes days.
3. Nothing to set on Railway: `PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN` is optional (sent only when set).

A new project starts at **Test** access, which only works on test accounts, so real client Ads/LSA data needs Basic access. A manager account is not needed for access; clients' Ads data comes through each agency's own Ads login.

## 9. After deploy: connect the grey account

1. Sign in to the production app as admin → **Agencies** → "Platform Google account" card → **Connect**.
2. Sign in as `info@team.marketing` and approve every permission.
3. The card turns "Connected". Agencies without their own Google login now fall back to it.

## Checklist

- [ ] Project created and selected
- [ ] 11 APIs enabled (GBP v4 after Step 7)
- [ ] Domain verified in Search Console
- [ ] Consent screen filled: name, links, authorised domain
- [x] Scope decision made: `drive.file`, no `gmail.readonly` (Jom, 2026-12-03)
- [ ] `PLATFORM_DRIVE_ROOT_ID` is a folder the platform created (or `root`), not one made by hand, or left unset (the platform then makes its own root)
- [ ] OAuth web client created; both redirect URIs added
- [ ] `PLATFORM_GOOGLE_CLIENT_ID` / `SECRET` on Railway and in Vaultwarden
- [ ] App published to "In production"
- [ ] Verification submitted (demo video once prod is up)
- [ ] GBP API access requested
- [ ] Ads developer token: Basic access applied for; token on Railway
- [ ] Grey account connected in the app after deploy
