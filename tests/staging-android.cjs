const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, readFileSync, readdirSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const script = resolve(__dirname, "../scripts/prepare-staging-android.cjs");
const stagingRef = "staging".padEnd(20, "a");
const stagingUrl = `https://${stagingRef}.supabase.co`;
const urlName = "SEC_GRABNGO_STAGING_SUPABASE_URL";
const keyName = "SEC_GRABNGO_STAGING_SUPABASE_PUBLISHABLE_KEY";

function keyFor(role, ref = stagingRef) {
  const claims = Buffer.from(JSON.stringify({ role, ref })).toString("base64url");
  return `fixture.${claims}.signature`;
}

function prepare(t, settings = {}, flags = []) {
  const destination = mkdtempSync(join(tmpdir(), "sec-grabngo-stage-test-"));
  t.after(() => rmSync(destination, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const name of [urlName, keyName, "SEC_GRABNGO_SUPABASE_URL", "SEC_GRABNGO_SUPABASE_PUBLISHABLE_KEY"]) {
    delete env[name];
  }
  const result = spawnSync(process.execPath, [script, destination, ...flags], {
    env: { ...env, ...settings }, encoding: "utf8"
  });
  return { destination, ...result };
}

test("staging assets use the explicit public connection and the separate application ID", t => {
  const key = "sb_publishable_test_fixture";
  const { status, stderr, destination } = prepare(t, {
    [urlName]: stagingUrl + "/",
    [keyName]: key,
    SEC_GRABNGO_SUPABASE_URL: "https://productionaaaaaaaaaa.supabase.co",
    SEC_GRABNGO_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_unused"
  });
  assert.equal(status, 0, stderr);
  const config = readFileSync(join(destination, "config.xml"), "utf8");
  assert.match(config, /id="com\.secgrabngo\.app\.staging"/);
  assert.ok(config.includes("<name>SEC Grab-N-Go (Staging)</name>"));
  assert.ok(config.includes(`<access origin="${stagingUrl}" />`));
  assert.match(readFileSync(join(destination, "www/index.html"), "utf8"), /src="cordova\.js"/);
  const window = { createSupabaseClient: (...args) => args };
  runInNewContext(readFileSync(join(destination, "www/js/supabase-config.js"), "utf8"), { window });
  assert.deepEqual(window.supabaseClient, [stagingUrl, key]);
});

test("browser staging keeps the same public connection and omits Cordova packaging", t => {
  const key = "sb_publishable_test_fixture";
  const { status, stderr, destination } = prepare(t, {
    [urlName]: stagingUrl,
    [keyName]: key
  }, ["--browser"]);
  assert.equal(status, 0, stderr);
  assert.deepEqual(readdirSync(destination), ["www"]);
  assert.doesNotMatch(readFileSync(join(destination, "www/index.html"), "utf8"), /src="cordova\.js"/);
  const window = { createSupabaseClient: (...args) => args };
  runInNewContext(readFileSync(join(destination, "www/js/supabase-config.js"), "utf8"), { window });
  assert.deepEqual(window.supabaseClient, [stagingUrl, key]);
});

test("accepts a legacy anon key for the same project", t => {
  const { status, stderr } = prepare(t, { [urlName]: stagingUrl, [keyName]: keyFor("anon") });
  assert.equal(status, 0, stderr);
});

test("rejects missing credentials, risky endpoints, privileged keys, and the wrong legacy project", t => {
  const defaults = { [urlName]: stagingUrl, [keyName]: "sb_publishable_test_fixture" };
  for (const [overrides, message] of [
    [{ [keyName]: "" }, /Set SEC_GRABNGO_STAGING/],
    [{ [urlName]: stagingUrl.replace("https:", "http:") }, /default HTTPS URL/],
    [{ [urlName]: stagingUrl + "/rest/v1" }, /default HTTPS URL/],
    [{ SEC_GRABNGO_SUPABASE_URL: stagingUrl + "/" }, /separate project/],
    [{ [keyName]: "sb_secret_forbidden_fixture" }, /Privileged keys are rejected/],
    [{ [keyName]: keyFor("service_role") }, /Privileged keys are rejected/],
    [{ [keyName]: keyFor("anon", "wrong-project") }, /does not belong/]
  ]) {
    const { status, stderr, destination } = prepare(t, { ...defaults, ...overrides });
    assert.equal(status, 1, JSON.stringify(Object.keys(overrides)));
    assert.match(stderr, message);
    assert.doesNotMatch(stderr, /forbidden_fixture|fixture\./);
    assert.deepEqual(readdirSync(destination), []);
  }
});
