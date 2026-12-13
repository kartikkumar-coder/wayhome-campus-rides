param(
  [string]$Region = 'ap-south-1',
  [string]$StackName = 'wayhome-campus-rides',
  [string]$CampusEmailDomains = ''
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$templatePath = Join-Path $projectRoot 'template.yaml'
$webPath = Join-Path $projectRoot 'web'

foreach ($tool in @('aws', 'sam')) {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
    throw "Required command '$tool' was not found. Install AWS CLI v2 and AWS SAM CLI, then authenticate the AWS CLI."
  }
}

if (-not $CampusEmailDomains) {
  $CampusEmailDomains = Read-Host 'Approved campus email domain(s), comma separated (for example, campus.edu)'
}
$CampusEmailDomains = $CampusEmailDomains.Trim().ToLowerInvariant()
if ($CampusEmailDomains -notmatch '^[a-z0-9.-]+(,[a-z0-9.-]+)*$') {
  throw 'Use one or more domain names separated by commas. Do not include @.'
}

Push-Location $projectRoot
try {
  Write-Host 'Checking AWS credentials…'
  $null = & aws sts get-caller-identity --region $Region --output json
  if ($LASTEXITCODE -ne 0) { throw 'AWS credentials could not be verified. Run aws configure sso or select an authenticated AWS profile.' }

  Write-Host 'Building the serverless stack…'
  & sam build --template-file $templatePath
  if ($LASTEXITCODE -ne 0) { throw 'SAM build failed. Review the message above and retry.' }

  Write-Host 'Deploying AWS resources. CloudFront may take several minutes…'
  & sam deploy --template-file .aws-sam/build/template.yaml `
    --stack-name $StackName `
    --region $Region `
    --resolve-s3 `
    --capabilities CAPABILITY_IAM `
    --parameter-overrides "CampusEmailDomains=$CampusEmailDomains" `
    --no-confirm-changeset `
    --no-fail-on-empty-changeset
  if ($LASTEXITCODE -ne 0) { throw 'AWS deployment failed. Review the CloudFormation events before retrying.' }

  $outputsJson = & aws cloudformation describe-stacks --stack-name $StackName --region $Region --query 'Stacks[0].Outputs' --output json
  if ($LASTEXITCODE -ne 0) { throw 'The stack deployed, but its outputs could not be read.' }
  $outputs = @{}
  foreach ($output in ($outputsJson | ConvertFrom-Json)) { $outputs[$output.OutputKey] = $output.OutputValue }

  $domains = @($CampusEmailDomains.Split(',') | ForEach-Object { $_.Trim().ToLowerInvariant() })
  $clientConfig = @{
    apiUrl = $outputs.ApiUrl
    userPoolId = $outputs.UserPoolId
    clientId = $outputs.UserPoolClientId
    region = $Region
    emailDomains = $domains
  } | ConvertTo-Json -Depth 4 -Compress
  $configPath = Join-Path $webPath 'config.js'
  [System.IO.File]::WriteAllText($configPath, "window.RIDE_CONFIG = $clientConfig;`n", [System.Text.UTF8Encoding]::new($false))

  Write-Host 'Publishing the website to the private S3 bucket…'
  & aws s3 sync $webPath "s3://$($outputs.WebsiteBucketName)" --delete --region $Region
  if ($LASTEXITCODE -ne 0) { throw 'Website upload failed. The backend stack remains deployed; rerun this script after fixing access.' }

  Write-Host 'Refreshing the CloudFront cache…'
  & aws cloudfront create-invalidation --distribution-id $outputs.WebsiteDistributionId --paths '/*' --output json | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'The site uploaded, but CloudFront cache invalidation failed. Retry the invalidation.' }

  Write-Host "Deployment ready: $($outputs.WebsiteUrl)"
  Write-Host "API: $($outputs.ApiUrl)"
  Write-Host 'Create and verify two campus accounts for the host/rider walkthrough. Keep evaluator credentials out of GitHub.'
}
finally {
  Pop-Location
}
