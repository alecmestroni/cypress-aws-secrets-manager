#!/bin/bash

# AWS Authentication Script
# Assumes a role in the AWS account of an environment, then runs a command.
# The login logic is aws_assume_role.sh, in the npm package aws-secrets-manager-core.
# This file holds your settings only: copy it into your project once, and fill it in.
#
# Usage:
# bash aws_authenticate.sh <ENVIRONMENT> <COMMAND>
# Where `<ENVIRONMENT>` names one pair of AWS_PROFILE_<ENV> and ACCOUNT_ID_<ENV> below:
# letters, digits and _ only, for example test for AWS_PROFILE_TEST.
#
# Requirements:
# - aws-secrets-manager-core in your devDependencies: npm install --save-dev aws-secrets-manager-core
# - ROLE_NAME: The username for DevOps-related tasks.
# - AWS_PROFILE_<environment>: The AWS CLI profile for the specified environment.
# - ACCOUNT_ID_<environment>: The AWS account ID for the specified environment.
# - AWS_USER_ID_FILE_NAME: The name of the file that stores the AWS user ID.
# - USER_IDENTIFIER_PREFIX: A prefix used for identifying users.
#

# The login needs bash. `sh aws_authenticate.sh`, as the 2.3.4 README showed, starts dash on Debian,
# Ubuntu and WSL, or bash in POSIX mode on macOS: then this file starts again with bash.
case "${BASH_VERSION:-}:${SHELLOPTS:-}" in
    :* | *posix*) [ -n "${AWS_AUTHENTICATE_BASH:-}" ] || AWS_AUTHENTICATE_BASH=1 exec bash "$0" "$@" ;;
esac
# The command must not see the restart marker of the template: a nested copy would skip its own restart.
unset AWS_AUTHENTICATE_BASH

# Only one of the following two variables should be set
# - Array of valid user prefixes
USER_IDENTIFIER_PREFIX=("XXX" "YYY" "ZZZ")
# - Array of valid user suffixes
# USER_IDENTIFIER_SUFFIX=("@google.com" "@apple.com" "@microsoft.com")

# Define constants for AWS profiles and account IDs
ROLE_NAME=""
AWS_PROFILE_TEST=""
ACCOUNT_ID_TEST=""
AWS_PROFILE_STAGE=""
ACCOUNT_ID_STAGE=""
AWS_PROFILE_PROD=""
ACCOUNT_ID_PROD=""
AWS_PROFILE_LOCAL=""
ACCOUNT_ID_LOCAL=""
AWS_USER_ID_FILE_NAME="aws_user_identifier.json"

# The login script ships in the npm package aws-secrets-manager-core, so `npm update` brings its fixes.
# Node looks for the package from the folder of this file. pnpm hides a package that is not a direct
# dependency, so Node also looks from each wrapper, because each wrapper depends on the core.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# The login script keeps AWS_USER_ID_FILE_NAME in this folder, next to this file, never in node_modules.
AWS_USER_ID_DIR="$SCRIPT_DIR"
LOGIN_SCRIPT="$(cd "$SCRIPT_DIR" && node -e '
const path = require("path")
const bases = [process.cwd()]
for (const wrapper of ["cypress-aws-secrets-manager", "mocha-aws-secrets-manager", "playwright-aws-secrets-manager"]) {
  try { bases.push(path.dirname(require.resolve(wrapper + "/package.json"))) } catch {}
}
console.log(require.resolve("aws-secrets-manager-core/sh/assume_role/aws_assume_role.sh", { paths: bases }))
' 2>/dev/null)"
if [[ -z "$LOGIN_SCRIPT" ]]; then
    echo "❌ Cannot find aws-secrets-manager-core from $SCRIPT_DIR."
    echo "   Install it in this project: npm install --save-dev aws-secrets-manager-core. Node must be on PATH."
    exit 1
fi
source "$LOGIN_SCRIPT" "$1" || exit 1

# Then you can execute the command with AWS credentials
$2
