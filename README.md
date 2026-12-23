# NeuroLab

NeuroLab is a visual neural network builder for students. Train and Test normally run on the student's device in a background worker. The PyTorch preview still shows the Python equivalent of the blocks. TensorFlow.js and PyTorch can give different numerical results.

### Hybrid training

The worker loads only the selected dataset. Larger models try WebGPU, then WebGL for convolutions or WebAssembly for other models, with CPU as the local fallback. Small numerical models start on CPU. The worker holds the weights for testing until you change the model, start a new run or leave the page.

If local training cannot start, the app can send the model settings and dataset ID to the PyTorch server. Invalid stacks stay in the editor. A run that has already reported progress won't silently start over. On the shared Render service, models estimated above 64 MiB stay on-device. Memory estimates are approximate. For large image models, try reducing batch size in Advanced mode or pooling before Flatten.

Serve `vendor/`, `browser-data/`, `browser-trainer.js` and `training-worker.js` alongside the app. Run `python export_datasets.py` after changing datasets. The two image datasets use separate byte files and load in batches during training. To exercise the server path, set `window.NEUROLAB_BROWSER_TRAINING = false` before pressing Train.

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

**Join NeuroLab** asks for a username and password, then first name, last name and birthday. The browser uses the birthday to choose the next screen. The server checks the birthday too. It holds names and birthday in memory during signup and stores them in a private profile at confirmation or approval. The first page checks the private Firestore registry and pending requests for the username. A Firestore transaction reserves it at confirmation or approval. Capitalization does not change ownership.

