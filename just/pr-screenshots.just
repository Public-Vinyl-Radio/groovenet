# Upload PR screenshots to Cloudflare R2 (#1604). Credentials: PR_ASSETS_* in the
# environment, or read from 1Password (see .env.example). Runs from the caller's
# directory so relative file paths work from anywhere in the checkout.
[no-cd, positional-arguments]
pr-screenshots *args:
  mise -C {{justfile_directory()}} exec -- node {{justfile_directory()}}/scripts/pr-screenshots.mjs "$@"
