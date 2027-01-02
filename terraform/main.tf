terraform {
  required_version = ">= 1.6"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
  backend "s3" {
    # bucket + key are passed via -backend-config at init (see deploy.yml)
    region = "us-east-2"
  }
}

provider "aws" {
  region = var.aws_region
}

data "aws_caller_identity" "current" {}

locals {
  name = "monster-lab-${var.env}"
  # 521-infra's runtime boundary (lambda-app-deploy-policy): the deploy role may only
  # create or change runtime roles with it attached, and it caps what they can do.
  runtime_boundary_arn = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:policy/${local.name}-runtime-boundary"
  tags = {
    Project     = "monster-lab"
    Environment = var.env
    ManagedBy   = "terraform"
  }
}

# ─── DynamoDB: one table (521-architect docs/architecture/monster-lab.md §5) ──
# The durable store for people's creatures: destroying it is data loss, which is
# why the deploy refuses a plan that destroys anything.
resource "aws_dynamodb_table" "lab" {
  name         = local.name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "pk"
  range_key    = "sk"

  attribute {
    name = "pk"
    type = "S"
  }
  attribute {
    name = "sk"
    type = "S"
  }

  deletion_protection_enabled = var.env == "production"

  # Only the replay limit's counts have one.
  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = var.env == "production"
  }

  tags = local.tags
}

# ─── Lambda ──────────────────────────────────────────────────────────────────
data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "lambda" {
  name                 = local.name
  permissions_boundary = local.runtime_boundary_arn
  assume_role_policy   = data.aws_iam_policy_document.lambda_assume.json
  tags                 = local.tags
}

