#!/bin/bash

# This script needs some necessary environment variables for AWS authentication
# based on the specified environment argument. Ensure that the environments are
# properly configured within the script before running it.
#
# If the provided argument does not match any supported environments, an error
# message will be printed and the script will exit with status 1.
#
# Required environment variables:
# - ROLE_NAME: The username for DevOps-related tasks.
# - AWS_PROFILE_<environment>: The AWS CLI profile for the specified environment.
# - ACCOUNT_ID_<environment>: The AWS account ID for the specified environment.
# - AWS_USER_ID_FILE_NAME: The name of the file that stores the AWS user ID.
# - USER_IDENTIFIER_PREFIX: A prefix used for identifying users (only one is needed).
# - USER_IDENTIFIER_SUFFIX: A suffix used for identifying users (only one is needed).

# Old copies of the template keep the marker: unset it here, so the fix reaches them through npm.
unset AWS_AUTHENTICATE_BASH

ENV=$(echo "$1" | tr '[:lower:]' '[:upper:]')
# A plain name only: bash evaluates an array subscript in the indirect expansions below, so a name
# such as TEST[$(command)] would run the command.
if [[ ! $ENV =~ ^[A-Z0-9_]+$ ]]; then
    printf '❌ Invalid environment name "%s". Use letters, digits and _ only, for example: test\n' "$1"
    return 1 2>/dev/null || exit 1
fi

# Logging helpers to unify output format across scripts
function log_info {
    printf "ℹ️  %b\n" "$1"
}

function log_success {
    printf "✅ %b\n" "$1"
}

function log_warning {
    printf "⚠️  %b\n" "$1"
}

function log_error {
    printf "❌ %b\n" "$1"
}

function log_section {
    local title="$1"
    printf "\n==============================================================\n"
    printf "  %s\n" "$title"
    printf "==============================================================\n\n"
}

# Prints one value that jq reads. A native jq.exe in Git Bash ends each line with CRLF: the CR goes.
function jq_value {
    local value
    value="$(jq -r "$@")" || return 1
    printf '%s' "${value//$'\r'/}"
}

function check_required_variables {
    # Array of required variables
    required_vars=("ROLE_NAME" "AWS_PROFILE_$ENV" "ACCOUNT_ID_$ENV" "AWS_USER_ID_FILE_NAME")

    # Check if all required variables are defined
    for var in "${required_vars[@]}"; do
        if [[ -z "${!var}" ]]; then
            log_error "The required variable '$var' is not defined. Please ensure it is present in aws_authenticate.sh."
            return 1
        fi
    done

    # Check that exactly one of USER_IDENTIFIER_PREFIX or USER_IDENTIFIER_SUFFIX is set
    if [[ -n "$USER_IDENTIFIER_PREFIX" && -n "$USER_IDENTIFIER_SUFFIX" ]]; then
        log_error "Both USER_IDENTIFIER_PREFIX and USER_IDENTIFIER_SUFFIX are defined. Please ensure only one is set."
        return 1
    elif [[ -z "$USER_IDENTIFIER_PREFIX" && -z "$USER_IDENTIFIER_SUFFIX" ]]; then
        log_error "Neither USER_IDENTIFIER_PREFIX nor USER_IDENTIFIER_SUFFIX is defined. Please define one of them."
        return 1
    fi

    # Assign one of the identifiers to USER_IDENTIFIER
    if [[ -n "$USER_IDENTIFIER_PREFIX" ]]; then
        USER_IDENTIFIER=("${USER_IDENTIFIER_PREFIX[@]}")
    else
        USER_IDENTIFIER=("${USER_IDENTIFIER_SUFFIX[@]}")
    fi
}

# Function to set the environment variables based on the input argument
function set_environment {
    # Indirect expansion, not eval: the environment name comes from the command line.
    local profile_var="AWS_PROFILE_${ENV}"
    local account_var="ACCOUNT_ID_${ENV}"
    AWS_PROFILE="${!profile_var}"
    ACCOUNT_ID="${!account_var}"
    # The script passes --profile itself. The command must not see a profile: the AWS SDK for
    # JavaScript v3 prefers it to the role keys, and it hides the [default] profile of the file.
    export -n AWS_PROFILE
    unset AWS_DEFAULT_PROFILE

    return 0
}

