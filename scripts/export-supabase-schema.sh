#!/usr/bin/env bash
set -euo pipefail
umask 077

command -v node >/dev/null && command -v npx >/dev/null || {
  printf '%s\n' 'Install Node.js with npm before running the schema export.' >&2
  exit 1
}

read -r -p 'Original Supabase project reference: ' project_ref
read -r -s -p 'Original database connection URI (hidden): ' source_uri
printf '\n'

# Check the project reference in the connection and use verified TLS.
source_uri=$(printf '%s' "$source_uri" | node -e '
  const { readFileSync, statSync } = require("node:fs");
  const { resolve } = require("node:path");
  const ref = process.argv[1];
  function reject(message) {
    console.error(message);
    process.exit(1);
  }
  const input = readFileSync(0, "utf8").trim();
  if (!/^[a-z0-9]{20}$/.test(ref) || !URL.canParse(input)) {
    reject("Use the original project reference and a Supabase database URI from Connect.");
  }
  const url = new URL(input);
  const direct = url.hostname === "db." + ref + ".supabase.co" && url.username === "postgres";
  const pooler = url.hostname.endsWith(".pooler.supabase.com") && url.username === "postgres." + ref;
  if (!["postgresql:", "postgres:"].includes(url.protocol) ||
      !(direct || pooler) || (url.port && url.port !== "5432") ||
      url.pathname !== "/postgres" || url.hash) {
    reject("Use the original project’s direct or Session pooler URI on port 5432.");
  }
  let password;
  try {
    password = decodeURIComponent(url.password);
  } catch {
    reject("Percent-encode special characters in the database password.");
  }
  if (!password || /\[YOUR[-_]PASSWORD\]|\[YOUR[-_]DATABASE[-_]PASSWORD\]/i.test(password)) {
    reject("Fill the database password placeholder on your own machine before pasting the URI.");
  }
  let ca = "system";
  if (process.env.SEC_GRABNGO_SOURCE_CA_FILE) {
    ca = resolve(process.env.SEC_GRABNGO_SOURCE_CA_FILE);
    if (!statSync(ca, { throwIfNoEntry: false })?.isFile()) {
      reject("Select the downloaded Supabase database root certificate.");
    }
  }
  url.search = "";
  url.searchParams.set("sslmode", "verify-full");
  url.searchParams.set("sslrootcert", ca);
  process.stdout.write(url.href);
' "$project_ref")

destination=$(mktemp -d "${TMPDIR:-/tmp}/sec-grabngo-schema.XXXXXX")
trap 'rm -rf -- "$destination"' EXIT

# A plain Supabase CLI dump invokes pg_dump in schema-only mode.
# Run outside the checkout so linked project settings are not used.
(
  cd "$destination"
  export SUPABASE_HOME="$destination/.cli"
  npx --yes supabase@3.5.0 db dump --remote="$source_uri" -f application-schema.sql
  npx --yes supabase@3.5.0 db dump --remote="$source_uri" --schema auth,storage -f managed-schema-reference.sql
)
test -s "$destination/application-schema.sql"
test -s "$destination/managed-schema-reference.sql"
rm -rf -- "$destination/.cli"

unset source_uri
trap - EXIT
printf 'Private export saved in %s\n' "$destination"
