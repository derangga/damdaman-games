# Production setup: Dam-daman

This guide sets up everything the first production deploy needs: a GitHub OAuth app, a Google OAuth client and a Cloudflare API token. It ends with the first deploy and a check that sign-in works.

Production runs at `https://damdaman.rangga.site`. The zone `rangga.site` must already be in your Cloudflare account. The consoles of Google, GitHub and Cloudflare change their labels now and then, so follow the names in quotes, not where a button sits.

Never paste a secret into an issue, a chat or a commit. Each one below is shown once. Copy it straight into a password manager, then into the places listed in [Save the values](#4-save-the-values).

## 1. Cloudflare: account ID and API token

You need two values: the account ID and an API token.

### Find the account ID

1. Open the [Cloudflare dashboard](https://dash.cloudflare.com) and choose the account that holds `rangga.site`.
2. Open "Workers & Pages". The account ID is in the right-hand column. It also appears in the dashboard URL after `/`.

### Create the API token

1. Open "Manage Account", then "Account API tokens", then "Create Token". Choose "Create Custom Token".
2. Name it `damdaman-deploy`.
3. Add these permissions. The names follow Alchemy's documentation. Cloudflare may word them slightly differently.

   | Scope   | Permission                                                                                 |
   | ------- | ------------------------------------------------------------------------------------------ |
   | Account | Workers Admin (see note 4)                                                                 |
   | Account | D1: Edit                                                                                   |
   | Account | Workers Tail: Read                                                                         |
   | Account | Account Settings: Edit                                                                     |
   | Account | Secrets Store: Edit                                                                        |
   | Account | Workers KV Storage: Edit, Workers R2 Storage: Edit, Queues: Edit, Pages: Edit (see note 1) |
   | Zone    | Zone: Read                                                                                 |
   | Zone    | DNS: Edit                                                                                  |

4. Under "Account Resources", choose your account. Under "Zone Resources", choose "Specific zone" and then `rangga.site`.
5. Create the token and copy it. Cloudflare shows it once.
6. Check it by running `curl -H "Authorization: Bearer <token>" https://api.cloudflare.com/client/v4/user/tokens/verify`. The answer should say `"status":"active"`. An account-owned token can answer on `/accounts/<account id>/tokens/verify` instead.

Notes:

1. The KV, R2, Queues and Pages permissions are in Alchemy's own example token. This app does not use R2, Queues or Pages. Start with the full list so the first deploy does not fail. After a deploy works, remove what you do not need and deploy again.
2. The zone permissions are for the custom domain: Alchemy adds the DNS record and the certificate. This is an expectation, not something tested here. If the first deploy fails with a 403 that names a permission, add that permission.
3. Alchemy can also create the token from the command line: `alchemy provider cloudflare token --name damdaman-deploy --account-id <account id>`. It asks for your Global API Key and email, and it does not store them. A token made this way has no zone restriction unless you choose one.
4. Pick "Workers Admin" (called "Workers Scripts Write" in older consoles), not "Workers Editor". Workers Editor cannot create a Worker, so a first deploy fails with `Forbidden: No access to the specified resource` when it uploads the Worker.

## 2. GitHub: OAuth app

Make this app only for production. The local app keeps its own client ID and secret.

1. Open GitHub, then "Settings", "Developer settings", "OAuth Apps", "New OAuth App".
2. Fill in:
   - "Application name": `Dam-daman`
   - "Homepage URL": `https://damdaman.rangga.site`
   - "Authorization callback URL": `https://damdaman.rangga.site/auth/github/callback`

   The callback URL must match exactly, with no trailing slash. Leave "Enable Device Flow" off.

3. Choose "Register application".
4. Copy the "Client ID".
5. Choose "Generate a new client secret" and copy it. GitHub shows it once.

The app asks GitHub for the `read:user` and `user:email` scopes, and nothing else.

## 3. Google: OAuth client

Make a separate client for production here too.

1. Open the [Google Cloud console](https://console.cloud.google.com) and create a project named `damdaman`, or choose an existing one.
2. Open "APIs & Services", then "OAuth consent screen" (newer consoles call it "Google Auth Platform"). Set up:
   - App name `Dam-daman`, and your email as the support email and developer contact.
   - Audience "External".
   - Authorized domain `rangga.site`.
   - "Application privacy policy link" `https://damdaman.rangga.site/privacy`. The page is public and works without signing in. Google asks for it, and it must be on an authorized domain.
3. Publish the app: set the publishing status to "In production". While it is in "Testing", only the test users you list can sign in. The app asks for `openid`, `email` and `profile`, which are basic scopes. Google does not review an app that asks for nothing more.
4. Open "Credentials" (or "Clients"), then "Create credentials" and "OAuth client ID". Choose the type "Web application" and name it `Dam-daman production`.
5. Under "Authorized redirect URIs", add `https://damdaman.rangga.site/auth/google/callback`. It must match exactly. The app starts the sign-in on the server, so "Authorized JavaScript origins" can stay empty.
6. Choose "Create". Copy the "Client ID" and the "Client secret".

## 4. Save the values

You now have eight values.

| Value                         | Where it came from |
| ----------------------------- | ------------------ |
| Cloudflare account ID         | Step 1             |
| Cloudflare API token          | Step 1             |
| GitHub client ID and secret   | Step 2             |
| Google client ID and secret   | Step 3             |
| `APP_DOMAIN` and `APP_ORIGIN` | Not secret         |

Put them in two places.

### On your computer, for a deploy from your laptop

1. Copy the example file: `cp .env.prod.example .env.prod`. Git ignores `.env.prod`.
2. Fill in the four OAuth values. `APP_DOMAIN` and `APP_ORIGIN` are already right.
3. The Cloudflare values go in your shell, not in the file. Run `export CLOUDFLARE_API_TOKEN=...` and `export CLOUDFLARE_ACCOUNT_ID=...` in the terminal where you deploy.

### In GitHub, for the deploy workflow

1. Open the repository, then "Settings", "Environments", "New environment". Name it `prod`. Add yourself under "Required reviewers" if you want to approve each deploy.
2. Under "Environment variables", add `APP_DOMAIN` (`damdaman.rangga.site`) and `APP_ORIGIN` (`https://damdaman.rangga.site`).
3. Under "Environment secrets", add:

   | Secret name                  | Value                      |
   | ---------------------------- | -------------------------- |
   | `CLOUDFLARE_API_TOKEN`       | The token from step 1      |
   | `CLOUDFLARE_ACCOUNT_ID`      | The account ID from step 1 |
   | `OAUTH_GITHUB_CLIENT_ID`     | GitHub client ID           |
   | `OAUTH_GITHUB_CLIENT_SECRET` | GitHub client secret       |
   | `GOOGLE_CLIENT_ID`           | Google client ID           |
   | `GOOGLE_CLIENT_SECRET`       | Google client secret       |

   GitHub refuses secret names that start with `GITHUB_`. That is why the two GitHub ones start with `OAUTH_`. The workflow maps them back.

## 5. First deploy

Do the first deploy from your laptop. It creates the state store in your Cloudflare account, and CI then reads the same store.

1. Open the Nix shell with `nix develop`, then run `bun install` if you have not.
2. Export the two Cloudflare values (step 4).
3. Run `bun run deploy:prod`. It builds the site, then deploys the `prod` stage. Answer the prompts.
4. Wait for the end of the output. It prints the stack outputs, with the `api` address. It should be `https://damdaman.rangga.site`. DNS and the certificate can take a few minutes.

After that, the "Deploy production" workflow in the Actions tab does the same from GitHub.

## 6. Check it

1. Open `https://damdaman.rangga.site`. The landing page shows "Continue with Google" and "Continue with GitHub".
2. Sign in with each one. Each returns you to the lobby.
3. Open `https://damdaman.rangga.site/privacy` while signed out. It shows the privacy policy, and the link on the Google consent screen opens the same page.
4. Run `curl -i -X POST https://damdaman.rangga.site/auth/dev`. It must answer 404. The dev sign-in route does not exist on a deployed stage.

## Later: Workers Paid and a dedicated domain

Production runs on the Workers Free plan for now. The Free plan caps Durable Object requests at 100,000 a day, and each WebSocket message counts, so a busy day can make requests fail. When the game has many players, move the account to Workers Paid in the Cloudflare dashboard (Workers & Pages, then Plans) and set `APP_DOMAIN` to the dedicated domain. This is a billing step, not a deploy, and the limits lift at once.

The rate limits (sockets and invites) are in the Worker and the User object, so they ship with every deploy. If the first deploy on the Free plan rejects a rate-limit binding, the plan is the cause. Each limit is counted per Cloudflare location and is approximate, so treat it as a brake on abuse. To check the socket limit, open `/ws/lobby` more than 60 times in a minute: the socket closes with code 4029.

## When something fails

| What you see                                                    | Cause                                                                | Fix                                                                                         |
| --------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Google says `redirect_uri_mismatch`                             | The redirect URI in the client differs from the one the app sends    | Copy `https://damdaman.rangga.site/auth/google/callback` exactly, with `https` and no slash |
| GitHub says the `redirect_uri` is not associated with the app   | The callback URL in the OAuth app is different                       | Set it to `https://damdaman.rangga.site/auth/github/callback`                               |
| Google shows "Access blocked" or only some accounts can sign in | The consent screen is still in "Testing"                             | Publish it to "In production" (step 3)                                                      |
| One provider has no button or no route                          | Its client ID or secret was empty during the deploy                  | Fill both values, then deploy again. A deploy with an empty value removes that provider.    |
| The deploy fails with a 403 that names a permission             | The Cloudflare token lacks it                                        | Add that permission to the token, then deploy again                                         |
| The deploy fails on the domain or the zone                      | `rangga.site` is not in this account, or the token has no zone scope | Check the zone is in the same account, and the token covers it (step 1)                     |
| The site shows the `workers.dev` address, not the domain        | `APP_DOMAIN` was empty during the deploy                             | Fill `APP_DOMAIN` in `.env.prod` or the GitHub variable, then deploy again                  |
| Signed in, then signed out at once                              | A cookie is blocked or the origin differs                            | Check `APP_ORIGIN` is exactly `https://damdaman.rangga.site`                                |

## Rotate a secret

1. Make a new secret in the provider's console. For Cloudflare, create a new token before you delete the old one.
2. Replace the value in `.env.prod` and in the GitHub environment.
3. Run the deploy again. Alchemy binds the new value to the Worker.
4. Delete the old secret in the provider's console.
