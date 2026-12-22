#!/usr/bin/env bash
# Invalidate index.html at the edge so a new deploy is served immediately.
# The distribution is owned by infra-frontend; resolve it by alias (workspace
# rule: look up shared primitives by name, no remote-state reads).
#
# Not a failure when there is no distribution yet: infra-frontend adds it after
# the first deploy, since it reads this repo's Terraform outputs.
set -euo pipefail

DOMAIN="${1:?usage: invalidate.sh <site-domain>}"

DIST_ID=$(aws cloudfront list-distributions \
  --query "DistributionList.Items[?Aliases.Items[?@=='${DOMAIN}']].Id | [0]" \
  --output text)

if [ "$DIST_ID" = "None" ] || [ -z "$DIST_ID" ]; then
  echo "⚠ No CloudFront distribution for ${DOMAIN} yet. Skipping invalidation."
  exit 0
fi

aws cloudfront create-invalidation --distribution-id "$DIST_ID" --paths "/" "/index.html"
