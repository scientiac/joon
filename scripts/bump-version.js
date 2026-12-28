const fs = require('node:fs');
const path = require('node:path');

const [version, changelog] = process.argv.slice(2);
if (!version || !changelog || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error('Usage: node scripts/bump-version.js <major.minor.patch> "short release note"');
  process.exit(2);
}

const [major, minor, patch] = version.split('.').map(Number);
if (major > 999 || minor > 99 || patch > 999) {
  throw new Error('Version parts exceed the stable Android versionCode ranges.');
}
if (!changelog.trim() || changelog.length > 500) {
  throw new Error('The F-Droid release note must be 1–500 characters.');
}

const appPath = path.join(__dirname, '..', 'app.json');
const packagePath = path.join(__dirname, '..', 'package.json');
const lockPath = path.join(__dirname, '..', 'package-lock.json');
const app = JSON.parse(fs.readFileSync(appPath, 'utf8'));
const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
const versionCode = major * 100_000 + minor * 1_000 + patch;
const highestAbiCode = versionCode * 10 + 4;

if (highestAbiCode > 2_100_000_000) {
  throw new Error('The ABI-specific Android versionCode would exceed Android’s limit.');
}

app.expo.version = version;
app.expo.android.versionCode = versionCode;
pkg.version = version;
lock.version = version;
lock.packages[''].version = version;

fs.writeFileSync(appPath, `${JSON.stringify(app, null, 2)}\n`);
fs.writeFileSync(packagePath, `${JSON.stringify(pkg, null, 2)}\n`);
fs.writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);

const changelogPath = path.join(
  __dirname,
  '..',
  'fastlane',
  'metadata',
  'android',
  'en-US',
  'changelogs',
  `${highestAbiCode}.txt`,
);
fs.mkdirSync(path.dirname(changelogPath), { recursive: true });
fs.writeFileSync(changelogPath, `${changelog.trim()}\n`);

console.log(`Prepared ${version} with base versionCode ${versionCode}.`);
console.log(`ABI build codes: ${versionCode * 10 + 1} through ${highestAbiCode}.`);
console.log(`Wrote ${path.relative(path.join(__dirname, '..'), changelogPath)}.`);