resource "aws_iam_role_policy_attachment" "basic" {
  role       = aws_iam_role.lambda.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

data "aws_iam_policy_document" "dynamo" {
  statement {
    actions = [
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:UpdateItem",
      "dynamodb:DeleteItem",
      "dynamodb:ConditionCheckItem",
      "dynamodb:Query",
    ]
    resources = [aws_dynamodb_table.lab.arn]
  }
}

resource "aws_iam_role_policy" "dynamo" {
  name   = "${local.name}-dynamo"
  role   = aws_iam_role.lambda.id
  policy = data.aws_iam_policy_document.dynamo.json
}

data "terraform_remote_state" "rules" {
  backend = "s3"
  config = {
    bucket = var.tf_state_bucket
    key    = "pfsrd2-data-api/${var.env}/terraform.tfstate"
    region = "us-east-2"
  }
}

locals {
  rules_arn = "arn:aws:lambda:${var.aws_region}:${data.aws_caller_identity.current.account_id}:function:${data.terraform_remote_state.rules.outputs.lambda_function_name}"
}

# A function URL needs both actions: with only InvokeFunctionUrl it answers 403.
data "aws_iam_policy_document" "rules_invoke" {
  statement {
    actions   = ["lambda:InvokeFunctionUrl"]
    resources = [local.rules_arn]
  }
  statement {
    actions   = ["lambda:InvokeFunction"]
    resources = [local.rules_arn]
    condition {
      test     = "Bool"
      variable = "lambda:InvokedViaFunctionUrl"
      values   = ["true"]
    }
  }
}

resource "aws_iam_role_policy" "rules_invoke" {
  name   = "${local.name}-rules-invoke"
  role   = aws_iam_role.lambda.id
  policy = data.aws_iam_policy_document.rules_invoke.json
}

resource "aws_cloudwatch_log_group" "api" {
  name              = "/aws/lambda/${local.name}"
  retention_in_days = 14
  tags              = local.tags
}

resource "aws_lambda_function" "api" {
  function_name    = local.name
  role             = aws_iam_role.lambda.arn
  filename         = var.lambda_zip_path
  source_code_hash = filebase64sha256(var.lambda_zip_path)
  handler          = "bootstrap"
  runtime          = "provided.al2023"
  architectures    = ["arm64"]
  memory_size      = 1769 # for the CPU, one whole vCPU: a replay is all JavaScript, and needs far less memory (GOGC, below)
  timeout          = 30

  # Replays need no sign-in and can run for 12 seconds. This keeps a flood of them from
  # using up the account's 400, which every other app's functions share (hb0f).
  # ponytail: one cap for everyone, so a flood can still crowd out signed-in users here.
  # If that happens, move the replay route to its own function.
  reserved_concurrent_executions = 50

  environment {
    variables = {
      ENV           = var.env
      LAB_TABLE     = aws_dynamodb_table.lab.name
      OIDC_ISSUER   = var.oidc_issuer
      OIDC_AUDIENCE = var.oidc_audience
      # Other apps' sign-ins, for the routes that let them show creatures.
      OIDC_READ_AUDIENCES = var.oidc_read_audiences
      # The rules API's function URL. Through a site, everyone here would count there as one visitor.
      PFSRD2_API_URL = sensitive("${trimsuffix(data.terraform_remote_state.rules.outputs.lambda_function_url, "/")}/api/pfsrd2") # kept out of the public deploy log
      # Collect garbage less often: about an eighth off a replay, for 93 MB at most instead of 69
      # when measured (fc82.5). The limit makes it collect more again before memory runs out.
      GOGC       = "400"
      GOMEMLIMIT = "1GiB"
    }
  }

  depends_on = [aws_cloudwatch_log_group.api, aws_iam_role_policy.rules_invoke] # or it could call before it may
  tags       = local.tags
}

# IAM-auth'd and reached only through CloudFront (OAC + SigV4); the Go code checks
# the user's JWT. infra-frontend owns the distribution and grants it the invoke.
resource "aws_lambda_function_url" "api" {
  function_name      = aws_lambda_function.api.function_name
  authorization_type = "AWS_IAM"
}

# ─── Alarms (production) ─────────────────────────────────────────────────────
# A table the API can't read or write shows up here too, as a 5xx. They go to
# the topic for every alarm in the account, which is 521-infra's (modules/alarms).
resource "aws_cloudwatch_metric_alarm" "api" {
  for_each = var.env == "production" ? {
    Url5xxCount = { threshold = 5, description = "The API failed 5 requests in 5 minutes. Its log, /aws/lambda/${local.name}, has the errors." }
    Throttles   = { threshold = 1, description = "The API hit its concurrency cap and turned requests away: a flood of replays, or more use than the cap allows." }
  } : {}

  alarm_name          = "${local.name}-${each.key}"
  alarm_description   = each.value.description
  namespace           = "AWS/Lambda"
  metric_name         = each.key
  dimensions          = { FunctionName = aws_lambda_function.api.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = each.value.threshold
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = ["arn:aws:sns:${var.aws_region}:${data.aws_caller_identity.current.account_id}:521studios-${var.env}-alarms"]
  tags                = local.tags
}

# A reported creature, in both environments. The pattern reads requestLogger's line
# (service/internal/api/router.go); a report answers 204. No ok_actions: going back
# to OK isn't news.
resource "aws_cloudwatch_log_metric_filter" "reported" {
  name           = "${local.name}-reported"
  log_group_name = aws_cloudwatch_log_group.api.name
  pattern        = "[date, time, level, msg=request, method=\"method=POST\", path=\"path=/api/ml/creatures/*/reports\", status=\"status=204\", ...]"
  metric_transformation {
    name      = "Reported"
    namespace = "monster-lab/${var.env}"
    value     = "1"
  }
}

# 15 minutes, so several reports close together raise it once.
resource "aws_cloudwatch_metric_alarm" "reported" {
  alarm_name          = "${local.name}-reported"
  alarm_description   = "Not a fault: at least one shared creature was reported. An admin can see the reports at https://monsterlab.${var.env == "production" ? "" : "${var.env}."}521studios.com/?reports"
  namespace           = "monster-lab/${var.env}"
  metric_name         = "Reported"
  statistic           = "Sum"
  period              = 900
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = ["arn:aws:sns:${var.aws_region}:${data.aws_caller_identity.current.account_id}:521studios-${var.env}-alarms"]
  tags                = local.tags
}

# ─── S3: the web app, served from /current by CloudFront ─────────────────────
resource "aws_s3_bucket" "site" {
  bucket = "521studios-${var.env}-monster-lab-spa"
  tags   = local.tags
}

resource "aws_s3_bucket_versioning" "site" {
  bucket = aws_s3_bucket.site.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_public_access_block" "site" {
  bucket                  = aws_s3_bucket.site.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "site" {
  bucket = aws_s3_bucket.site.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}
