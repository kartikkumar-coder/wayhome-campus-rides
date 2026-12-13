# Wayhome submission walkthrough

## Product video (aim for 4 minutes)

Prepare two verified campus accounts and one upcoming ride before recording. Do not show passwords, confirmation emails, AWS account IDs, or browser storage.

1. **0:00–0:30 — Problem:** Students and staff leave for the same station or airport at term break but book separate rides.
2. **0:30–1:00 — Idea:** Show the destination-and-departure board and the campus email verification step.
3. **1:00–2:30 — Working flow:** As the host, post a trip and pickup point. Switch to the rider account, request one seat, then return to the host and confirm it.
4. **2:30–3:15 — Trust:** Show that the seat count updates, and contact appears for the confirmed rider. Point out that the public board does not expose email or live location.
5. **3:15–3:45 — Safety:** Submit a report and show the in-app success state.
6. **3:45–4:00 — Close:** Repeat who this helps and show the deployed URL.

## AWS video (aim for 6–7 minutes)

1. Show the architecture diagram and name the job of each of the six services.
2. Open the deployed URL and perform one seat request while showing the browser network request.
3. Follow it through the API Gateway Cognito authorizer, Lambda handler, and DynamoDB request record.
4. Show host confirmation and the DynamoDB transaction that checks both the open seat and pending request.
5. Show the CloudFront distribution, private S3 origin access control, Cognito user pool, and DynamoDB table/indexes in the AWS console.
6. Explain that contact fields are withheld from the board and returned to confirmed participants only.

## Final checks before submitting

- The repository is public and the README contains the AWS architecture and setup steps.
- The app URL loads on a phone over mobile data and both demo accounts can sign in.
- Project description includes the problem, idea, audience, features, AWS services, AI tools, and open-source libraries.
- Each video link opens in a private browser window and stays under 10 minutes.
- If login is required for judging, put the evaluator account details in the submission description, not the public repository.
- The stack remains deployed through the required evaluation period.
