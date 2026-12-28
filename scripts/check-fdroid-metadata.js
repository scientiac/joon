const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8').trim();
const app = JSON.parse(read('app.json')).expo;
const [major, minor, patch] = app.version.split('.').map(Number);
const expectedCode = major * 100_000 + minor * 1_000 + patch;
if (app.android.versionCode !== expectedCode) {
  throw new Error(`app.json versionCode must be ${expectedCode} for ${app.version}.`);
}

const summary = read('fastlane/metadata/android/en-US/short_description.txt');
if (summary.length > 80 || summary.endsWith('.')) {
  throw new Error('F-Droid summary must be at most 80 characters and have no final period.');
}
if (read('fastlane/metadata/android/en-US/full_description.txt').length > 4000) {
  throw new Error('F-Droid description exceeds 4000 characters.');
}
if (read('fastlane/metadata/android/en-US/title.txt').length > 50) {
  throw new Error('F-Droid title exceeds 50 characters.');
}

function dimensions(relative) {
  const bytes = fs.readFileSync(path.join(root, relative));
  if (bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a') {
    throw new Error(`${relative} must be a PNG.`);
  }
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

const icon = dimensions('fastlane/metadata/android/en-US/images/icon.png');
const feature = dimensions('fastlane/metadata/android/en-US/images/featureGraphic.png');
if (icon[0] !== 512 || icon[1] !== 512) throw new Error('F-Droid icon must be 512×512.');
if (feature[0] !== 1024 || feature[1] !== 500) {
  throw new Error('F-Droid feature graphic must be 1024×500.');
}

const screenshots = path.join(
  root,
  'fastlane/metadata/android/en-US/images/phoneScreenshots',
);
const names = fs.readdirSync(screenshots).sort((a, b) => Number.parseInt(a) - Number.parseInt(b));
if (!names.length || names.some((name, index) => name !== `${index + 1}.png`)) {
  throw new Error('Phone screenshots must be numbered 1.png, 2.png, and so on.');
}
for (const name of names) dimensions(path.join(
  'fastlane/metadata/android/en-US/images/phoneScreenshots',
  name,
));

const highestAbiCode = expectedCode * 10 + 4;
const changelog = `fastlane/metadata/android/en-US/changelogs/${highestAbiCode}.txt`;
if (read(changelog).length > 500) throw new Error(`${changelog} exceeds 500 characters.`);

console.log(`F-Droid metadata checks passed for Joon ${app.version}.`);