At age 13 or older, enter an email to receive a one-time confirmation link. The server keeps a temporary password verifier. Open the latest link and enter the original password to create the account and sign in. Opening the link alone does not register anyone. Existing users log in with their username and password. The server retrieves the Firebase identifier privately and checks credentials with [Firebase password sign-in](https://firebase.google.com/docs/reference/rest/auth#section-sign-in-email-password) before the browser establishes the Firebase session.

For children under 13, enter only a guardian email. The guardian reviews the username and approves or declines the request. Approval activates login with the original username and password. The guardian receives password reset links. See [the development limitations](docs/PARENTAL-CONSENT.md).

Guest projects only exist in the open workspace. Signing in from the workspace saves the current project. Returning home discards a guest project.

From **Log in → Forgot password?**, enter your email or the approved guardian address. One message contains a separate link for each matching username. Choose the correct account and enter a new password twice. Recovery also works between approval and a child's first login.

Open **Profile → Account settings** to edit names, birthday and eligible personal email. Enter the current password to save. A guardian must confirm birthday changes on managed accounts. Older accounts may need to supply missing details first. Older child accounts must link a guardian before email recovery works.

At 13, a banner stays visible until the student verifies a personal email. The guardian continues receiving resets until the switch. Email changes require confirmation in the new inbox. Recovery and settings links expire after 30 minutes or when the server stops. Open them on the computer running NeuroLab during local testing.

During local testing, open confirmation and parent links on the computer running the server. Both expire after 24 hours or when the server stops. For a hosted test, configure `NEUROLAB_PUBLIC_URL` with the trusted HTTPS origin serving the app and signup API. This setting alone does not publish the server.

### Local account setup

Install the dependencies in `requirements.txt`. The project ID in `signup_registry.py` must match `firebase-config.js`. Keep credentials outside the repository. Use a dedicated server identity with Firebase Authentication user creation, lookup and update (`firebaseauth.users.update`) and Firestore document get, create, update and transaction permissions. Firestore IAM applies to the entire database. Client rules must keep `usernames`, `approvedSignups`, `accountProfiles` and `guardianAccounts` private. The account service uses [Google Cloud CLI impersonation](https://docs.cloud.google.com/docs/authentication/use-service-account-impersonation) for local development.

On this Windows setup the server checks `%LOCALAPPDATA%\NeuroLab\signup\application_default_credentials.json` unless `GOOGLE_APPLICATION_CREDENTIALS` is set. To renew the local credential in a dedicated PowerShell session with Google Cloud CLI installed:

```powershell
$env:CLOUDSDK_CONFIG = Join-Path $env:LOCALAPPDATA 'NeuroLab\signup'
gcloud auth application-default login --impersonate-service-account=neurolab-account-signup@neurolab-dcdc8.iam.gserviceaccount.com --disable-quota-project
```

Run `python signup_registry.py` to reserve valid existing display names by UID before enabling new registrations. The import skips unnamed accounts and stops on conflicting names. New usernames are claimed using Firestore transactions, including at approval for child accounts. Raw passwords must never be logged. Use HTTPS outside loopback.

Availability checks reveal whether a username is taken or an email has an account. The local server limits attempts per IP and across the process. Review this privacy tradeoff and add shared abuse protection before public deployment.

### Local email setup

1. Create a dedicated Gmail mailbox for NeuroLab. It will be visible to recipients. Monitor it for questions, withdrawals and deletion requests. Never use a personal or private review address as the sender.
2. Enable [2-Step Verification](https://myaccount.google.com/security) for that account, then generate a [Google app password](https://myaccount.google.com/apppasswords). See [Google's instructions](https://support.google.com/accounts/answer/185833) if this is missing.
3. On Windows open **Start NeuroLab with email.cmd** in the repository. Wait for **Server ready**, enter the dedicated Gmail address and app password, then choose **Check sender and start**. The launcher checks SMTP login and keeps the password in the current server process only. It does not send test mail. Once **Gmail connected** appears, use the address in the setup window. Minimize that window to keep NeuroLab running. Closing it stops the server. The port is normally 8000, or 8001 if 8000 was busy. Different ports have separate browser login sessions.
4. Test with adult-controlled inboxes only. Registration, recovery and email confirmations require a configured sender. Login and guest building still work without one.

**Development only.** The server uses single-process in-memory verification. The UI flow does not enforce signup policy on direct Firebase requests. Do not launch for children before reviewing [consent and access requirements](docs/PARENTAL-CONSENT.md).

Guests can build and train without an account. Their open project exists only in memory. The editor warns before leaving. Closing or refreshing a tab uses the browser’s own warning, which browsers can skip. A guest who signs in or creates an account in the same tab keeps the open project. Wait for **Saved to account** before closing the page.

Signed-in projects live in Cloud Firestore. Open the profile menu to access **My projects** or **Log out**. Firebase remembers your session in this browser across refreshes and restarts. Log out on shared devices. Clearing site data or revoking a session requires signing in again. The previous local database and browser saves are no longer read or written. Older projects are not automatically imported.

### Set up a new Firebase project

1. Open the [Firebase console](https://console.firebase.google.com/). Create a project and choose a name. Analytics is optional. Record the unique project ID.
2. On Project overview choose **Add app → Web** (the </> icon). Give the web app a nickname and click **Register app**. Skip Firebase Hosting for now. You can find the config later in **Project settings → General → Your apps → SDK setup and configuration → Config**.
3. Copy just the public `apiKey` and `projectId` strings from the web app configuration into [firebase-config.js](firebase-config.js). The frontend loads the [Firebase Auth web SDK](https://firebase.google.com/docs/auth/web/auth-state-persistence) from Google and uses it for sign-in and the [Firestore REST API](https://firebase.google.com/docs/firestore/use-rest-api).
4. In **Build → Authentication**, click **Get started**. Under **Sign-in method** choose **Email/Password**, enable the password option, and save. Leave email-link sign-in off. The form asks for at least 12 characters at sign-up. You can enforce the same minimum in Authentication settings. NeuroLab sends its own reset messages through the configured sender.
5. In **Build → Firestore Database** click **Create database**. Choose Standard edition, the default database ID `(default)`, a suitable region and production mode. Do not use test mode.
6. In **Firestore Database → Rules**, replace the initial rules for this new database with [firestore.rules](firestore.rules) and click **Publish**. This allows access to a user's own `users/{uid}/projects/{projectId}` documents only. The local file has no effect until published. For an existing database, merge rules carefully and check for broader grants.
7. Launch NeuroLab using the local command above. Reload after editing the configuration. Start a new guest project, add a block, choose **New project**, then click outside the save prompt. Confirm the editor stays open with the block in place. Use **Log in → Create account** with a test email you control. Confirm the project saves and appears in My projects. Check Authentication → Users and Firestore → Data.
8. Log out and confirm the project disappears. Sign in again and open it. Check **Forgot password?** and a second test account. Use the Firestore Rules Playground to confirm a signed-out request and a different UID cannot read or write the first account’s document.

From the project root, run `node --test tests/test-accounts.cjs tests/test-images.cjs tests/test-profiles.cjs` and `python -m unittest discover -s tests` with the project environment active. The Python tests also need `httpx` for FastAPI’s test client. These tests require no credentials and do not verify deployed rules.

### Community projects

Choose **Publish** in the workspace or **My projects** to share a snapshot. Visitors can open the public link, inspect the blocks, train and test. Signed-in members can choose **Remix** to save a private copy. To share later edits or remove a listing, choose **Published**. Existing remixes remain independent.

The server reads the signed-in owner's saved project and writes a separate snapshot, gallery page and owner index in the private Firestore collection `communityProjects`. Keep direct client access to this collection disabled. The public API exposes project titles and block layouts. It leaves account names, contact information and chat history out. Remind students to keep identifying details out of titles.

For local chat, configure `ANTHROPIC_API_KEY` in the server environment or the ignored local `.env` file. Use the FastAPI launcher so private files stay outside the static routes. Render uses its environment settings. If the AI service is unavailable, the workspace offers built-in hints.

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

Start with **when Train clicked** from Events. Snap **Train model on** from Control beneath it. Open **Datasets** and drag a dataset into the empty slot on the orange block. Click **?** to learn what each dataset contains. To switch datasets, drop another one into the slot. Drag it back to the library to clear the slot.

Set rounds, step size and optimizer on the orange block. Snap at least one layer inside it. With all the blocks connected in one stack, click **Train model**, then edit the test inputs or choose **Next example** and click **Test**. The avatar reports the prediction.

For a first run, choose Iris Flowers and add one `nn.Linear` with 4 inputs and 3 outputs. For MNIST, use `nn.Flatten` followed by `nn.Linear` with 784 inputs and 10 outputs. The chart displays held-out loss, accuracy or R² after each round.

For Cats vs Dogs, choose Image classification and place the Cats vs Dogs dataset in the training block. Start with `nn.Flatten` followed by `nn.Linear` with 12,288 inputs (3 × 64 × 64) and 2 outputs. The bundled `data/catsdogs/cache_64.npz` supplies 2,000 training images and 398 separate test images. Keep this file in the repository. After training, select a test image and press Test to compare the prediction with its label.

California Housing downloads on first use. MNIST uses the four uncompressed files in `data/MNIST/raw/`.

The original photos are in `data/catsdogs/Cat` and `data/catsdogs/Dog`. Reprocessing them can change the image data. Restore the bundled dataset with `git restore -- data/catsdogs/cache_64.npz` if it is missing.

The backend keeps the 20 most recent server-trained models in memory. Train again after reopening a saved project or restarting the server for a server-trained model.
