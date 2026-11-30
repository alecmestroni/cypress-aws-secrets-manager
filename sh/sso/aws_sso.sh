#!/bin/bash

# Copies of aws_authenticate.sh made up to cypress-aws-secrets-manager 2.3.4 download this file
# from main at every run. Since 3.0.0 the login scripts ship in the npm package
# aws-secrets-manager-core. This file stops those copies, and says how to replace them.

echo "❌ This aws_authenticate.sh downloads its login script from GitHub at every run. cypress-aws-secrets-manager 3.0.0 no longer supports that." >&2
echo "   Replace it with the 3.0.0 version: it runs the login script of the npm package aws-secrets-manager-core." >&2
echo "   Steps: https://github.com/alecmestroni/cypress-aws-secrets-manager/blob/main/MIGRATION.md#login-scripts" >&2
# Sourced from an open terminal: return, so the terminal stays open.
[[ $- == *i* ]] && return 1
exit 1
