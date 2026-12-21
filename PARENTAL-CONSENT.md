# Before inviting children to NeuroLab

## Development status

This is a local development flow. Signup sends a verification code before age is known. The browser checks the birthday before Firebase registration. Names and birthday stay in the form. The under-13 route clears the fields after sending and retains a tab-scoped flag. Children can keep using the guest workspace.

## Testing the email links

1. Follow [local email setup](README.md#local-email-setup) and use two distinct, adult-controlled inboxes. A server can alternatively set NEUROLAB_SMTP_HOST, NEUROLAB_SMTP_USER, NEUROLAB_SMTP_PASSWORD and NEUROLAB_MAIL_FROM privately for TLS on port 465. Use a dedicated public sender that accepts replies.
2. Verify the first email, enter a test birthday under 13, and send the approval request to the second email. The initial code expires in ten minutes with five attempts. The verification ticket lasts fifteen minutes. Keep the server running.
3. The email link opens NeuroLab and displays a masked child address. Opening the page does not approve anything. Declining drops the pending request. Approving reserves the username in Firestore, sends a confirmation to the adult and emails the child a link to Log in. If a notification fails, retry on the parent page. The approval remains valid. SMTP acceptance does not guarantee inbox delivery.
4. The child signs in with the email and password they originally chose. The local server processes the password at the permission request and stores only an Argon2id verifier in memory while permission is pending. Once approved, a private Firestore record keyed by a digest of the normalized email holds the verifier, reserved username and UID until first login. The server checks the password on that login and creates the Firebase user. It replaces the record with the UID for approval checks. Browser clients cannot read these collections. A forgotten password before first login needs administrator help.
5. The parent link expires after 24 hours. Pending requests live in server memory and are pruned on later requests or cleared on restart. Local links only work on the host computer. A hosted test needs a trusted NEUROLAB_PUBLIC_URL and a single backend shared by both browsers.

## Release limits

Review [16 CFR § 312.5](https://www.ecfr.gov/current/title-16/chapter-I/subchapter-C/part-312/section-312.5) and [FTC guidance](https://www.ftc.gov/business-guidance/resources/complying-coppa-frequently-asked-questions) with qualified counsel. Email with additional confirmation is conditional on how personal information is used and disclosed. Access to an inbox does not establish guardianship. The current flow collects email and username before age screening, processes credentials before parental approval and lacks durable consent records, automatic withdrawal, and server-enforced registration. A new tab, false birthdate or direct Firebase call can bypass the UI. Current cloud rules enforce ownership only.

Monitor the dedicated mailbox for requests to withdraw, inspect or delete information. Verify the requester and handle access and deletion separately for accounts, cloud projects and correspondence. The legacy family_review.py utility is only for previously managed family logins. It cannot revoke these new child accounts. Do not invite children before resolving these issues.

The [sample code screens](http://localhost:8000/?signupPreview=1) cannot grant permission.

## Proposed family flow

1. Keep guest building available. Before publishing, audit all guest network requests, logs, training inputs and persistent identifiers. Avoid collecting contact details or free text from children to start enrollment.
2. Offer a parent or guardian setup route. The adult starts it directly, reviews a short privacy notice and supplies their own contact information. Decide which markets and ages the service will serve and have the flow reviewed for those jurisdictions. For US audiences, review the [FTC COPPA guidance](https://www.ftc.gov/business-guidance/resources/complying-coppa-frequently-asked-questions), including its rules for child-directed services and limits on collection before consent.
3. Verify the adult's email. Only add phone verification if needed for a documented reason. Explain who receives the number, why it is needed and any messaging costs before sending an SMS. A correct code demonstrates control of a contact method. It does not establish guardianship or give permission.
4. Give the adult direct notice covering the operator, contact information, data collected, purposes, providers, sharing, retention and deletion. Choose a verifiable parental consent method with privacy counsel. Obtain separate consent for disclosures where required. Provide a decline path back to guest mode. Do not treat a checkbox, age entry or OTP as verified parental consent.
5. After consent, let the parent create a child profile with a non-identifying nickname. Prefer an age band only if genuinely necessary. Leave legal names, exact age, child's phone and child's email out of the proposed profile. Keep projects private.
6. Give parents a dashboard to review and delete records, revoke consent and stop further collection. Specify deletion deadlines for pending requests, inactive accounts, logs and backups before launch. Cover existing accounts and school use separately.

## Engineering checklist before launch

- Choose a transactional email provider and server-side verification service. Confirm costs, data processing terms and deletion policies. Review [Firebase phone auth](https://firebase.google.com/docs/auth/web/phone-auth) and [SMS limits](https://firebase.google.com/docs/auth/limits) before authorizing billing. Configure the production domain, abuse checks, SMS regions and spending alerts.
- Replace the sample screens with a separate server-managed flow. Bind single-use challenges to a pending enrollment, contact and purpose. Limit retries, resends and lifetime. Never return real codes to the browser or log them. Keep provider credentials on the server.
- Record notice version, scope, time, verification reference and revocation status server-side. Minimize evidence retained. Prevent clients from issuing or changing grants. Check grants in Firestore rules and the training backend. Current owner-only rules do not enforce consent.
- Test denial, expiry, replay, changed contacts, revoked consent, direct requests bypassing the UI, deletion and parent access across families. Set a retention policy for unused approvals and verifiers. Confirm the final design limits collection before approval. Remove the preview from public builds.
