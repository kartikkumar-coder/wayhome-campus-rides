# Supabase setup for Wayhome

This connects the GitHub Pages frontend to shared authentication and ride data. No AWS account or local build is needed.

## 1. Create a Supabase project

Create a project in Supabase and keep the database password private. From **Project Settings → API**, copy:

- The **Project URL**.
- The **Publishable key** (recommended), or the legacy **anon** key.

Do not copy a **Secret** or service_role key into the browser, GitHub, this repository, or this chat.

## 2. Install the database schema

1. Open **SQL Editor → New query** in the Supabase dashboard.
2. Open supabase/schema.sql from this repository and run the whole file.
3. The schema already allows the official KIIT email domain, kiit.ac.in. No extra SQL is needed for KIIT accounts.
4. If the official campus domain changes or you need to allow an additional domain, run this query with the official domain(s), without @:

\`\`\`sql
update public.app_config
set value = '["kiit.ac.in"]'::jsonb,
    updated_at = now()
where key = 'campus_email_domains';
\`\`\`

For multiple official domains, list them all, for example '["kiit.ac.in","additional.official.domain"]'::jsonb. Add subdomains separately. The site checks the domain on sign-up, and the database trigger checks it again.

## 3. Enable KIIT Google sign-in (recommended)

Wayhome now offers **Continue with KIIT Google account**. This verifies the account through Google and avoids a confirmation email to the campus inbox. Keep the database domain check in place; it rejects accounts outside the configured campus domain.

1. In Google Cloud Console, create a **Web application** OAuth client under Google Auth Platform.
2. Add this **Authorized JavaScript origin**:
   `https://kartikkumar-coder.github.io`
3. In Supabase, open **Authentication → Sign In / Providers → Google** and copy the callback URL shown there. Add that exact URL as an **Authorized redirect URI** on the Google OAuth client. It looks like `https://<project-ref>.supabase.co/auth/v1/callback`.
4. Copy the Google OAuth client ID and secret into the Supabase Google provider settings and enable the provider. Do not put the client secret in GitHub, this repository, or frontend config.
5. In Supabase **Authentication → URL Configuration**, set the **Site URL** to:
   `https://kartikkumar-coder.github.io/wayhome-campus-rides/`
   Add that same URL to **Redirect URLs** if it is not already listed.

Supabase's default email sender is restricted to project organization team addresses and has a very low rate limit. A custom SMTP sender would need to be accepted by KIIT mail; Google sign-in avoids sending that confirmation email. Email/password signup remains available only when email delivery works.

## 4. Configure the GitHub Pages build

In the GitHub repository, open **Settings → Secrets and variables → Actions → Variables** and add:

| Variable | Value |
| --- | --- |
| SUPABASE_URL | Supabase Project URL |
| SUPABASE_ANON_KEY | Supabase Publishable key or legacy anon key |
| CAMPUS_EMAIL_DOMAINS | Optional override: comma-separated domain list, without @. Defaults to kiit.ac.in. |

These are public frontend values; the Pages workflow places them in the generated config.js. The build defaults the campus domain to kiit.ac.in, so CAMPUS_EMAIL_DOMAINS is optional. Keep any Supabase Secret or service_role key out of this list.

After adding or changing variables, run **Actions → Publish Wayhome to GitHub Pages → Run workflow** to rebuild the site; saving variables alone does not update the published site. A push to main also starts this workflow. If the variables are absent, the sample board still works and the workflow warns that live accounts are not configured. After the workflow succeeds, reload the Pages URL.

## 5. Walk through a real shared ride

Use two different accounts on the allowed campus domain and separate browser sessions:

1. Create an account, open the emailed confirmation link, and return to Wayhome.
2. Post a ride from the first account.
3. Request its seat from the second account and agree to the pickup and contact consent.
4. Approve the request from the host account.
5. Verify that the seat count changes and the host/rider email addresses are visible only to confirmed participants.
6. Try a cancellation and submit a report.

Reports are stored in public.ride_reports. Campus organizers review them in the Supabase dashboard; the prototype does not include an administrator portal.

## Troubleshooting

- **Live setup note on the sign-in screen:** Check that SUPABASE_URL and SUPABASE_ANON_KEY are set as GitHub Actions variables, then rerun the Pages workflow.
- **Google sign-in says the provider is disabled:** Enable Google under Supabase Authentication → Sign In / Providers and add the matching Google OAuth client ID and secret.
- **OAuth returns to the wrong page:** Add the exact Pages URL to Supabase Authentication → URL Configuration → Redirect URLs, then redeploy and hard-refresh.
- **Signup is rejected for the domain:** Check the exact domain of the campus email and the campus_email_domains JSON array.
- **No confirmation email arrives:** The built-in sender is limited to Supabase organization members; configure custom SMTP for KIIT student and judge addresses.
- **Old static files appear:** Hard refresh the Pages site. The service worker cache is versioned on releases.
- **Database calls are denied:** Confirm the full schema ran successfully and the Supabase email confirmation is enabled and the Site URL is set to the Pages address.
