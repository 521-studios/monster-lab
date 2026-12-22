output "lambda_function_url" {
  description = "Function URL: the /api/ml/* CloudFront origin (read by infra-frontend)"
  value       = aws_lambda_function_url.api.function_url
}

output "lambda_function_name" {
  description = "Lambda name"
  value       = aws_lambda_function.api.function_name
}

output "s3_bucket_name" {
  description = "Web app bucket"
  value       = aws_s3_bucket.site.id
}

output "s3_bucket_arn" {
  description = "Web app bucket ARN"
  value       = aws_s3_bucket.site.arn
}

output "s3_bucket_regional_domain" {
  description = "Web app bucket domain (CloudFront origin)"
  value       = aws_s3_bucket.site.bucket_regional_domain_name
}
