#!/usr/bin/env bash
set -Eeuo pipefail

REGION="${AWS_REGION:-ap-south-1}"
STACK_NAME="${STACK_NAME:-wayhome-campus-rides}"
DOMAINS="${1:-}"

if [[ -z "$DOMAINS" ]]; then
  read -r -p "Approved campus email domain(s), comma-separated: " DOMAINS
fi
DOMAINS="$(printf '%s' "$DOMAINS" | tr '[:upper:]' '[:lower:]')"
if [[ ! "$DOMAINS" =~ ^[a-z0-9.-]+(,[a-z0-9.-]+)*$ ]]; then
  echo "Use domain names separated by commas, without @ signs." >&2
  exit 2
fi

for tool in aws sam python3; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Required command '$tool' is missing from this shell." >&2
    exit 1
  fi
done

if [[ ! -f template.yaml || ! -d web ]]; then
  echo "Run this script from the Wayhome project root." >&2
  exit 1
fi

echo "Checking the AWS CloudShell session..."
aws sts get-caller-identity --region "$REGION" >/dev/null

echo "Building the Wayhome stack..."
sam build --template-file template.yaml

echo "Deploying AWS resources in $REGION..."
sam deploy \
  --template-file .aws-sam/build/template.yaml \
  --stack-name "$STACK_NAME" \
  --region "$REGION" \
  --resolve-s3 \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides "CampusEmailDomains=$DOMAINS" \
  --no-confirm-changeset \
  --no-fail-on-empty-changeset

stack_output() {
  local key="$1"
  aws cloudformation describe-stacks \
    --stack-name "$STACK_NAME" \
    --region "$REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='$key'].OutputValue | [0]" \
    --output text
}

API_URL="$(stack_output ApiUrl)"
BUCKET="$(stack_output WebsiteBucketName)"
DISTRIBUTION_ID="$(stack_output WebsiteDistributionId)"
USER_POOL_ID="$(stack_output UserPoolId)"
CLIENT_ID="$(stack_output UserPoolClientId)"
WEBSITE_URL="$(stack_output WebsiteUrl)"

for value in "$API_URL" "$BUCKET" "$DISTRIBUTION_ID" "$USER_POOL_ID" "$CLIENT_ID" "$WEBSITE_URL"; do
  if [[ -z "$value" || "$value" == "None" ]]; then
    echo "Could not read all stack outputs. Check CloudFormation in region $REGION." >&2
    exit 1
  fi
done

CONFIG_JS="$(python3 - "$API_URL" "$USER_POOL_ID" "$CLIENT_ID" "$REGION" "$DOMAINS" <<'PY'
import json
import sys

api_url, user_pool_id, client_id, region, domains = sys.argv[1:]
config = {
    "apiUrl": api_url,
    "userPoolId": user_pool_id,
    "clientId": client_id,
    "region": region,
    "emailDomains": domains.split(","),
}
print("window.RIDE_CONFIG = " + json.dumps(config, separators=(",", ":")) + ";")
PY
)"
printf '%s\n' "$CONFIG_JS" > web/config.js

echo "Uploading the website to private S3..."
aws s3 sync web "s3://$BUCKET" --delete --region "$REGION"

echo "Refreshing CloudFront..."
aws cloudfront create-invalidation \
  --distribution-id "$DISTRIBUTION_ID" \
  --paths '/*' \
  --output json >/dev/null

echo "Wayhome is ready: $WEBSITE_URL"
echo "API: $API_URL"
echo "Create two verified campus accounts for the host and rider demo."
