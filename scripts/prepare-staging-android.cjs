const { execFileSync } = require("node:child_process");
const {
  copyFileSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync
} = require("node:fs");
const { dirname, join, resolve } = require("node:path");

const root = realpathSync(resolve(__dirname, ".."));
const projectUrl = process.env.SEC_GRABNGO_STAGING_SUPABASE_URL?.trim();
const publicKey = process.env.SEC_GRABNGO_STAGING_SUPABASE_PUBLISHABLE_KEY?.trim();

function requireStagingCredentials() {
  if (!projectUrl || !publicKey) {
    throw new Error("Set SEC_GRABNGO_STAGING_SUPABASE_URL and SEC_GRABNGO_STAGING_SUPABASE_PUBLISHABLE_KEY.");
  }

  const match = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(projectUrl);
  if (!match) throw new Error("Use the staging project's default HTTPS URL from Supabase Connect.");
  const url = new URL(projectUrl);
  const existingUrl = process.env.SEC_GRABNGO_SUPABASE_URL?.trim();
  if (existingUrl && URL.canParse(existingUrl) && new URL(existingUrl).origin === url.origin) {
    throw new Error("Choose a separate project for staging. The staging URL matches the existing app URL.");
  }

  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(publicKey)) return url.origin;

  let claims;
  const jwt = /^[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+$/.exec(publicKey);
  if (jwt) {
    try {
      claims = JSON.parse(Buffer.from(jwt[1], "base64url").toString("utf8"));
    } catch {
      // Reject malformed JWTs with the same message as other unsupported keys.
    }
  }

  if (claims?.role !== "anon") {
    throw new Error("Use a Supabase publishable key or legacy anon key. Privileged keys are rejected.");
  }
  if (claims.ref !== match[1]) {
    throw new Error("The legacy anon key does not belong to the staging project URL.");
  }
  return url.origin;
}

function prepare(destination, target) {
  if (!destination || readdirSync(destination).length !== 0) {
    throw new Error("Provide a new, empty staging build directory.");
  }
  if (target !== undefined && target !== "--browser") {
    throw new Error("Use --browser for a browser-only staging directory.");
  }
  const browser = target === "--browser";
  const url = requireStagingCredentials();
  const config = browser ? null : androidConfig(url);

  const assets = execFileSync("git", ["ls-files", "-z", "--", "www"], { cwd: root, encoding: "utf8" })
    .split("\0").filter(file => file && file !== "www/js/supabase-config.js");

  const files = browser ? assets : [...assets, "package.json", "package-lock.json"];
  for (const file of files) {
    const source = join(root, file);
    if (realpathSync(source) !== source) throw new Error("Staging inputs must be regular checkout files.");
    const target = join(destination, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
  }
  if (browser) {
    const index = join(destination, "www/index.html");
    const html = readFileSync(index, "utf8");
    writeFileSync(index, html.replace(/^<script src="cordova\.js"><\/script>\r?\n/m, ""));
  } else {
    writeFileSync(join(destination, "config.xml"), config);
  }
  writeFileSync(join(destination, "www/js/supabase-config.js"),
    `window.supabaseClient = window.createSupabaseClient(${JSON.stringify(url)}, ${JSON.stringify(publicKey)});\n`);
}

function androidConfig(url) {
  const template = readFileSync(join(root, "config.xml"), "utf8");
  const config = template
    .replace(/(<widget\b[^>]*\bid=)(["'])com\.secgrabngo\.app\2/, '$1"com.secgrabngo.app.staging"')
    .replace(/<name>SEC Grab-N-Go<\/name>/, "<name>SEC Grab-N-Go (Staging)</name>")
    .replace("</widget>", `    <access origin="${url}" />\n</widget>`);
  if (!config.includes('id="com.secgrabngo.app.staging"') ||
      !config.includes("<name>SEC Grab-N-Go (Staging)</name>")) {
    throw new Error("The Cordova widget template no longer matches the staging app configuration.");
  }
  return config;
}

try {
  prepare(process.argv[2], process.argv[3]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
