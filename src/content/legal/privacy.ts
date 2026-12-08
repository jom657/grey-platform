// TODO(legal): name the operating company
import { LEGAL_MAILING_ADDRESS, LEGAL_SUPPORT_EMAIL } from "./constants";
import { getPlatformBrand } from "@/lib/platform/brand";

const EMAIL = `[${LEGAL_SUPPORT_EMAIL}](mailto:${LEGAL_SUPPORT_EMAIL})`;
const NAME = getPlatformBrand().name;
const SITE = getPlatformBrand().url;

// Markdown body of the platform's Privacy Policy (title + date live in the page header).
// Google's OAuth verification reviews this page: section 4 must keep describing every
// Google scope the app requests (src/lib/agencies/google-oauth.ts) and the Limited Use
// statement. Change both together.
export const PRIVACY_MARKDOWN = `
${NAME} ("we", "us") is a reporting and marketing operations platform for marketing agencies and the businesses they serve. This policy explains what information we collect, how we use it, and the choices you have.${SITE ? ` Our site is ${SITE}.` : ""}

Questions? Email ${EMAIL}.

## 1. Who this applies to
- **Agency users:** staff of the marketing agencies that use ${NAME} to manage and report on their clients.
- **Client users:** business owners and their staff who view their reports or workspace in ${NAME}.
- **Connected account holders:** anyone who connects a Google, social, blog or business account to ${NAME}.

## 2. Information we collect
- **Account details:** name, email address, business name, phone number, role.
- **Client workspace content:** tasks, notes, files, messages, brand details, goals and reports that you or your agency create in ${NAME}.
- **Connected account data:** when you connect an account we receive an access token and basic profile details such as the account name, email address and ID, plus the data described in sections 4 and 5 for that account.
- **Usage data:** log-ins, device and browser type, IP address, and pages visited, used to keep the service secure and working.

We do not collect or store your passwords for third-party platforms when you connect through OAuth. We never sell personal information.

## 3. How we use information
- To provide and support ${NAME}, including the reports and dashboards your agency and its clients see.
- To create, schedule and publish content to the accounts you connect, only when the content has been approved by you or an authorized member of your team.
- To send the emails you or your agency set up, such as report emails to clients.
- To keep the service secure, prevent abuse, and fix problems.
- To contact you about your account or service.

## 4. Google user data
You choose which Google account to connect and which permissions to grant on Google's consent screen. Depending on what you connect, ${NAME} accesses:

| Google service | What we access | How we use it |
| --- | --- | --- |
| Google Analytics (read-only) | Report data for the properties you select: sessions, users, traffic sources, conversions | Shown in your dashboard and in client reports |
| Google Search Console (read-only) | Search performance for the sites you select: clicks, impressions, queries, positions | Shown in your dashboard and in client reports |
| Google Ads | Campaign performance for the accounts you select: impressions, clicks, cost, conversions, calls; Local Services Ads leads | Shown in reports. If your agency turns on lead replies, we send the replies it set up to Local Services Ads leads. We never create, edit or pause campaigns, budgets or ads |
| Google Business Profile | Your business locations, reviews, posts, photos and performance | Shown in reports, and used to publish posts, photos and review replies that you or your agency approve |
| Gmail (send only) | Permission to send email from the connected address | Sending the client emails your agency set up, from the agency's own address. We cannot read, search or delete any email |
| Google Drive (only files the app creates) | The folders and files ${NAME} creates in your Drive | Saving client files, reports and content. We cannot see your other Drive files |
| YouTube and Blogger | Your channel or blog details | Publishing videos and posts you approve |
| Your Google account | Your email address | Showing which account is connected |

**Storage.** Access tokens are stored encrypted. Report data we read from Google is stored in our database so reports load quickly and can compare periods.

**Sharing.** We show Google data only to the agency that connected the account and to that agency's own client the data belongs to. We do not share it with anyone else, except service providers that host ${NAME} for us under confidentiality terms, or when required by law.

**Limits.** We do not sell Google user data, use it for advertising, or use it to develop, improve or train general-purpose AI or machine learning models. Our staff access it only to provide and support the features you use, for security, or to comply with the law.

**Limited Use.** ${NAME}'s use and transfer to any other app of information received from Google APIs will adhere to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

**Disconnecting and deletion.** You can disconnect a Google account in ${NAME} at any time, or remove ${NAME} at [myaccount.google.com/permissions](https://myaccount.google.com/permissions). When you disconnect, we stop accessing your Google data and delete the stored token. To have stored Google data deleted, email ${EMAIL}; we delete it within 30 days.

## 5. Other platforms
When you connect an account, we use that platform's official API. The platform's own terms and privacy policy also apply, including:
- Google: https://policies.google.com/privacy
- Meta (Facebook, Instagram): https://www.facebook.com/privacy/policy
- LinkedIn: https://www.linkedin.com/legal/privacy-policy
- X: https://x.com/en/privacy
- WordPress.com (Automattic): https://automattic.com/privacy
- Pinterest: https://policy.pinterest.com/privacy-policy
- TikTok: https://www.tiktok.com/legal/privacy-policy
- HighLevel and CallRail, when your agency connects them for call and lead reporting.

We use data from these platforms only to provide the features you asked for. We do not use it for advertising, we do not sell it, and we do not use it to train general-purpose AI models.

## 6. AI features
${NAME} includes AI tools that help draft content, such as posts and review replies, which you or your agency approve before they are published. The text needed for a draft may be processed by our AI service providers to produce it. We do not allow those providers to use your content to train their models.

## 7. Sharing
We share information only:
- with service providers that host or run ${NAME} for us, under confidentiality terms;
- with the platforms you choose to publish to;
- between an agency and its own clients, for that client's workspace and reports;
- if required by law; or
- in a business transfer, with notice to you.

## 8. Storage and security
Access tokens and credentials are stored encrypted. Access is limited to people who need it. No system is perfectly secure, but we work to protect your information.

## 9. Retention
We keep information while your account or workspace is active. When a client or agency leaves, we disconnect their accounts and delete their access tokens, and we delete or return their workspace and report data within 90 days unless the law requires us to keep it.

## 10. Your choices
- **Disconnect an account** at any time from ${NAME}, or by removing ${NAME} from the connected apps settings on that platform. We will stop using it and delete the stored token.
- **Access, correct or delete** your information by emailing ${EMAIL}. We respond within 30 days.

## 11. Children
${NAME} is for businesses and is not directed to children under 13. We do not knowingly collect their information.

## 12. Changes
We may update this policy. The date at the top shows the latest version. For material changes, we will notify account holders.

## 13. Contact
${NAME}, ${LEGAL_MAILING_ADDRESS}

Email: ${EMAIL}
`;
