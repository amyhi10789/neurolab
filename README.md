# NeuroLab

NeuroLab is a visual neural network builder for students. The browser sends your blocks and settings to a local FastAPI server, which builds a PyTorch model and streams results as it trains.

## Run locally

From the project folder in PowerShell, create a Python environment and install the dependencies once.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Start the app with the following command, leave that terminal open, and visit `http://localhost:8000`.

```powershell
.\.venv\Scripts\python.exe -m uvicorn server:app --host 127.0.0.1 --port 8000
```

The separate preview at `http://localhost:4173` also works. The preview connects to the same backend on port 8000. You can start the preview in a second terminal with `python -m http.server 4173 --bind 127.0.0.1`.

## Finding your projects

Choose a task to create a new project. Use the person icon in the upper right of the start screen or editor to open **My projects**. Each card has **Rename** and **Delete** actions. Deletion requires confirmation and is permanent. You can also rename a project in the editor header.

## Accounts and guest projects

**Join NeuroLab** starts with email, username and password. Continue checks Firebase Authentication and the private Firestore registry before sending a six-digit code. Usernames are unique across NeuroLab signups regardless of capitalization. Verification leads to the user's name and birthday, which stay in the form. Users aged 13 and older can then create an account. Existing users sign in with their email.

For children under 13, ask a parent or guardian for permission. The parent receives a private approval link. After approval the child receives an ordinary login link and uses their original email and password. The backend verifies the original password on first login, creates the Firebase user, then drops the temporary verifier. See [the development limitations](PARENTAL-CONSENT.md).

During local testing, open the parent link on the computer running the server. It expires after 24 hours or when the server stops. For a hosted test, configure `NEUROLAB_PUBLIC_URL` with the trusted HTTPS origin serving the app and signup API. This setting alone does not publish the server.

### Local account setup