# Homebrew publishes no fixed release of its installer, and the installer changes the system with sudo.
# So the script never runs it: it says where to get Homebrew.
function check_brew {
    if ! command -v brew &>/dev/null; then
        printf "\n"
        log_warning "Homebrew is not installed. Install it from https://brew.sh, then restart the script."
        return 1
    fi
    # One package to install: no update of the other formulae, and no hints.
    export HOMEBREW_NO_AUTO_UPDATE=1
    export HOMEBREW_NO_ENV_HINTS=1
}

# Installs jq with Homebrew, with apt-get on a Linux without Homebrew, or with Scoop on Windows.
function install_jq {
    if [[ "$OSTYPE" =~ "linux"* ]] && ! command -v brew &>/dev/null && command -v apt-get &>/dev/null; then
        log_info "Installing jq with apt-get..."
        sudo apt-get update && sudo apt-get install -y jq
    elif [[ "$OSTYPE" == "darwin"* ]] || [[ "$OSTYPE" =~ "linux"* ]]; then
        check_brew || return 1
        log_info "Installing jq with Homebrew..."
        brew install jq
    elif [[ "$OSTYPE" == "msys"* ]] || [[ "$OSTYPE" == "cygwin"* ]] || [[ "$OSTYPE" == "win32"* ]]; then
        # Check if scoop is installed
        if command -v scoop &>/dev/null; then
            # Print a message and install jq using scoop
            log_info "Installing jq with Scoop..."
            scoop install jq
        else
            # If scoop is not installed, print a message with instructions to install jq using PowerShell and return 1
            printf "\n"
            log_warning "'SCOOP' is either not installed or the installed version is too low."
            cat <<'EOF'
Please install SCOOP or use the following commands from PowerShell (Run as Administrator) and try again.

  Invoke-Expression (New-Object System.Net.WebClient).DownloadString('https://get.scoop.sh')
EOF
            exit 1
        fi
    else
        # If the operating system is not recognized, print a message and return 1
        printf "\n"
        log_error "Unsupported operating system. Please install jq manually."
        return 1
    fi
}

# Installs the AWS CLI with Homebrew. Without Homebrew, and on Windows, it gives the AWS install steps.
function install_aws_cli {
    if [[ "$OSTYPE" == "darwin"* ]] || [[ "$OSTYPE" =~ "linux"* ]]; then
        if ! check_brew; then
            log_warning "Or install the AWS CLI 2 with the steps of https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html."
            return 1
        fi
        log_info "Installing AWS CLI with Homebrew..."
        brew install awscli
        return
    elif [[ "$OSTYPE" == "msys"* ]] || [[ "$OSTYPE" == "cygwin"* ]] || [[ "$OSTYPE" == "win32"* ]]; then
        # If the operating system is not macOS or Linux, print a message with instructions to install AWS CLI and return 1
        printf "\n"
        log_warning "'AWS CLI' is either not installed or the installed version is too low."
        cat <<'EOF'
Install AWS CLI v2 using the following steps:

  1) Download the Windows MSI installer from:
     https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html#getting-started-install-instructions
  2) Run the downloaded MSI installer.
  3) Follow the installer instructions to completion.
EOF
        exit 1
    else
        # If the operating system is not recognized, print a message and return 1
        printf "\n"
        log_error "Unsupported operating system. Please install the AWS CLI manually."
        return 1
    fi
}

# Function to check if a package is installed and install it if not
function check_package {
    local package=$1
    local install_command=$2
    local INSTALL_PACKAGE

    # Check if the package is installed
    if ! command -v "$package" &>/dev/null; then
        # If the package is not installed, print an alert message
        printf "\n"
        log_warning "'$package' is either not installed or the installed version is too low."

        # Check the operating system type
        if [[ "$OSTYPE" == "darwin"* ]] || [[ "$OSTYPE" =~ "linux"* ]]; then
            printf "The '%s' package is required for this script. Would you like to let me install it? (y/n): " "$package"
        elif [[ "$OSTYPE" == "msys"* ]] || [[ "$OSTYPE" == "cygwin"* ]] || [[ "$OSTYPE" == "win32"* ]]; then

            printf "The '%s' package is required for this script. Would you like me to provide instructions for installation? (y/n): " "$package"
        else
            # If the operating system is not recognized, print a message and return 1
            printf "\n"
            log_error "Unsupported operating system. Please install '$package' manually."
            return 1
        fi

        # Read user input
        read -r INSTALL_PACKAGE
        if [[ $INSTALL_PACKAGE == "y" ]]; then
            # If the user wants to install the package, run the install command
            "$install_command"
        else
            # If the user does not want to install the package, print a message and return 1
            log_warning "Please install '$package' manually and then restart the script."
            return 1
        fi
    fi
}

