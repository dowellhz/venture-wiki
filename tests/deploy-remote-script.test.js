"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const deploymentScript = fs.readFileSync(
  path.join(__dirname, "..", "scripts", "deploy-remote.sh"),
  "utf8"
);
const deploymentRuntime = fs.readFileSync(
  path.join(__dirname, "..", "scripts", "deployment-shell-runtime.sh"),
  "utf8"
);
const releaseRuntime = fs.readFileSync(
  path.join(__dirname, "..", "scripts", "deployment-release-runtime.sh"),
  "utf8"
);
const acceptanceRuntime = fs.readFileSync(
  path.join(__dirname, "..", "scripts", "deployment-acceptance-runtime.sh"),
  "utf8"
);
const script = [deploymentScript, deploymentRuntime, releaseRuntime, acceptanceRuntime].join("\n");

test("remote deployment defaults to release checks and reproducible git state", () => {
  assert.match(script, /RUN_TESTS="\$\{RUN_TESTS:-auto\}"/);
  assert.match(script, /release-check-attestation\.mjs verify/);
  assert.match(script, /RUN_TESTS" != "1"/);
  assert.match(script, /Reusing release checks for the verified Git tree/);
  assert.match(script, /npm run check:release/);
  assert.match(script, /git status --porcelain --untracked-files=normal/);
  assert.match(script, /git fetch --quiet origin "\$DEPLOY_BRANCH"/);
  assert.match(script, /ORIGIN_DEPLOY_REF="origin\/\$DEPLOY_BRANCH"/);
  assert.match(script, /git rev-parse "\$ORIGIN_DEPLOY_REF"/);
  assert.match(script, /HEAD must exactly equal '\$ORIGIN_DEPLOY_REF'/);
  assert.match(script, /DEPLOY_BRANCH="main"/);
  assert.match(script, /DEPLOY_LABEL="\$DEPLOY_REF"/);
  assert.doesNotMatch(script, /--allow-(?:dirty|non-main|unpushed)/);
  assert.doesNotMatch(script, /--deploy-branch|--skip-tests/);
  assert.match(script, /production release checks cannot be skipped/);
  assert.doesNotMatch(deploymentScript, /\nnpm run check:syntax\n/);
});

test("remote deployment records the deployed commit only after acceptance", () => {
  assert.match(script, /DEPLOY_COMMIT="\$\(git rev-parse HEAD\)"/);
  assert.match(script, /\.deployment-version\.json/);
  assert.match(script, /DEPLOY_COMMIT=\$DEPLOY_COMMIT/);
  assert.match(script, /Recording verified deployment version/);
  assert.match(script, /deployment-version-finalizer\.mjs/);
  assert.match(script, /--commit "\$DEPLOY_COMMIT"/);
  assert.match(script, /--ref "\$DEPLOY_REF"/);
  assert.ok(
    script.indexOf("bash scripts/remote-acceptance.sh")
      < script.indexOf("Recording verified deployment version"),
    "deployment metadata must be finalized only after remote acceptance"
  );
});

test("remote deployment serializes the full deployment and rejects stale queued commits", () => {
  assert.match(script, /DEPLOY_LOCK_WAIT_SECONDS/);
  assert.match(script, /acquire_deployment_lock/);
  assert.match(script, /release_deployment_lock/);
  assert.match(script, /git ls-remote --exit-code origin/);
  assert.match(script, /stale deployment refused/);
  assert.ok(
    script.indexOf("acquire_deployment_lock")
      < script.indexOf("release-check-attestation.mjs verify"),
    "deployment lock must cover preparation checks as well as remote mutation"
  );
  assert.ok(
    script.indexOf("verify_target_is_latest_main\nlog \"Syncing code")
      < script.indexOf("rsync \"${rsync_args[@]}\""),
    "target commit must be revalidated immediately before synchronization"
  );
});

test("remote deployment bounds stalled SSH and rsync connections", () => {
  assert.match(script, /SSH_CONNECT_TIMEOUT_SECONDS="\$\{SSH_CONNECT_TIMEOUT_SECONDS:-15\}"/);
  assert.match(script, /SSH_SERVER_ALIVE_INTERVAL_SECONDS="\$\{SSH_SERVER_ALIVE_INTERVAL_SECONDS:-15\}"/);
  assert.match(script, /SSH_SERVER_ALIVE_COUNT_MAX="\$\{SSH_SERVER_ALIVE_COUNT_MAX:-3\}"/);
  assert.match(script, /RSYNC_IO_TIMEOUT_SECONDS="\$\{RSYNC_IO_TIMEOUT_SECONDS:-120\}"/);
  assert.match(script, /-o ConnectTimeout="\$SSH_CONNECT_TIMEOUT_SECONDS"/);
  assert.match(script, /-o ServerAliveInterval="\$SSH_SERVER_ALIVE_INTERVAL_SECONDS"/);
  assert.match(script, /-o ServerAliveCountMax="\$SSH_SERVER_ALIVE_COUNT_MAX"/);
  assert.match(script, /--timeout="\$RSYNC_IO_TIMEOUT_SECONDS"/);
  assert.equal((deploymentScript.match(/-e "\$RSYNC_SSH_COMMAND"/g) || []).length, 2);
});

test("remote deployment backs up data only when the backup policy requires it", () => {
  assert.match(script, /DEPLOY_BACKUP_MODE="\$\{DEPLOY_BACKUP_MODE:-auto\}"/);
  assert.match(script, /DEPLOY_PREFLIGHT_BACKUP_RETENTION="\$\{DEPLOY_PREFLIGHT_BACKUP_RETENTION:-1\}"/);
  assert.match(script, /deployment-backup-policy\.mjs/);
  assert.match(script, /if \[ "\$DATA_BACKUP_REQUIRED" != "1" \]/);
  assert.match(script, /pg_dump --format=custom --no-owner/);
  assert.match(script, /pg_restore --list "\$postgres_backup"/);
  assert.match(script, /sha256sum "\$postgres_backup"/);
  assert.ok(
    deploymentScript.indexOf("backup_remote_runtime_data_if_required")
      < deploymentScript.indexOf("Syncing code to staged release"),
    "the backup function must finish before staged code synchronization"
  );
});

test("remote deployment checks projected disk usage before creating a backup", () => {
  assert.match(script, /backup-retention\.mjs[\s\S]*--operation-lock-token "\$DEPLOY_LOCK_TOKEN"/);
  assert.doesNotMatch(
    fs.readFileSync(path.join(__dirname, "..", "scripts", "backup-retention.mjs"), "utf8"),
    /from "\.\.\/shared\/runtime-config\.js"/,
    "the preflight retention CLI must not import the complete business runtime config graph"
  );
  assert.match(script, /deployment-disk-risk-check\.mjs/);
  assert.match(script, /--backup-required "\$DATA_BACKUP_REQUIRED"/);
  assert.match(script, /RISK_PREFLIGHT_DIR="\/tmp\/enterprise-wiki-deployment-risk-/);
  assert.match(script, /runtime_env_dir="\$REMOTE_CURRENT_LINK"/);
  assert.match(script, /if \[ ! -d "\$runtime_env_dir" \]; then\s+runtime_env_dir="\$REMOTE_DIR"/);
  assert.ok(
    deploymentScript.indexOf("backup-retention.mjs")
      < deploymentScript.indexOf("deployment-disk-risk-check.mjs"),
    "bounded retention must run before the projected disk gate"
  );
  assert.ok(
    deploymentScript.indexOf("deployment-disk-risk-check.mjs")
      < deploymentScript.indexOf("backup_remote_runtime_data_if_required"),
    "projected disk gate must run before the database backup"
  );
});

test("remote deployment installs backup retention and explicit journald policy", () => {
  assert.match(script, /backup-retention-systemd\.mjs --install/);
  assert.match(script, /journald-retention-systemd\.mjs --install/);
  assert.ok(
    script.indexOf("backup-retention-systemd.mjs --install") < script.indexOf("bash scripts\/remote-acceptance.sh"),
    "backup retention timer must be installed before acceptance"
  );
});

test("remote deployment installs a verified Lightpanda service before restarting the browser adapter", () => {
  assert.match(releaseRuntime, /install-lightpanda-runtime\.mjs --install/);
  assert.match(script, /lightpanda-systemd\.mjs --install/);
  assert.match(script, /127\.0\.0\.1:9222\/json\/version/);
  assert.ok(
    script.indexOf("lightpanda-systemd.mjs --install") < script.indexOf("chromium-search-systemd.mjs --install"),
    "Lightpanda must be healthy before the browser adapter restarts"
  );
  assert.match(releaseRuntime, /playwright install chromium --only-shell/);
});

test("remote deployment syncs an isolated release while preserving runtime state", () => {
  assert.match(script, /RSYNC_DELETE="\$\{RSYNC_DELETE:-1\}"/);
  assert.match(script, /--delete-delay --dry-run --itemize-changes/);
  assert.match(script, /MAX_REMOTE_DELETIONS/);
  assert.match(script, /if \[ "\$delete_count" -gt "\$MAX_REMOTE_DELETIONS" \]/);
  assert.match(script, /REMOTE_RELEASE_TARGET="releases\/\$DEPLOY_COMMIT-/);
  assert.match(script, /\$REMOTE_HOST:\$REMOTE_RELEASE_DIR\//);
  assert.match(script, /REMOTE_LINK_DEST=.*readlink -f/);
  assert.match(script, /"\$REMOTE_DIR"\|"\$REMOTE_RELEASES_DIR"\/\*/);
  assert.match(script, /--link-dest="\$REMOTE_LINK_DEST"/);
  assert.match(script, /Staged release cleanup plan/);
  assert.match(script, /rsync_args\+=\(--delete --max-delete=/);
  assert.match(script, /--exclude \.deployment-version\.json/);
  assert.match(script, /--exclude node_modules/);
  assert.match(script, /--exclude \.venv-search\//);
  assert.match(script, /--exclude output\//);
  assert.doesNotMatch(script, /--exclude output\/(?:company-deep-research|pdf)\//);
  assert.match(script, /--exclude vendor\/open_deep_research\/\.langgraph_api\//);
  assert.match(script, /link_shared_path "\$REMOTE_DIR\/data" data/);
  assert.match(script, /link_shared_path "\$REMOTE_DIR\/backups" backups/);
});

test("remote deployment installs reproducibly without rewriting package lock", () => {
  assert.match(script, /npm ci --omit=dev/);
  assert.match(script, /PREVIOUS_PACKAGE_LOCK_SHA256/);
  assert.match(script, /dependency_cache_is_valid/);
  assert.match(script, /npm ls --omit=dev --depth=0/);
  assert.match(script, /Cached production dependencies failed validation; rebuilding them\./);
  assert.match(script, /copy_local_dependency_sources/);
  assert.match(script, /dependency\?\.link/);
  assert.match(script, /fs\.cpSync\(source, target, \{ recursive: true, errorOnExist: true \}\)/);
  assert.match(script, /REMOTE_DEPENDENCY_DIR/);
  assert.match(script, /package-lock\.sha256/);
  assert.match(script, /PACKAGE_LOCK_SHA256/);
  assert.match(script, /staged package-lock\.json differs from deployed main/);
  assert.doesNotMatch(script, /\n\s+npm install(?:\s|$)/);
  assert.doesNotMatch(script, /cp -al "\$REMOTE_DIR\/node_modules"/);
  assert.ok(
    script.indexOf("dependency_cache_is_valid") < script.indexOf("dependency_ready=1"),
    "a matching cache marker must not bypass dependency-tree validation"
  );
});

test("remote deployment atomically activates and rolls back the current release", () => {
  assert.match(script, /activate_remote_release/);
  assert.match(script, /mv -Tf "\$next_link" "\$REMOTE_CURRENT_LINK"/);
  assert.match(script, /previous-release/);
  assert.match(script, /rollback_remote_release/);
  assert.match(script, /mv -Tf "\$rollback_link" "\$REMOTE_CURRENT_LINK"/);
  assert.match(script, /mark_remote_release_committed/);
  assert.ok(
    script.indexOf("prepare_remote_release") < script.indexOf("activate_remote_release"),
    "staged dependencies and schema must pass before atomic activation"
  );
  assert.ok(
    script.indexOf("activate_remote_release") < script.indexOf("Waiting for remote service health"),
    "readiness must evaluate the newly activated release"
  );
});

test("remote deployment retains only bounded unreferenced release artifacts after acceptance", () => {
  assert.match(script, /deployment-artifact-retention\.mjs/);
  assert.match(script, /--configured-mode/);
  assert.match(script, /--lock-owned-by-deploy/);
  assert.match(script, /--previous-release "\$previous_release"/);
  assert.ok(
    deploymentScript.indexOf("deployment-version-finalizer.mjs")
      < deploymentScript.indexOf("deployment-artifact-retention.mjs"),
    "artifact cleanup must run only after acceptance and version finalization"
  );
});

test("remote deployment starts ready API before workers and fails back to maintenance mode", () => {
  const lock = "data/deploy-worker-maintenance.lock";
  assert.match(script, new RegExp(`touch ${lock.replace(".", "\\.")}`));
  assert.match(script, new RegExp(`rm -f ${lock.replace(".", "\\.")}`));
  assert.match(script, /Waiting for remote service health and readiness/);
  assert.match(script, /deployment-api-readiness-check\.mjs/);
  assert.match(script, /--attempts 30/);
  assert.match(script, /Resuming workers after API readiness check/);
  assert.match(script, /restore_api_only\(\)/);
  assert.match(script, /Worker resume failed; returning to API-only maintenance mode/);
  assert.ok(
    script.indexOf(`touch ${lock}`) < script.indexOf("Waiting for remote service health and readiness"),
    "workers must be paused before the first service restart"
  );
  assert.ok(
    script.indexOf("Waiting for remote service health and readiness") < script.indexOf(`rm -f ${lock}`),
    "workers must resume only after API readiness succeeds"
  );
});

test("remote acceptance checks liveness and readiness independently", () => {
  const acceptance = fs.readFileSync(
    path.join(__dirname, "..", "scripts", "remote-acceptance.sh"),
    "utf8"
  );
  assert.match(acceptance, /deployment-api-readiness-check\.mjs/);
  assert.match(acceptance, /--attempts 1/);
});

test("remote deployment restarts changed ODR and protects an unchanged live release", () => {
  assert.match(script, /ODR_RUNTIME_CHANGED=0/);
  assert.match(script, /odr_restart_args\+=\(--restart-if-active\)/);
  assert.match(script, /active service will keep running from its protected release/);
  assert.match(script, /OPEN_DEEP_RESEARCH_API_URL/);
  assert.match(script, /\["127\.0\.0\.1","localhost","::1"\]/);
  assert.match(script, /odr_restart_args\+=\(--start\)/);
  assert.match(script, /http:\/\/127\.0\.0\.1:2024\/ok/);
  assert.match(script, /Open Deep Research did not become healthy/);
  assert.match(
    script,
    /open-deep-research-systemd\.mjs --install "\$\{odr_restart_args\[@\]\}" --project-dir "\$REMOTE_CURRENT_LINK"/
  );
  assert.match(script, /systemctl show -p MainPID --value open-deep-research\.service/);
  assert.match(script, /retention_args\+=\(--protected-release "releases\/\$odr_active_release"\)/);
});

test("remote deployment loads smoke credentials only for post-deploy UI smoke", () => {
  assert.match(script, /load_smoke_env\(\) \{[\s\S]*\. "\$SMOKE_ENV_FILE"[\s\S]*\}/);
  assert.match(script, /run_deployment_post_smoke\(\)[\s\S]*load_smoke_env/);
  assert.ok(
    deploymentScript.indexOf("npm run check:release")
      < deploymentScript.indexOf("run_deployment_post_smoke"),
    "smoke credentials must not be loaded before local release checks"
  );
  assert.ok(
    deploymentScript.indexOf("Deployment completed")
      > deploymentScript.indexOf("run_deployment_post_smoke"),
    "smoke credentials should be loaded only in the post-deploy smoke phase"
  );
});

test("remote deployment scopes legal smoke to relevant changes unless explicitly forced", () => {
  assert.match(script, /LEGAL_DOMAIN_SMOKE="\$\{LEGAL_DOMAIN_SMOKE:-auto\}"/);
  assert.match(script, /has_deployment_changes\(\)/);
  assert.match(script, /LEGAL_ASSETS_CHANGED=1/);
  assert.match(script, /LEGAL_UI_CHANGED=1/);
  assert.match(script, /LEGAL_DOMAIN_SMOKE" = "auto".*LEGAL_ASSETS_CHANGED/s);
  assert.match(script, /LEGAL_UI_SMOKE" = "auto".*LEGAL_UI_CHANGED/s);
  assert.match(script, /routes\/api-route-registry\.js/);
  assert.match(script, /sql\/postgres-legal-document\.sql/);
  assert.match(script, /Legal domain asset smoke skipped: no relevant deployed changes/);
  assert.match(script, /Legal UI smoke skipped: no relevant deployed changes/);
});
