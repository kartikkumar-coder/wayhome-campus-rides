# Wayhome

**Same way home. Better together.** Wayhome is a campus-verified departure board for students and staff sharing rides to a station or airport around term breaks.

## What it does

- Presents a sample departure board for students and staff heading to the station or airport around term breaks.
- Ranks same-route sample departures against a rider's preferred time and flexibility window.
- Demonstrates ride posting, seat requests, host approval or decline, cancellation, and reporting.
- Shows a sample contact reveal only after a host confirms a seat.
- Includes a mobile-friendly installable web app shell.
- Uses fictional sample data in the browser; preview actions do not contact riders or create shared live rides.

## Hosting model

The public demo is a static site hosted by GitHub Pages. It runs the interactive sample board in the browser and does not use AWS.

**Demo limitation:** registration, real campus email verification, shared rides across browsers, and server-side trip/report records need a live backend. GitHub Pages cannot run the repository's server code. The existing AWS backend files are retained in the repository but are not part of this demo deployment.

## Deploy the demo

1. Open the repository **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.
3. The workflow at `.github/workflows/pages.yml` publishes the contents of `web/`. After it succeeds, GitHub Pages shows the public URL in Settings → Pages.

No AWS account, AWS credentials, or local build tools are needed for this demo.

## Local preview

The frontend has no build step or third-party runtime dependency. Start it from the project directory:

```powershell
python -m http.server 8080 --directory web
```

Open `http://localhost:8080` and choose **Explore the sample board** to try ride matching, seat requests, host approval, ride posting, and reporting without AWS credentials. Preview data stays in memory and disappears when you leave the preview. Real campus accounts and ride data require an AWS deployment and its generated `web/config.js`.

## Demo setup

1. Open the GitHub Pages URL and choose **Explore the sample board**.
2. Show the closest-time route matches and the time difference shown on each ride.
3. Request a seat, switch to the sample host flow, and approve or decline the request.
4. Show ride cancellation and the report option.
5. Explain that all data is fictional and preview actions stay in the browser.

## Submission materials

- Submit the GitHub repository and its Pages URL.
- Keep the demo video short: show the problem, sample ride matching, a seat request, host approval, and the report option.
- State clearly that the deployed demo uses fictional data and does not provide shared live rides.

### Project description

- **Problem:** Campus travelers heading to the same station or airport around term breaks book separate rides.
- **Idea:** A verified departure board that groups people by destination and time and helps them request a shared seat.
- **Who it helps:** Students and staff traveling from campus during term breaks.
- **Main features:** Destination/time matching, sample ride posts, seat requests, host decisions, cancellation, and reporting.
- **Hosting:** GitHub Pages serves the static interactive demo; shared live accounts and rides are not connected.
- **AI tools:** OpenAI Codex (AI coding assistant).
- **Open-source libraries:** AWS SDK for JavaScript v3 provided by the Lambda Node.js runtime; no third-party frontend runtime packages. For a longer-lived production service, pin the SDK client packages in the deployment bundle instead of relying on the runtime copy.

## Privacy in the demo

The deployed sample board uses fictional names and rides. Do not enter real student contact details. Actions in preview mode are local and are not sent to a server.

## Previous API implementation (not live in the Pages demo)

All routes require a valid Cognito ID token in the `Authorization` header.

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/trips` | List upcoming rides; optional `destination` filter. |
| `POST` | `/trips` | Post a departure and seat count. |
| `POST` | `/trips/{tripId}/requests` | Request one seat on a ride. |
| `GET` | `/trips/{tripId}/requests` | Let the host review ride requests. |
| `PATCH` | `/trips/{tripId}/requests/{riderId}` | Confirm or decline a pending request. |
| `PATCH` | `/trips/{tripId}/cancel` | Cancel an open ride as its host. |
| `POST` | `/reports` | Submit a report about a ride. |
| `GET` | `/me` | List hosted rides and seat requests. |