Install the dependencies in `requirements.txt`. The project ID in `signup_registry.py` must match `firebase-config.js`. Keep credentials outside the repository. Use a dedicated server identity with Firebase Authentication user creation and lookup and Firestore document get, create, update and transaction permissions. Firestore IAM applies to the entire database. Client rules must keep `usernames` and `approvedSignups` private. The account service uses [Google Cloud CLI impersonation](https://docs.cloud.google.com/docs/authentication/use-service-account-impersonation) for local development.

On this Windows setup the server checks `%LOCALAPPDATA%\NeuroLab\signup\application_default_credentials.json` unless `GOOGLE_APPLICATION_CREDENTIALS` is set. To renew the local credential in a dedicated PowerShell session with Google Cloud CLI installed:

```powershell
$env:CLOUDSDK_CONFIG = Join-Path $env:LOCALAPPDATA 'NeuroLab\signup'
gcloud auth application-default login --impersonate-service-account=neurolab-account-signup@neurolab-dcdc8.iam.gserviceaccount.com --disable-quota-project
```

Run `python signup_registry.py` to reserve valid existing display names by UID before enabling new registrations. The import skips unnamed accounts and stops on conflicting names. New usernames are claimed using Firestore transactions, including at approval for child accounts. Raw passwords must never be logged. Use HTTPS outside loopback.

The first-page warning reveals whether an email has an account. The local server limits attempts per IP and across the process. Review this privacy tradeoff and add shared abuse protection before public deployment.

### Local email setup

1. Create a dedicated Gmail mailbox for NeuroLab. It will be visible to recipients. Monitor it for questions, withdrawals and deletion requests. Never use a personal or private review address as the sender.
2. Enable [2-Step Verification](https://myaccount.google.com/security) for that account, then generate a [Google app password](https://myaccount.google.com/apppasswords). See [Google's instructions](https://support.google.com/accounts/answer/185833) if this is missing.
3. On Windows open **Start NeuroLab with email.cmd** in the repository. Wait for **Server ready**, enter the dedicated Gmail address and app password, then choose **Check sender and start**. The launcher checks SMTP login and keeps the password in the current server process only. It does not send test mail. Once **Gmail connected** appears, use the address in the setup window. Minimize that window to keep NeuroLab running. Closing it stops the server. The port is normally 8000, or 8001 if 8000 was busy. Different ports have separate browser login sessions.
4. Test with adult-controlled inboxes only. Without a configured sender, new registration stops at email delivery. Login, password reset and guest building can still be used.

**Development only.** The server uses single-process in-memory verification. The UI flow does not enforce signup policy on direct Firebase requests. Do not launch for children before reviewing [consent and access requirements](PARENTAL-CONSENT.md).

Guests can build and train without an account. Their open project exists only in memory. The editor warns before leaving. Closing or refreshing a tab uses the browser’s own warning, which browsers can skip. A guest who signs in or creates an account in the same tab keeps the open project. Wait for **Saved to account** before closing the page.

Signed-in projects live in Cloud Firestore. Open the profile menu to access **My projects** or **Log out**. Firebase remembers your session in this browser across refreshes and restarts. Log out on shared devices. Clearing site data or revoking a session requires signing in again. The previous local database and browser saves are no longer read or written. Older projects are not automatically imported.

### Set up a new Firebase project

1. Open the [Firebase console](https://console.firebase.google.com/). Create a project and choose a name. Analytics is optional. Record the unique project ID.
2. On Project overview choose **Add app → Web** (the </> icon). Give the web app a nickname and click **Register app**. Skip Firebase Hosting for now. You can find the config later in **Project settings → General → Your apps → SDK setup and configuration → Config**.
3. Copy just the public `apiKey` and `projectId` strings from the web app configuration into [firebase-config.js](firebase-config.js). The frontend loads the [Firebase Auth web SDK](https://firebase.google.com/docs/auth/web/auth-state-persistence) from Google and uses it for sign-in and the [Firestore REST API](https://firebase.google.com/docs/firestore/use-rest-api).
4. In **Build → Authentication**, click **Get started**. Under **Sign-in method** choose **Email/Password**, enable the password option, and save. Leave email-link sign-in off. The form asks for at least 12 characters at sign-up. You can enforce the same minimum in Authentication settings. Review the password reset email under **Templates**.
5. In **Build → Firestore Database** click **Create database**. Choose Standard edition, the default database ID `(default)`, a suitable region and production mode. Do not use test mode.
6. In **Firestore Database → Rules**, replace the initial rules for this new database with [firestore.rules](firestore.rules) and click **Publish**. This allows access to a user's own `users/{uid}/projects/{projectId}` documents only. The local file has no effect until published. For an existing database, merge rules carefully and check for broader grants.
7. Launch NeuroLab using the local command above. Reload after editing the configuration. Start a new guest project, add a block, choose **New project**, then click outside the save prompt. Confirm the editor stays open with the block in place. Use **Log in → Create account** with a test email you control. Confirm the project saves and appears in My projects. Check Authentication → Users and Firestore → Data.
8. Log out and confirm the project disappears. Sign in again and open it. Check **Forgot password?** and a second test account. Use the Firestore Rules Playground to confirm a signed-out request and a different UID cannot read or write the first account’s document.

Run `node --test test-accounts.cjs` for simulated guest and cloud flows. These tests require no credentials and do not verify deployed rules.

### Before publishing

Use HTTPS, review authorized domains and password reset links, and serve only the frontend assets publicly. Host the PyTorch backend separately or behind the same origin. Firebase Authentication and Firestore do not host the Python trainer. Keep it on localhost until training resource limits, abuse protection and access controls are ready. Check the privacy and consent requirements for your audience before collecting student email addresses.

## Moving around the workspace

Place your pointer over a block and pinch on the trackpad to zoom around it. You can also hold Ctrl and scroll. Scroll with two fingers or drag empty space to pan. The toolbar lets you zoom around the center, click the percentage to reset to 100%, or center all blocks in view.

## Prototype features

- Numerical classification, numerical regression, and image classification project flows
- Task-specific datasets and PyTorch layer palettes
- Click-to-add and drag-and-drop blocks
- Reorder, duplicate, delete, and edit block parameters
- A `?` explainer on every model block and training control
- Live JSON model definition and account projects in Cloud Firestore
- Live checks for incompatible layer sizes, training charts and predictions on held-out examples

## Trying a model

Start with **when Train clicked** from Events. Snap **Train model with** from Control beneath it. Open **Datasets** and drag a dataset into the empty slot on the orange block. Click **?** to learn what each dataset contains. To switch datasets, drop another one into the slot. Drag it back to the library to clear the slot.

Set rounds, step size and optimizer on the orange block. Snap at least one layer inside it. With all the blocks connected in one stack, click **Train model**, then edit the test inputs or choose **Next example** and click **Test**. The avatar reports the prediction.

For a first run, choose Iris Flowers and add one `nn.Linear` with 4 inputs and 3 outputs. For MNIST, use `nn.Flatten` followed by `nn.Linear` with 784 inputs and 10 outputs. The chart displays held-out loss, accuracy or R² after each round.

For Cats vs Dogs, choose Image classification and place the Cats vs Dogs dataset in the training block. Start with `nn.Flatten` followed by `nn.Linear` with 12,288 inputs (3 × 64 × 64) and 2 outputs. The local photos supply up to 2,000 training images and 400 separate test images. After training, select a test image and press Test to compare the prediction with its label.

California Housing and MNIST download on first use. The backend keeps the 20 most recent trained models in memory. Train again after restarting the server or reopening a saved project.
