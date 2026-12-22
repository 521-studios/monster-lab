variable "env" {
  description = "Deployment environment (staging | production)"
  type        = string

  validation {
    condition     = contains(["staging", "production"], var.env)
    error_message = "The env variable must be one of: staging, production."
  }
}

variable "aws_region" {
  description = "AWS region"
  type        = string
  default     = "us-east-2"
}

variable "lambda_zip_path" {
  description = "Path to the built Lambda bootstrap zip"
  type        = string
  default     = "../function.zip"
}

variable "oidc_issuer" {
  description = "auth-service URL whose tokens the API accepts"
  type        = string
}

variable "oidc_audience" {
  description = "Required JWT audience (the web app's client id); the Lambda refuses to start without it"
  type        = string
}
