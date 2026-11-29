#!/bin/bash

# Logs in with AWS SSO when the session of the selected environment has expired.
# aws_authenticate.sh sources this script and defines, for each environment <ENV>:
# - AWS_PROFILE_<ENV>: the AWS CLI profile for the environment.
# - ACCOUNT_ID_<ENV>: the AWS account ID the profile must reach.

ENV=$(echo "$1" | tr '[:lower:]' '[:upper:]')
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

# Check to see if we are already logged in
ACCOUNT_ID_TEMP=$(aws sts get-caller-identity --query "Account" --output text --profile "$AWS_PROFILE" 2>/dev/null)

if [ "$ACCOUNT_ID_TEMP" = "$ACCOUNT_ID" ]; then
    echo "AWS SSO session still valid, no login needed"
else
    echo ""
    echo "AWS SSO session expired, login needed"
    echo ""
    aws sso login --profile "$AWS_PROFILE"
fi
