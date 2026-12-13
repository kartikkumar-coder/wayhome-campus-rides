# Wayhome

**Same way home. Better together.** Wayhome is a campus-verified departure board for students and staff sharing rides to a station or airport around term breaks.

## The problem

At term breaks, students and staff often book separate cabs to the same station or airport. Wayhome groups departures by route and time, lets verified campus riders request seats, and gives the host control over who joins.

## What is implemented

- Campus email/password accounts with Supabase’s standard email-link confirmation.
- A shared departure board backed by Supabase Postgres, not browser-local sample data.
- Destination matching with trips filtered to the rider’s selected departure window and sorted by closest time (one-hour flexibility by default).
- Ride posts with a public campus pickup point, seat count, and optional note.
- Seat requests with pickup confirmation and explicit contact-sharing consent.
- Host approval and decline, with database locking to prevent confirming more seats than were offered.
- Contact details revealed only to confirmed participants who consented.
- Ride cancellation, pending-request closure, and one report per rider per trip.
- Row-level security, server-side campus-domain enforcement, and an installable mobile web shell.
- A clearly labeled sample board for judging and preview when the live backend is not configured.

Payments and live location tracking are not part of Wayhome.

## Hosting

- **Frontend:** GitHub Pages.
- **Authentication and database:** Supabase Auth and Postgres.
- **Deploy:** GitHub Actions publishes the web frontend and generates its public configuration from GitHub repository variables.

The AWS files in the backend folder and template.yaml are legacy prototypes. They are not used by the current deployment.

## Set up the live app

The app is hosted on GitHub Pages with Supabase Auth and Postgres. For KIIT accounts, use Google sign-in so no confirmation email has to reach the campus inbox.

1. Create a Supabase project and run `supabase/schema.sql` in its SQL Editor. It already allows the official KIIT domain, `kiit.ac.in`.
2. Enable the Supabase Google provider with a Google OAuth Web client. Follow [the setup guide](docs/SUPABASE_SETUP.md#3-enable-kiit-google-sign-in-recommended); Google credentials belong in Supabase provider settings only.
3. Add `SUPABASE_URL` and `SUPABASE_ANON_KEY` as GitHub Actions variables. `CAMPUS_EMAIL_DOMAINS` is optional and defaults to `kiit.ac.in`.
4. Set the Supabase **Authentication → URL Configuration → Site URL** and Redirect URL to `https://kartikkumar-coder.github.io/wayhome-campus-rides/`.
5. Run **Actions → Publish Wayhome to GitHub Pages → Run workflow**. After it succeeds, open the site and choose **Continue with KIIT Google account**.

Keep email confirmation enabled in Supabase. Google verifies the campus account during sign-in; the app and database both enforce the allowed domain. Supabase's default email sender only sends to project organization members and has a low rate limit. Email/password signup therefore needs a working custom SMTP route. Payments and live location tracking are not part of Wayhome.

## Demo without a Supabase project

Open the [Wayhome Pages site](https://kartikkumar-coder.github.io/wayhome-campus-rides/) and choose **Explore the sample board**. The preview is fictional, browser-local, and clearly labeled. It demonstrates matching, seat requests, host decisions, cancellation, and reporting; it does not create shared real rides.

## Local preview

The frontend has no build step or third-party runtime dependency. Start it from the project directory:

\`\`\`powershell
python -m http.server 8080 --directory web
\`\`\`

Open http://localhost:8080 and choose **Explore the sample board**. For live accounts locally, create a web/config.js with the same public values as the GitHub Actions variables; do not add real keys to a commit.

## Hackathon demo flow

Use two separate KIIT Google accounts and browser sessions:

1. Show the departure board and explain the duplicate-cab problem.
2. Use the time matcher to find a close departure for the same destination.
3. From account A, post a ride with a clear public campus pickup spot and seat count.
4. From account B, request a seat and confirm the pickup point and contact-sharing consent.
5. Back on account A, confirm the request and show the seat count update.
6. On account B, show the host contact appears only after confirmation.
7. Show a report option and cancellation behavior.
8. End with the privacy boundary: campus email required, public pickup point only, no live tracking, no payments.

Keep a third account or browser ready for the sample-board flow if the Wi-Fi or email-delivery setup is unreliable. Be explicit if that backup is sample data.

## Project description

- **Problem:** Campus travelers going to the same station or airport book separate rides.
- **Solution:** A verified departure board matches shared rides by destination and departure time, confirms a public campus pickup point, and lets each host approve seat requests.
- **Who it helps:** Students and staff travelling from campus during term breaks.
- **Safety:** Confirmed campus emails, explicit pickup and contact consent, host-controlled seat approval, cancellation, and reporting.
- **Data:** Real rides are shared through Supabase; sample preview data is fictional and stays in the browser.
- **AI tools:** OpenAI Codex (AI coding assistant).
- **No payments:** Wayhome coordinates the ride; riders arrange payment outside the app.

## Privacy and operating limits

The public Pages site is a demo build. The publishable key is visible to browsers by design; database table access is revoked and the exposed database functions require a confirmed campus account. Do not expose the Supabase secret or service_role key.

The KIIT email domain kiit.ac.in is configured by default in both Supabase SQL and GitHub Actions. This is an email-domain gate, not proof of a student's identity or current enrollment. The host and riders should agree on the public pickup point and any ride cost outside Wayhome. Reports are stored for campus review; an organizer must review them in the Supabase dashboard.

The app deliberately does not collect GPS coordinates or process ride payments.