# The login needs no Node.js 22, but the Node.js packages do. aws_authenticate.sh runs node to find
# this script, so an old Node.js gives a warning, and the script installs nothing.
function check_node {
    local version major
    version="$(node -v 2>/dev/null)"
    version="${version#v}"
    major="${version%%.*}"
    if [[ $major =~ ^[0-9]+$ ]] && ((major >= 22)); then
        return 0
    fi
    printf "\n"
    if [[ -z "$version" ]]; then
        log_warning "Node.js is not installed."
    else
        log_warning "Node.js $version is older than 22."
    fi
    log_warning "The login goes on. Install Node.js 22 or later before you run the tests: with nvm, Volta or fnm, or from https://nodejs.org."
    return 1
}

# True on WSL, Linux on Windows, where a Windows browser serves the login.
function is_wsl {
    [[ "$OSTYPE" =~ "linux"* ]] && grep -qi microsoft /proc/version 2>/dev/null
}

# On WSL, copies the AWS config of the Windows user on the first run.
function check_wsl {
    local windows_home
    if is_wsl && [ ! -s ~/.aws/config ]; then
        # Windows names the folder of its user. The folder of the project says nothing about it.
        windows_home="$(wslpath "$(cmd.exe /c 'echo %USERPROFILE%' 2>/dev/null | tr -d '\r')" 2>/dev/null)"
        if [ -n "$windows_home" ] && [ -f "$windows_home/.aws/config" ]; then
            mkdir -p ~/.aws
            cp "$windows_home/.aws/config" ~/.aws/
        else
            log_warning "The file .aws/config does not exist on your Windows machine. Create it and try again."
        fi
    fi
}

# The AWS CLI installer puts aws in /usr/local/bin. The script adds the folder to its own PATH only:
# it never edits a shell startup file.
function set_path {
    if [[ ":$PATH:" != *":/usr/local/bin:"* ]]; then
        export PATH="/usr/local/bin:$PATH"
    fi
}

# Function to check prerequisites
function check_prerequisites {
    # Get the AWS CLI version
    aws_version=$(aws --version 2>&1 | cut -d/ -f2 | cut -d. -f1)
    # Check if AWS CLI version is less than 2 or jq command is not available
    if [[ "$aws_version" =~ ^[0-9]+$ ]] && [ "$aws_version" -lt 2 ]; then
        log_error "AWS CLI version 2 is required. Found: $(aws --version 2>&1 | head -1 | cut -d' ' -f1)."
        log_error "Install it from https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html"
        # 2: the reason is printed already.
        return 2
    fi
    if ! [[ "$aws_version" =~ ^[0-9]+$ ]] || ! [ -x "$(command -v jq)" ]; then
        return 1
    fi
}

# Function to set prerequisites
function prerequisites {
    # Controlla se lo script è eseguito in Bash
    if [[ -z "$BASH_VERSION" ]]; then
        log_error "This script must be run with Bash and not with PowerShell or CMD."
        exit 1
    fi
    set_path
    check_wsl
    # Node.js serves the tests, not the login: check_node warns, and the login goes on.
    check_node || true
    check_package "jq" "install_jq" || return 1
    check_package "aws" "install_aws_cli" || return 1
    check_prerequisites
}

# Function to set AWS user identifier file
function set_aws_user_identifier_file {
    # The template sets AWS_USER_ID_DIR to its own folder. The folder of this script is inside
    # node_modules, which npm ci deletes, so the file never goes there.
    AWS_USER_ID_FILE_PATH="${AWS_USER_ID_DIR:-$PWD}/$AWS_USER_ID_FILE_NAME"
    if [ ! -r "$AWS_USER_ID_FILE_PATH" ]; then
        mkdir -p "$(dirname "$AWS_USER_ID_FILE_PATH")" && touch "$AWS_USER_ID_FILE_PATH"
    fi

}

