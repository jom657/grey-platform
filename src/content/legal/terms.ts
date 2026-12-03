// TODO(legal): name the operating company
import { LEGAL_MAILING_ADDRESS, LEGAL_SUPPORT_EMAIL } from "./constants";
import { getPlatformBrand } from "@/lib/platform/brand";

const EMAIL = `[${LEGAL_SUPPORT_EMAIL}](mailto:${LEGAL_SUPPORT_EMAIL})`;
const NAME = getPlatformBrand().name;
const SITE = getPlatformBrand().url;

// Markdown body of the MagnetOS Terms of Service (title + date live in the page header).
export const TERMS_MARKDOWN = `
These terms govern your use of ${NAME}${SITE ? ` (${SITE})` : ""} ("we", "us"). By using ${NAME} you agree to them. If you use it for a business, you confirm you can bind that business.

## 1. The service
${NAME} is a platform for managing marketing work, including projects, tasks, client knowledge, AI-assisted drafting, and publishing content to accounts you connect.

## 2. Accounts
Keep your login details secure. You are responsible for activity under your account. Tell us at ${EMAIL} if you think it was accessed without permission.

## 3. Connecting third-party accounts
- You may connect only accounts you own or are authorized to manage.
- You authorize ${NAME} to publish to a connected account only the content that you or an authorized team member has approved.
- You can disconnect any account at any time (see our [Privacy Policy](/privacy)).
- Each platform's own terms apply to your use of it. We are not responsible for a platform's changes, outages, rate limits, fees or decisions to remove content or restrict an account.

## 4. Your content
You keep ownership of content you provide or approve. You give us permission to store, process and publish it as needed to run the service. You confirm you have the rights to it, and that it is accurate, lawful, and does not infringe others' rights or break platform rules.

## 5. AI-assisted content
AI tools can produce errors. You are responsible for reviewing content before approving it. We do not guarantee that content is accurate, original, or will rank or perform in any way.

## 6. Acceptable use
Do not use ${NAME} to post spam, misleading or illegal content, to harass anyone, to evade platform rules, to attempt to access others' data, or to interfere with the service.

## 7. Fees
Fees, if any, are set out in your service agreement with us. Third-party platform costs (for example API usage fees) may be passed through if agreed in writing.

## 8. Availability
We aim for reliable service but provide it "as is", without warranties of any kind, to the extent the law allows. We may change or pause features with reasonable notice where possible.

## 9. Limitation of liability
To the extent the law allows, we are not liable for indirect or consequential losses, lost profits, or loss resulting from third-party platform actions. Our total liability for any claim is limited to the fees you paid us in the 3 months before the claim.

## 10. Ending use
You may stop using ${NAME} at any time. We may suspend or end access for breach of these terms. On ending, we disconnect your accounts and handle your data as described in the [Privacy Policy](/privacy).

## 11. Changes
We may update these terms. Continued use after an update means you accept it.

## 12. Governing law
These terms are governed by the laws of the State of Arizona. Disputes will be handled in the courts of Maricopa County, Arizona.

## 13. Contact
${NAME}, ${LEGAL_MAILING_ADDRESS}

Email: ${EMAIL}
`;
