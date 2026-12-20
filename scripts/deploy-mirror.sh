#!/usr/bin/env bash
# deploy-mirror.sh — byte-verified Appwrite mirror redeploy pipeline.
# Usage: bash scripts/deploy-mirror.sh <rtlms|drive-nexus>
# The pipeline: static-demo build → tarball → clobber-upload to the public
# RTLMS release (Appwrite cannot fetch private assets) → fresh
# sites_create_deployment with activate:true. Never use
# sites_create_duplicate_deployment: it preserves the original code copy.
set -euo pipefail

TARGET="${1:?usage: deploy-mirror.sh <rtlms|drive-nexus>}"

case "$TARGET" in
  rtlms)
    BUILD_DIR="/home/ubuntu/repos/RTLMS/frontend"
    BUILD_CMD="env VITE_RTLMS_STATIC_DEMO=1 npx vite build"
    DIST="dist"
    SITE="rtlms-dashboard"
    ASSET="rtlms-dist.tar.gz"
    ;;
  drive-nexus)
    BUILD_DIR="/home/ubuntu/repos/drive-nexus-switcher-33"
    BUILD_CMD="npm run build:demo"
    DIST="frontend/dist"
    SITE="drive-nexus"
    ASSET="drivenexus-dist.tar.gz"
    ;;
  *) echo "unknown target: $TARGET" >&2; exit 1 ;;
esac

echo "== building $TARGET =="
(cd "$BUILD_DIR" && eval "$BUILD_CMD" 2>&1 | tail -1)

# Appwrite's build runtime caches downloads by URL — re-uploading clobbered
# content at the same asset name can deploy the STALE cached copy. Always
# ship a commit-suffixed asset name so every deployment is a cache miss.
SHA=$(git -C "$BUILD_DIR" rev-parse --short HEAD 2>/dev/null || echo manual)
ASSET="${ASSET%.tar.gz}-$SHA.tar.gz"
TARBALL="/tmp/$ASSET"
tar -czf "$TARBALL" -C "$BUILD_DIR/$DIST" .
SIZE=$(stat -c%s "$TARBALL")
echo "== tarball: $SIZE bytes =="

echo "== uploading release asset (clobber) =="
gh release upload portfolio-mirror-build "$TARBALL" --repo srikrishnadeveloper/RTLMS --clobber

echo "== asset uploaded; now create the deployment via the appwrite MCP =="
echo "site_id: $SITE"
echo "url: https://github.com/srikrishnadeveloper/RTLMS/releases/download/portfolio-mirror-build/$ASSET"
echo "expected sourceSize: $SIZE"