# Function to read session user
function read_session_user {
    # Check if USER_IDENTIFIER exists in AWS_USER_ID_FILE_PATH
    if ! jq -e .USER_IDENTIFIER "$AWS_USER_ID_FILE_PATH" >/dev/null 2>&1; then
        # If not, set SESSION_USER to the current user
        local raw_user="$(whoami)"
        # Extract username part after '+' if present
        if [[ "$raw_user" == *"+"* ]]; then
            SESSION_USER="${raw_user##*+}"
        else
            SESSION_USER="$raw_user"
        fi
        # Convert to lowercase for consistency
        SESSION_USER=$(echo "$SESSION_USER" | tr '[:upper:]' '[:lower:]')
    else
        # If yes, set SESSION_USER to the value of USER_IDENTIFIER
        SESSION_USER=$(jq_value .USER_IDENTIFIER "$AWS_USER_ID_FILE_PATH")
    fi
}

# A prefix starts the identifier, and a suffix ends it. The match ignores case, and reads the identifier as text.
function identifier_matches {
    local value id
    value=$(echo "$1" | tr '[:upper:]' '[:lower:]')
    id=$(echo "$2" | tr '[:upper:]' '[:lower:]')
    if [[ -n "$USER_IDENTIFIER_SUFFIX" ]]; then
        [[ $value == *"$id" ]]
    else
        [[ $value == "$id"* ]]
    fi
}

# Function to prompt for session user
function prompt_for_session_user {
    local position="start"
    [[ -n "$USER_IDENTIFIER_SUFFIX" ]] && position="end"
    # Loop for maximum 5 tries
    for ((tries = 1; tries <= 5; tries++)); do
        printf "\nPlease enter your identifier (%s)\n" "${USER_IDENTIFIER[*]}"
        read -r identifier

        is_valid=false
        for id in "${USER_IDENTIFIER[@]}"; do
            if identifier_matches "$identifier" "$id"; then
                is_valid=true
                break
            fi
        done

        if [[ $is_valid == false ]]; then
            printf "Identifier is not valid. It must %s with one of: %s.\n" "$position" "${USER_IDENTIFIER[*]}"
            if ((tries == 5)); then
                printf "Maximum number of tries reached. Exiting...\n"
                return 1
            fi
        else
            SESSION_USER="$identifier"
            break
        fi
    done
    return 0
}

# Function to validate session user
function validate_session_user {
    local identifier
    for identifier in "${USER_IDENTIFIER[@]}"; do
        if identifier_matches "$SESSION_USER" "$identifier"; then
            return 0
        fi
    done
    return 1
}

# Function to set session user
function set_session_user {
    read_session_user
    # Check if SESSION_USER is not already set correctly
    if [[ -z "$SESSION_USER" ]] || ! validate_session_user; then
        if ! prompt_for_session_user; then
            return 1
        fi
    fi
    printf "\n"
    log_info "Detected user $SESSION_USER"
    return 0
}

# Function to read AWS method
function read_aws_method {
    # Check if AWS_METHOD exists in AWS_USER_ID_FILE_PATH
    if jq -e .AWS_METHOD "$AWS_USER_ID_FILE_PATH" >/dev/null 2>&1; then
        # If yes, set AWS_METHOD to the value of AWS_METHOD
        AWS_METHOD=$(jq_value .AWS_METHOD "$AWS_USER_ID_FILE_PATH")
    fi
    # Any other value would export no credentials: the script asks again.
    if [[ "$AWS_METHOD" != "credentials" && "$AWS_METHOD" != "export" ]]; then
        AWS_METHOD=""
    fi
}

# Function to prompt for AWS method
function prompt_for_aws_method {
    # Loop for maximum 5 tries
    for ((tries = 1; tries <= 5; tries++)); do
        printf "\nPlease choose how you want to save the AWS credentials:\n"
        printf "1. 'export' - Sets AWS credentials as environment variables. They reach only the command of this run.\n"
        printf "   NOTE: A script cannot set the variables of your terminal. The next run assumes the role again.\n"
        printf "2. 'credentials' - Permanently saves the AWS credentials in the AWS credentials file (~/.aws/credentials) under the [default] profile.\n"
        printf "   NOTE: Using 'credentials' replaces the [default] profile each time and keeps the other profiles. Suitable for long-term use or across multiple sessions.\n"
        printf "\nRecommendation: Use 'export' for temporary access, 'credentials' for persistent access.\n"
        printf "Enter your choice ('1' for export or '2' for credentials): "
        read -r method_number
        # Map the numeric choice to the method
        case $method_number in
        1)
            AWS_METHOD="export"
            ;;
        2)
            AWS_METHOD="credentials"
            ;;
        *)
            printf "Choice is not valid. It must be '1' or '2'.\n"
            if ((tries == 5)); then
                printf "Maximum number of tries reached. Exiting...\n"
                return 1
            fi
            continue
            ;;
        esac
        # If valid choice, add AWS_METHOD to AWS_USER_ID_FILE_PATH
        if [[ -f "$AWS_USER_ID_FILE_PATH" ]]; then
            local temp_file="${AWS_USER_ID_FILE_PATH}.tmp"
            jq '. + {"AWS_METHOD": "'"$AWS_METHOD"'"}' "$AWS_USER_ID_FILE_PATH" > "$temp_file" && mv "$temp_file" "$AWS_USER_ID_FILE_PATH"
        else
            printf 'File %s does not exist. Cannot save AWS_METHOD.\n' "$AWS_USER_ID_FILE_PATH"
            return 1
        fi
        break
    done
    return 0
}

