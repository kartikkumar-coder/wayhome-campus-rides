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
3. Find your institution's official email domain. Do not guess it from a sample email.
4. Run this query after replacing the example value with the real domain, without an @:

\`\`\`sql
update public.app_config
set value = '["students.example.edu"]'::jsonb,
    updated_at = now()
where key = 'campus_email_domains';
\`\`\`

For multiple official domains, list them all, for example '["students.example.edu","example.edu"]'::jsonb. Add subdomains separately. The site checks the domain on sign-up, and the database trigger checks it again.

## 3. Turn on code-based email confirmation

In **Authentication → Providers → Email**, enable email confirmations.

Wayhome asks the rider to enter a code. In **Authentication → Email Templates → Confirm signup**, use the {{ .Token }} template variable in the email body (for example, <p>Your Wayhome code is {{ .Token }}</p>). If that template only sends a link, the in-app code form will not receive a code to enter.

For dependable hackathon delivery, configure a sender email/SMTP provider and try a real signup before judging.

## 4. Configure the GitHub Pages build

In the GitHub repository, open **Settings → Secrets and variables → Actions → Variables** and add:

| Variable | Value |
| --- | --- |
| SUPABASE_URL | Supabase Project URL |
| SUPABASE_ANON_KEY | Supabase Publishable key or legacy anon key |
| CAMPUS_EMAIL_DOMAINS | Comma-separated domain list, without @ |

These are public frontend values; the Pages workflow places them in the generated config.js. Keep any Supabase Secret or service_role key out of this list.

A push to main starts **Publish Wayhome to GitHub Pages**. If the variables are absent, the sample board still works and the workflow warns that live accounts are not configured. After the workflow succeeds, reload the Pages URL.

## 5. Walk through a real shared ride

Use two different accounts on the allowed campus domain and separate browser sessions:

1. Create an account and verify the emailed code.
2. Post a ride from the first account.
3. Request its seat from the second account and agree to the pickup and contact consent.
4. Approve the request from the host account.
5. Verify that the seat count changes and the host/rider email addresses are visible only to confirmed participants.
6. Try a cancellation and submit a report.

Reports are stored in public.ride_reports. Campus organizers review them in the Supabase dashboard; the prototype does not include an administrator portal.

## Troubleshooting

- **Live setup note on the sign-in screen:** Check that all three GitHub Actions variables are spelled correctly, then rerun the Pages workflow.
- **Campus email domain has not been configured:** Set CAMPUS_EMAIL_DOMAINS in GitHub and update the SQL config row.
- **Signup is rejected for the domain:** Check the exact domain of the campus email and the campus_email_domains JSON array.
- **No code arrives:** Check spam and the Supabase email logs; configure SMTP if the default sender is rate-limited.
- **Old static files appear:** Hard refresh the Pages site. The service worker cache is versioned on releases.
- **Database calls are denied:** Confirm the full schema ran successfully and the Supabase email confirmation is complete.
