# Wayhome

**Same way home. Better together.** Wayhome is a campus-verified departure board for students and staff sharing rides to a station or airport around term breaks.

## What it does

- Groups upcoming campus rides by destination and departure time.
- Ranks same-route departures against the rider’s preferred time and flexible window, with the timing difference shown on every result.
- Lets a verified campus rider post a trip, request one seat, and accept or decline requests.
- Checks a ride and its open seat in the same transaction as each seat request, so a cancellation cannot race with a new request.
- Confirms a seat with an atomic DynamoDB transaction that checks the latest seat count and departure time, so concurrent approvals cannot overbook the ride.
- Shares host and rider email addresses only after the host confirms a seat.
- Shows the contact-sharing rule to both sides and records consent when a host posts or a rider requests.
- Requires riders to confirm the posted public pickup point before the host receives a seat request.
- Includes ride cancellation and a report option.
- Keeps exact live location and payments out of the app.
- Installs as a lightweight mobile web app and caches the interface shell for offline access.
- Offers an interactive sample board for judges; preview actions stay local and never create real rides or reports.

## AWS architecture

The app uses six AWS services, each for a specific job:

| AWS service | Job in Wayhome |
| --- | --- |
| Amazon S3 | Stores the static web app in a private bucket. |
| Amazon CloudFront | Serves the app over HTTPS; Origin Access Control keeps direct bucket access blocked. |
| Amazon Cognito | Verifies campus email accounts and issues identity tokens. |
| Amazon API Gateway | Applies a Cognito authorizer before the ride API. |
| AWS Lambda | Checks campus domains and handles ride, seat, and report requests. |
| Amazon DynamoDB | Stores rides, seat requests, and reports; indexed queries serve the departure board. |

```mermaid
flowchart LR
  Rider["Campus rider on phone"] -->|HTTPS| CDN["Amazon CloudFront"]
  CDN -->|Origin Access Control| Site["Private Amazon S3 bucket<br/>HTML, CSS, JavaScript"]
  Rider -->|Sign up, confirm, sign in| Cognito["Amazon Cognito<br/>verified campus email"]
  Rider -->|ID token + ride request| API["Amazon API Gateway<br/>Cognito authorizer"]
  API --> Lambda["AWS Lambda<br/>domain checks, matching,<br/>seat decisions, reports"]
  Lambda -->|Indexed reads and writes| DB[("Amazon DynamoDB<br/>rides, requests, reports")]
  Cognito -.->|JWT claim validation| API
```

The source diagram is also available as [architecture.mmd](architecture.mmd). The CloudFormation stack is defined in [template.yaml](template.yaml).

## Deploy on AWS

Requirements: an active AWS account, AWS CLI v2 credentials, AWS SAM CLI, and PowerShell. Install the [AWS CLI for Windows](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) and [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html) if they are missing. Authenticate with your team’s approved AWS profile (for example, `aws configure sso`). The account that deploys the stack needs permission to create the listed AWS resources and IAM roles. Use a team member’s account, not the root password.

From the project directory:

```powershell
./scripts/deploy.ps1 -Region ap-south-1 -CampusEmailDomains "your-campus.edu"
```