# Function to set AWS method
function set_aws_method {
    read_aws_method
    # Check if AWS_METHOD is not empty
    if [[ ! $AWS_METHOD ]]; then
        if ! prompt_for_aws_method; then
            return 1
        fi
    fi
    return 0
}

# Writes the file with SESSION_USER and AWS_METHOD. jq writes the JSON, so any identifier stays valid.
function write_user_and_method {
    jq -n --arg user "$SESSION_USER" --arg method "$AWS_METHOD" '{USER_IDENTIFIER: $user, AWS_METHOD: $method}' >"$AWS_USER_ID_FILE_PATH"
}

# Function to validate AWS credentials
function valid_credentials {
    local CURRENT_MS=$(date -u +"%s")
    # Read the exported values first: the locals below hide them.
    local ENV_EXPIRATION="$AWS_CREDENTIALS_EXPIRATION" ENV_ACCOUNT_ID="$AWS_ACCOUNT_ID"
    local AWS_CREDENTIALS_EXPIRATION
    local AWS_ACCOUNT_ID

    # Check if AWS_METHOD is 'credentials'
    if [[ "$AWS_METHOD" == 'credentials' ]]; then
        # Check if all required AWS credentials exist in ~/.aws/credentials
        if ! grep -qs "\[default\]" ~/.aws/credentials; then
            printf "\n"
            log_info "No [default] profile in ~/.aws/credentials yet. The script logs in to create it."
            return 1
        fi
        if grep -q "aws_access_key_id = " ~/.aws/credentials && grep -q "aws_secret_access_key = " ~/.aws/credentials && grep -q "aws_session_token = " ~/.aws/credentials && grep -q "aws_credentials_expiration = " ~/.aws/credentials && grep -q "aws_account_id = " ~/.aws/credentials; then
            # sed, not grep -P: macOS grep has no Perl regex, so the check always failed there.
            AWS_CREDENTIALS_EXPIRATION=$(sed -n 's/^aws_credentials_expiration = \([0-9][0-9]*\).*/\1/p' ~/.aws/credentials | head -1)
            AWS_ACCOUNT_ID=$(sed -n 's/^aws_account_id = \([0-9][0-9]*\).*/\1/p' ~/.aws/credentials | head -1)
        else
            printf "\n"
            log_error "Missing AWS credentials in file."
            return 1
        fi
    # Check if AWS_METHOD is 'export'
    elif [[ "$AWS_METHOD" == 'export' ]]; then
        # Check if all required AWS credentials exist in environment
        if [[ -n "$AWS_ACCESS_KEY_ID" ]] && [[ -n "$AWS_SECRET_ACCESS_KEY" ]] && [[ -n "$AWS_SESSION_TOKEN" ]] && [[ -n "$ENV_EXPIRATION" ]]; then
            AWS_CREDENTIALS_EXPIRATION="$ENV_EXPIRATION"
            AWS_ACCOUNT_ID="$ENV_ACCOUNT_ID"
        else
            printf "\n"
            log_warning "Missing AWS credentials in environment."
            return 1
        fi
    else
        printf "\n"
        log_error 'Invalid AWS method. Use "credentials" or "export".'
        return 1
    fi

    log_info "Credentials found. Verifying..."

    # Check if AWS_CREDENTIALS_EXPIRATION is not empty and is a number
    if [[ -z "$AWS_CREDENTIALS_EXPIRATION" ]] || ! [[ "$AWS_CREDENTIALS_EXPIRATION" =~ ^[0-9]+$ ]]; then
        log_warning "Missing or invalid AWS credentials expiration date."
        return 1
    # Check if AWS_CREDENTIALS_EXPIRATION is not expired and AWS_ACCOUNT_ID is equal to ACCOUNT_ID
    elif [ "$CURRENT_MS" -gt "$AWS_CREDENTIALS_EXPIRATION" ] || [ "$AWS_ACCOUNT_ID" != "$ACCOUNT_ID" ]; then
        log_warning "Incorrect AWS IAM credentials (expired or invalid)."
        return 1
    else
        local difference=$(((AWS_CREDENTIALS_EXPIRATION - CURRENT_MS) / 60))
        log_info "Time remaining until credential expiration: $difference minutes"
        return 0
    fi
}

