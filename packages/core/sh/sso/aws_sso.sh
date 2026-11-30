#!/bin/bash

# Logs in with AWS SSO when the session of the selected environment has expired.
# aws_authenticate.sh sources this script and defines, for each environment <ENV>:
# - AWS_PROFILE_<ENV>: the AWS CLI profile for the environment.
# - ACCOUNT_ID_<ENV>: the AWS account ID the profile must reach.

# Old copies of the template keep the marker: unset it here, so the fix reaches them through npm.
unset AWS_AUTHENTICATE_BASH

ENV=$(echo "$1" | tr '[:lower:]' '[:upper:]')
# A plain name only: bash evaluates an array subscript in the indirect expansions below, so a name
# such as TEST[$(command)] would run the command.
if [[ ! $ENV =~ ^[A-Z0-9_]+$ ]]; then
    printf '❌ Invalid environment name "%s". Use letters, digits and _ only, for example: test\n' "$1"
    return 1 2>/dev/null || exit 1
fi
profile_var="AWS_PROFILE_$ENV"
account_var="ACCOUNT_ID_$ENV"
AWS_PROFILE="${!profile_var}"
ACCOUNT_ID="${!account_var}"

if [[ -z "$AWS_PROFILE" || -z "$ACCOUNT_ID" ]]; then
    echo "❌ Define $profile_var and $account_var in aws_authenticate.sh."
    return 1 2>/dev/null || exit 1
fi
# Exported, so the command that runs after the login uses the same profile.
export AWS_PROFILE

# Prints the account of the profile. Fails when the session has ended, or when the answer is no account
# ID: only a known account can stop the run, and an unclear answer logs in, as before.
sso_account() {
    local account
    account=$(aws sts get-caller-identity --query "Account" --output text --profile "$AWS_PROFILE" 2>/dev/null) || return 1
    # On Windows, the AWS CLI ends its line with CRLF.
    account="${account//$'\r'/}"
    [[ $account =~ ^[0-9]{12}$ ]] || return 1
    printf '%s' "$account"
}

# A login cannot change the account of a profile, so a wrong account stops the run.
wrong_account() {
    printf '❌ Profile %s reaches account %s, but %s is %s.\n' "$AWS_PROFILE" "$1" "$account_var" "$ACCOUNT_ID"
    echo "   Fix $account_var in aws_authenticate.sh, or the profile in ~/.aws/config."
}

# Check to see if we are already logged in
if ACCOUNT_ID_TEMP=$(sso_account); then
    if [ "$ACCOUNT_ID_TEMP" != "$ACCOUNT_ID" ]; then
        wrong_account "$ACCOUNT_ID_TEMP"
        return 1 2>/dev/null || exit 1
    fi
    echo "AWS SSO session still valid, no login needed"
else
    echo ""
    echo "AWS SSO session expired, login needed"
    echo ""
    aws sso login --profile "$AWS_PROFILE"
    # A login that answers another account stops the run. A login without an answer goes on.
    if ACCOUNT_ID_TEMP=$(sso_account) && [ "$ACCOUNT_ID_TEMP" != "$ACCOUNT_ID" ]; then
        wrong_account "$ACCOUNT_ID_TEMP"
        return 1 2>/dev/null || exit 1
    fi
fi