If the local computer cannot install the AWS tools, use [AWS CloudShell](https://docs.aws.amazon.com/cloudshell/latest/userguide/), which has AWS CLI and SAM preinstalled and uses the signed-in AWS console session. Open CloudShell in the AWS console, then run:

```bash
git clone https://github.com/kartikkumar-coder/wayhome-campus-rides.git
cd wayhome-campus-rides
bash scripts/deploy-cloudshell.sh "your-campus.edu"
```

Replace `your-campus.edu` with the approved student/staff email domain. For multiple domains, use a comma-separated value such as `campus.edu,students.campus.edu`. The script defaults to `ap-south-1`; set `AWS_REGION` before running it to choose another region.

For multiple approved domains, separate them with commas. The script checks AWS credentials, builds and deploys the SAM stack, writes the public Cognito/API configuration into the ignored `web/config.js`, uploads only the web folder to S3, and invalidates CloudFront. The Cognito client ID and user pool ID are public browser configuration; do not put AWS access keys or passwords in the project.

The first CloudFront distribution can take several minutes to become available. The script prints the deployed app URL after the upload. Keep the stack running through the required evaluation period. Remove it only after the event permits cleanup:

```powershell
aws cloudformation delete-stack --stack-name wayhome-campus-rides --region ap-south-1
```

## Local preview

The frontend has no build step or third-party runtime dependency. Start it from the project directory:

```powershell
python -m http.server 8080 --directory web
```

Open `http://localhost:8080` and choose **Explore the sample board** to try ride matching, seat requests, host approval, ride posting, and reporting without AWS credentials. Preview data stays in memory and disappears when you leave the preview. Real campus accounts and ride data require an AWS deployment and its generated `web/config.js`.

## Demo setup

1. If the AWS deployment is not ready, open the local preview and choose **Explore the sample board**. Show the closest-time match, request a seat, and confirm a sample request as the host.
2. For the live flow, create two accounts on the approved campus email domain and confirm both addresses.
3. As the host, post a departure and pickup point. As the rider, search for the same destination and preferred time, then request a seat.
4. Return to the host account and confirm the request. Show the updated seat count and contact reveal.
5. Show reporting, My rides, and the install option on a mobile-sized screen.

Create dedicated evaluator accounts before submission. Put their credentials only in the private submission description when the form requires a login; never commit them to this public repository.

## Submission materials

- Publish this repository publicly. Include setup steps, the AWS services table, the architecture diagram, and the AI tools and libraries used.
- Keep the project video short and complete: sign in, post, request, confirm, then show reporting.
- In the AWS video, start with the architecture diagram, follow one request through API Gateway, Lambda, and DynamoDB, and show the relevant code and AWS console resources.
- Test the deployed URL from a phone on mobile data. Open each submission link in a private window before submitting.
- A timed narration outline for both videos is in [submission/demo-script.md](submission/demo-script.md).

### Project description

- **Problem:** Campus travelers heading to the same station or airport around term breaks book separate rides.
- **Idea:** A verified departure board that groups people by destination and time and helps them request a shared seat.
- **Who it helps:** Students and staff traveling from campus during term breaks.
- **Main features:** Campus email verification, destination/time board, ride posts, seat requests, host decisions, privacy-aware contact sharing, cancellation, and reports.
- **AWS services:** Amazon S3, Amazon CloudFront, Amazon Cognito, Amazon API Gateway, AWS Lambda, and Amazon DynamoDB.
- **AI tools:** OpenAI Codex (AI coding assistant).
- **Open-source libraries:** AWS SDK for JavaScript v3 provided by the Lambda Node.js runtime; no third-party frontend runtime packages. For a longer-lived production service, pin the SDK client packages in the deployment bundle instead of relying on the runtime copy.

## Security and cost notes

- The API is protected by a Cognito user-pool authorizer. Lambda also checks that the email is verified and belongs to the configured campus domain.
- The web bucket is private and readable through CloudFront’s signed S3 origin requests.
- The departure index queries from the current time, so old trips cannot consume the board’s result limit.
- The activity index retrieves hosted rides and rider requests without a full-table scan.
- Seat requests verify the ride is still open inside the write transaction; host confirmation checks both the open seat and pending request in one transaction.
- Contact email is omitted from the departure board and returned only for confirmed participants.
- Hosts and riders explicitly agree before contact is shared; the API records each consent time and only reveals email after a seat is confirmed.
- The DynamoDB table uses on-demand billing. The CloudFront distribution uses the lowest price class. Avoid adding always-on paid services for this MVP.
- Create an AWS budget alert in the account. Never commit credentials or `.env` files.

## API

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