# wslview, from the wslu package, opens the Windows browser from WSL, for the next login. The script
# installs and writes nothing before a yes, removes no other package, and adds the BROWSER line once.
function offer_wslu {
    local answer
    [[ "$BROWSER" == "wslview" ]] && return 1
    if command -v wslview &>/dev/null; then
        printf "Would you like to add 'export BROWSER=wslview' to ~/.bashrc, so the next login opens your Windows browser? (y/n): "
    else
        printf "Would you like to install wslu with sudo apt-get, and add 'export BROWSER=wslview' to ~/.bashrc, so the next login opens your Windows browser? (y/n): "
    fi
    read -r answer
    if [[ $answer != "y" ]]; then
        printf "\n"
        return 1
    fi
    if ! command -v wslview &>/dev/null; then
        log_info "Installing wslu with apt-get..."
        sudo apt-get update && sudo apt-get install -y wslu || return 1
    fi
    grep -qxF 'export BROWSER=wslview' ~/.bashrc 2>/dev/null || echo 'export BROWSER=wslview' >>~/.bashrc
    export BROWSER=wslview
}

# True when the AWS CLI could not open a browser for its login page: any region, either login flow.
function browser_open_failed {
    [[ $1 == *"xdg-open: no method available for opening"* ]] || [[ $1 =~ gio:\ https://[^[:space:]]+:\ Operation\ not\ supported ]]
}

# Function to login with AWS SSO
function login_with_sso {

    # Any account ID in the answer means that the SSO session of the profile works. The profile can be in another
    # account than the role, which the script assumes after the login, in ACCOUNT_ID.
    ACCOUNT_ID_TEMP=$(aws sts get-caller-identity --query "Account" --profile "$AWS_PROFILE" | grep -o '[0-9]*')
    if ! [[ $ACCOUNT_ID_TEMP =~ ^[0-9]{12}$ ]]; then
        # Loop through the output of the AWS SSO login command
    log_warning "AWS SSO session expired, login needed."
    printf "\n"
    log_info "Logging in using AWS SSO..."
    printf "\n"
        local line browser_failed=false login_status flag
        flag=$(mktemp) && rm -f "$flag" || return 1
        # A pipeline, not a process substitution: PIPESTATUS keeps the exit status of aws on bash 3.2.
        # The loop runs in a subshell, so it leaves a flag file instead of a variable.
        aws sso login --profile "$AWS_PROFILE" 2>&1 | while IFS= read -r line; do
            printf '%s\n' "$line"
            # The AWS CLI waits for the login. Without a browser, the person opens the URL that it printed.
            if [[ ! -e $flag ]] && browser_open_failed "$line"; then
                : >"$flag"
                log_warning "The login cannot open a browser. Open the URL above in a browser, and log in there."
            fi
        done
        login_status=${PIPESTATUS[0]}
        if [[ -e $flag ]]; then browser_failed=true; fi
        rm -f "$flag"
        # One login only. On WSL, wslu opens the browser at the next login.
        if [[ $browser_failed == true ]] && is_wsl; then
            offer_wslu || true
        fi
        return "$login_status"
    else
        log_info "Session of profile $AWS_PROFILE still valid..."
    fi
}

# Function to get the expiration date of the AWS credentials
function expiration_date {
    # Check if the operating system is macOS
    if [[ "$OSTYPE" == "darwin"* ]]; then
        # If it is, use the macOS date command syntax
        date -v+1H -u +"%s"
    else
        # If it's not, use the Linux date command syntax
        date -d "+1 hour" +"%s"
    fi
}

# Writes the [default] profile of the AWS credentials file and keeps every other profile.
# The file holds keys, so only its owner may read it.
function write_default_profile {
    local file="$1" profile="$2" others=""
    mkdir -p "$(dirname "$file")" || return 1
    if [[ -f "$file" ]]; then
        others="$(awk '/^\[/ { skip = ($0 ~ /^\[default\][[:space:]]*$/) } !skip' "$file")" || return 1
    fi
    (
        umask 077
        {
            if [[ -n "$others" ]]; then printf '%s\n\n' "$others"; fi
            printf '%s\n' "$profile"
        } >"$file"
    ) || return 1
    chmod 600 "$file"
}

# Function to export the AWS credentials
function export_credentials {
    # Define the path to the AWS credentials file
    local AWS_CREDENTIALS_FILE=~/.aws/credentials
    local key_id secret token account

    if [[ "$AWS_METHOD" != 'credentials' && "$AWS_METHOD" != 'export' ]]; then
        echo "Invalid AWS_METHOD. It must be 'credentials' or 'export'."
        return 1
    fi
    # Every value comes from the JSON answer of assume-role. A missing or empty value stops the script before it
    # writes or exports anything: empty keys must never look like a login. A jq error also gives an empty value.
    key_id=$(echo "$AWS_STS_OUTPUT" | jq_value '.Credentials.AccessKeyId // empty' 2>/dev/null)
    secret=$(echo "$AWS_STS_OUTPUT" | jq_value '.Credentials.SecretAccessKey // empty' 2>/dev/null)
    token=$(echo "$AWS_STS_OUTPUT" | jq_value '.Credentials.SessionToken // empty' 2>/dev/null)
    account=$(echo "$AWS_STS_OUTPUT" | jq_value '.AssumedRoleUser.Arn // empty | split(":") | .[4] // empty' 2>/dev/null)
    if [[ -z "$key_id" || -z "$secret" || -z "$token" || -z "$account" ]]; then
        log_error "The answer of 'aws sts assume-role' holds no credentials. Nothing was written or exported."
        return 1
    fi

    if [[ "$AWS_METHOD" == 'credentials' ]]; then
        # If the method is 'credentials', write the [default] profile of the AWS credentials file
        write_default_profile "$AWS_CREDENTIALS_FILE" "[default]
aws_access_key_id = $key_id
aws_secret_access_key = $secret
aws_session_token = $token
aws_credentials_expiration = $(expiration_date)
aws_account_id = $account" || return 1
    else
        # If the method is 'export', export the credentials as environment variables
        export AWS_ACCESS_KEY_ID="$key_id"
        log_info "AWS_ACCESS_KEY_ID set."
        export AWS_SECRET_ACCESS_KEY="$secret"
        log_info "AWS_SECRET_ACCESS_KEY set."
        export AWS_SESSION_TOKEN="$token"
        log_info "AWS_SESSION_TOKEN set."
        export AWS_CREDENTIALS_EXPIRATION=$(expiration_date)
        export AWS_ACCOUNT_ID="$account"
    fi
}

# Function to assume an AWS role and save the credentials
function assume_role_and_save_credentials {
    # Assume the AWS role and save the output. Each value is one argument, whatever it holds.
    # --profile, as the session check uses: the AWS CLI prefers keys that the shell exports to AWS_PROFILE.
    # --output json: the profile can set text, table or yaml, and jq reads JSON only.
    if ! AWS_STS_OUTPUT=$(aws sts assume-role --profile "$AWS_PROFILE" --role-arn "arn:aws:iam::${ACCOUNT_ID}:role/${ROLE_NAME}" --role-session-name "$SESSION_USER" --output json); then
        return 1
    fi
    log_info "Updating credentials from assumed role..."
    # Export the credentials. A failure stops here, so the command never runs with other credentials.
    export_credentials || return 1

    # Check if the credentials were successfully set
    if [[ "$AWS_METHOD" == 'credentials' ]]; then
        if grep -q "\[default\]" ~/.aws/credentials && grep -q "aws_access_key_id = " ~/.aws/credentials && grep -q "aws_secret_access_key = " ~/.aws/credentials && grep -q "aws_session_token = " ~/.aws/credentials; then
            log_info "Variables set successfully in ~/.aws/credentials."
        else
            log_error "Cannot set variables in ~/.aws/credentials."
            return 1
        fi
    elif [[ "$AWS_METHOD" == 'export' ]]; then
        if [[ -n "$AWS_ACCESS_KEY_ID" ]] && [[ -n "$AWS_SECRET_ACCESS_KEY" ]] && [[ -n "$AWS_SESSION_TOKEN" ]] && [[ -n "$AWS_CREDENTIALS_EXPIRATION" ]]; then
            log_info "Environment variables set successfully."
        else
            log_error "Cannot set environment variables."
            return 1
        fi
    fi
}

# Function to check if AWS profiles are configured
function check_aws_profiles {
    local env="$1"
    local aws_profile_var="AWS_PROFILE_$env"
    local aws_profile="${!aws_profile_var}"
    
    log_info "Checking AWS profile configuration for environment: $env"
    
    # Check if AWS CLI is available
    if ! command -v aws &>/dev/null; then
        log_error "AWS CLI is not installed or not in PATH."
        return 1
    fi
    
    # Get list of configured profiles
    local configured_profiles
    if ! configured_profiles=$(aws configure list-profiles 2>/dev/null); then
        log_error "Cannot retrieve AWS profiles. Check your AWS configuration."
        printf "Make sure ~/.aws/config exists and is properly configured.\n"
        return 1
    fi
    # On Windows, the AWS CLI ends each line with CRLF.
    configured_profiles="${configured_profiles//$'\r'/}"
    
    # Check if the required profile exists: the whole line, as text
    if ! printf '%s\n' "$configured_profiles" | grep -qxF -- "$aws_profile"; then
        log_error "AWS profile '$aws_profile' is not configured."
        printf "Available profiles:\n"
        echo "$configured_profiles" | sed 's/^/  - /'
        printf "\nPlease configure the missing profile in ~/.aws/config\n"
        printf "Create it with: aws configure sso --profile %s\n" "$aws_profile"
        printf "\nRequired profile for environment '%s': %s\n" "$env" "$aws_profile"
        return 1
    fi
    
    log_info "AWS profile '$aws_profile' found and configured."
    return 0
}

# The AWS SDK and CLI read the key variables before the shared files, so static keys of the shell
# would win over the [default] profile that the credentials method writes.
function hide_static_keys {
    [[ "$AWS_METHOD" == "credentials" ]] || return 0
    if [[ -n "$AWS_ACCESS_KEY_ID$AWS_SECRET_ACCESS_KEY$AWS_SESSION_TOKEN" ]]; then
        unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN
        log_info "Hid the static AWS keys of your shell from the command: it reads the [default] profile."
    fi
}

# Function to set the AWS credentials
function set_aws_credentials {
    local display_env=$(echo "$ENV" | tr '[:upper:]' '[:lower:]')
    log_section "🔐 AWS EASY Authentication"
    log_info "🔐 AWS authentication for environment: ${display_env:-unknown}"
    log_info "🧩 Validating environment configuration..."
    # Check the environment variables
    check_required_variables "$1" || {
        log_error "Unable to validate required environment variables."
        return 1
    }
    # Set the environment
    set_environment "$1" || {
        log_error "Unable to configure AWS environment variables."
        return 1
    }
    # The local tools first: the check of the profiles needs the AWS CLI, and on WSL the config that
    # check_wsl copies.
    # Status 2: a check printed its own reason, such as an AWS CLI 1.
    prerequisites || {
        [ $? -eq 2 ] || log_error "Unable to install prerequisites."
        return 1
    }
    log_info "⚙️  Local prerequisites fulfilled."
    # Check if AWS profiles are properly configured
    check_aws_profiles "$ENV" || {
        log_error "AWS profiles not properly configured."
        return 1
    }
    log_info "🧰 AWS profile configuration verified."
    # Set the AWS user identifier file, the session user, and the AWS method
    set_aws_user_identifier_file || {
        log_error "Failed to prepare AWS user identifier file."
        return 1
    }
    set_session_user || {
        log_error "Failed to determine session user."
        return 1
    }
    set_aws_method || {
        log_error "Failed to determine AWS credential storage method."
        return 1
    }
    log_info "🆔 Using session user '$SESSION_USER' with method '$AWS_METHOD'."
    hide_static_keys
    write_user_and_method
    # Check if the credentials are valid
    valid_credentials || {
        # If they're not, login with AWS SSO
        login_with_sso || {
            log_error "AWS SSO login failed."
            return 1
        }
        printf "\n"
        log_info "🔑 Assuming role: $ROLE_NAME"
        # Assume the AWS role and save the credentials
        assume_role_and_save_credentials || {
            log_error "Assuming role '$ROLE_NAME' failed."
            return 1
        }
    }
    log_section "Successfully assumed role: $ROLE_NAME"
}

# Start of the script
# Set the AWS credentials
set_aws_credentials "$1" || {
    log_error "Failed to set AWS credentials."
    exit 1
}
