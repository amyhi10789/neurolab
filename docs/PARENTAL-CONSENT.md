# Before inviting children to NeuroLab

## Development status

This is a local development flow. Signup asks for username and password, then names and birthday. The browser checks the birthday before requesting email addresses. The server checks the birthday and temporarily holds the names, birthday and contact information while awaiting approval. At approval, the server saves the names, birthday and guardian address in a private profile and indexes linked accounts by a hash of the guardian address. The under-13 route clears the fields after sending the guardian request and retains a tab-scoped flag. Children can keep using the guest workspace.

The student can update their name in Account settings. Birthday corrections require approval from the linked guardian. At 13 the student sees an in-app banner until they verify a personal address. Verification removes the guardian contact from the profile and the account from the guardian's recovery list. Password reset and settings links last 30 minutes and expire on server restart.

## Testing the email links

1. Follow [local email setup](README.md#local-email-setup) and use an adult-controlled inbox as the guardian. Use a dedicated sender that accepts replies.
2. Choose an available username and password, enter sample names and a birthday under 13, then enter the guardian address. No child email or verification code is needed.
3. The link opens the review page and shows the requested username. Opening the link alone has no effect. Declining drops the request. Approval reserves the username and activates sign-in. A confirmation goes to the guardian. If delivery fails, retry on the review page.
4. Log in with the original username and password. Pending permission requests store an Argon2id verifier in memory. Approval places that verifier and an account ID in the private Firestore registry. At first login the server verifies the password, creates the Firebase user with an internal, non-deliverable identifier and replaces the verifier with the account ID. The guardian address is never used as the child's login. Use **Forgot password?** with the guardian email. Each linked username receives its own private reset link in the same message. Older child accounts must first link a guardian from Account settings.
5. The parent link expires after 24 hours. Pending requests live in server memory and are pruned on later requests or cleared on restart. Local links only work on the host computer. A hosted test needs a trusted NEUROLAB_PUBLIC_URL and a single backend shared by both browsers.

## Release limits

Review [16 CFR § 312.5](https://www.ecfr.gov/current/title-16/chapter-I/subchapter-C/part-312/section-312.5) and [FTC guidance](https://www.ftc.gov/business-guidance/resources/complying-coppa-frequently-asked-questions) with qualified counsel. Email with additional confirmation is conditional on how personal information is used and disclosed. Access to an inbox does not establish guardianship. The current flow asks for a username before age screening, processes credentials before parental approval and lacks durable consent records, automatic withdrawal, and server-enforced registration. A new tab, false birthdate or direct Firebase call can bypass the UI. Current cloud rules enforce ownership only.

Monitor the dedicated mailbox for requests to withdraw, inspect or delete information. Verify the requester and handle access and deletion separately for accounts, cloud projects and correspondence. The legacy [family review utility](../tools/legacy/family_review.py) is only for previously managed family logins. It cannot revoke these new child accounts. Do not invite children before resolving these issues.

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
