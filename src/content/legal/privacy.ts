// TODO(legal): name the operating company
import { LEGAL_MAILING_ADDRESS, LEGAL_SUPPORT_EMAIL } from "./constants";
import { getPlatformBrand } from "@/lib/platform/brand";

const EMAIL = `[${LEGAL_SUPPORT_EMAIL}](mailto:${LEGAL_SUPPORT_EMAIL})`;
const NAME = getPlatformBrand().name;
const SITE = getPlatformBrand().url;

// Markdown body of the MagnetOS Privacy Policy (title + date live in the page header).
export const PRIVACY_MARKDOWN = `
${NAME} ("we", "us") is a marketing operations platform based in Mesa, Arizona. This policy explains what information we collect, how we use it, and the choices you have.${SITE ? ` Our site is ${SITE}.` : ""}

Questions? Email ${EMAIL}.

## 1. Who this applies to
- **Agency users:** people on our team who sign in to ${NAME}.
- **Client users:** business owners and their staff who use a ${NAME} workspace.
- **Connected account holders:** anyone who connects a social, blog or business account to ${NAME} so we can publish on their behalf.

## 2. Information we collect
- **Account details:** name, email address, business name, phone number, role.
- **Client workspace content:** tasks, notes, files, messages, brand details, and content drafts you or we create in ${NAME}.
- **Connected account data:** when you connect an account (for example LinkedIn, Facebook, Instagram, X, WordPress.com, Blogger, Pinterest, TikTok or YouTube), we receive an access token and basic profile details such as the account name, ID and profile image. We only request the permissions needed to publish content you approve and to show basic post results.
- **Usage data:** log-ins, device and browser type, IP address, and pages visited, used to keep the service secure and working.

We do not collect or store your passwords for third-party platforms when you connect through OAuth. We never sell personal information.

## 3. How we use information
- To provide and support ${NAME}.
- To create, schedule and publish content to the accounts you connect, only when the content has been approved by you or an authorized member of your team.
- To show post status and basic performance results.
- To keep the service secure, prevent abuse, and fix problems.
- To contact you about your account or service.

## 4. Third-party platforms
When you connect an account, we use that platform's official API. The platform's own terms and privacy policy also apply, including:
- Google (Blogger, YouTube): https://policies.google.com/privacy. ${NAME}'s use of information received from Google APIs follows the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.
- Meta (Facebook, Instagram): https://www.facebook.com/privacy/policy
- LinkedIn: https://www.linkedin.com/legal/privacy-policy
- X: https://x.com/en/privacy
- WordPress.com (Automattic): https://automattic.com/privacy
- Pinterest: https://policy.pinterest.com/privacy-policy
- TikTok: https://www.tiktok.com/legal/privacy-policy

We use data from these platforms only to provide the publishing features you asked for. We do not use it for advertising, we do not sell it, and we do not use it to train general-purpose AI models.

## 5. AI features
${NAME} includes AI tools that help draft content. Content you enter may be processed by our AI service providers to produce results for you. We do not allow those providers to use your content to train their models.

## 6. Sharing
We share information only:
- with service providers that host or run ${NAME} for us, under confidentiality terms;
- with the platforms you choose to publish to;
- if required by law; or
- in a business transfer, with notice to you.

## 7. Storage and security
Access tokens and credentials are stored encrypted. Access is limited to people who need it. No system is perfectly secure, but we work to protect your information.

## 8. Retention
We keep information while your account or workspace is active. When a client leaves, we disconnect their accounts and delete their access tokens, and we delete or return their workspace data within 90 days unless the law requires us to keep it.

## 9. Your choices
- **Disconnect an account** at any time from ${NAME}, or by removing ${NAME} from the connected apps settings on that platform. We will stop publishing and delete the stored token.
- **Access, correct or delete** your information by emailing ${EMAIL}. We respond within 30 days.

## 10. Children
${NAME} is for businesses and is not directed to children under 13. We do not knowingly collect their information.

## 11. Changes
We may update this policy. The date at the top shows the latest version. For material changes, we will notify account holders.

## 12. Contact
${NAME}, ${LEGAL_MAILING_ADDRESS}

Email: ${EMAIL}
`;
