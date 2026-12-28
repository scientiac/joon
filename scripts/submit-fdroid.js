const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const token = process.env.FDROID_GITLAB_TOKEN;
const sourceProject = process.env.FDROID_GITLAB_PROJECT;
const requestedRelease = process.env.APP_RELEASE;
if (!token || !sourceProject || !requestedRelease) {
  throw new Error('Set FDROID_GITLAB_TOKEN, FDROID_GITLAB_PROJECT, and APP_RELEASE.');
}

const app = require('../app.json').expo;
const version = app.version;
const baseCode = app.android.versionCode;
const tag = requestedRelease.startsWith('v') ? requestedRelease : `v${requestedRelease}`;
if (tag !== `v${version}`) {
  throw new Error(`Release ${tag} does not match app.json version ${version}.`);
}

const release = JSON.parse(
  execFileSync('gh', ['release', 'view', tag, '--json', 'assets'], { encoding: 'utf8' }),
);
const expectedCodes = [1, 2, 3, 4].map((slot) => baseCode * 10 + slot);
for (const code of expectedCodes) {
  const expected = `joon-${version}-${code}.apk`;
  if (!release.assets.some((asset) => asset.name === expected)) {
    throw new Error(`GitHub release ${tag} is missing ${expected}; run the ABI build first.`);
  }
}

const downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'joon-fdroid-'));
let signingKey;
try {
  for (const code of expectedCodes) {
    const asset = `joon-${version}-${code}.apk`;
    execFileSync('gh', ['release', 'download', tag, '--pattern', asset, '--dir', downloadDir]);
    const apkPath = path.join(downloadDir, asset);
    let details = '';
    let match = null;

    const sdkRoot = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
    if (sdkRoot) {
      const buildToolsDir = path.join(sdkRoot, 'build-tools');
      if (fs.existsSync(buildToolsDir)) {
        const versions = fs.readdirSync(buildToolsDir).sort();
        const apksigner = path.join(buildToolsDir, versions.at(-1), 'apksigner');
        if (fs.existsSync(apksigner)) {
          details = execFileSync(apksigner, ['verify', '--print-certs', apkPath], {
            encoding: 'utf8',
          });
          match = details.match(/certificate SHA-256 digest:\s*([A-Fa-f0-9:]+)/i);
        }
      }
    }

    if (!match) {
      details = execFileSync('keytool', ['-printcert', '-jarfile', apkPath], {
        encoding: 'utf8',
      });
      match = details.match(/SHA256:\s*([A-Fa-f0-9:]+)/);
    }

    if (!match) {
      throw new Error(
        `Could not read signing certificate from ${asset}.\n${details.trim()}`,
      );
    }
    const fingerprint = match[1].replaceAll(':', '').toLowerCase();
    if (signingKey && fingerprint !== signingKey) {
      throw new Error('The four ABI APKs do not use the same signing key.');
    }
    signingKey = fingerprint;
  }
} finally {
  fs.rmSync(downloadDir, { recursive: true, force: true });
}

let commit;
try {
  execFileSync('git', ['fetch', '--no-tags', 'origin', `refs/tags/${tag}:refs/tags/${tag}`, '--depth=1'], {
    stdio: 'ignore',
  });
  commit = execFileSync('git', ['rev-parse', `${tag}^{commit}`], { encoding: 'utf8' }).trim();
} catch {
  const releaseCommit = JSON.parse(
    execFileSync('gh', ['release', 'view', tag, '--json', 'targetCommitish'], { encoding: 'utf8' }),
  );
  commit = execFileSync('git', ['rev-parse', releaseCommit.targetCommitish], { encoding: 'utf8' }).trim();
}

const abis = [
  ['armeabi-v7a', 1],
  ['arm64-v8a', 2],
  ['x86', 3],
  ['x86_64', 4],
];
const nodeVersion = '22.23.2';
const nodeArchive = `node-v${nodeVersion}-linux-x64.tar.gz`;
const nodeSha256 = 'b294a556e639d64338823920e5866c21c02741742d2e1529ee1a225c1ec9252a';
const builds = abis.map(([abi, slot]) => {
  const vercode = baseCode * 10 + slot;
  return [
    `  - versionName: ${version}`,
    `    versionCode: ${vercode}`,
    `    commit: ${commit}`,
    '    sudo:',
    '      - echo "deb https://deb.debian.org/debian bookworm main" > /etc/apt/sources.list.d/bookworm.list',
    '      - apt-get update',
    '      - apt-get install -y -t bookworm openjdk-17-jdk-headless',
    '      - update-alternatives --set java /usr/lib/jvm/java-17-openjdk-amd64/bin/java',
    '      - update-alternatives --set javac /usr/lib/jvm/java-17-openjdk-amd64/bin/javac',
    `      - curl -fL https://nodejs.org/dist/v${nodeVersion}/${nodeArchive} -o`,
    `        /tmp/${nodeArchive}`,
    `      - echo "${nodeSha256}  /tmp/${nodeArchive}"`,
    '        | sha256sum -c -',
    `      - tar -xzf /tmp/${nodeArchive} --strip-components=1 -C /usr/local`,
    `      - rm /tmp/${nodeArchive}`,
    '    output: android/app/build/outputs/apk/release/app-release-unsigned.apk',
    '    prebuild:',
    '      - npm ci --loglevel=error',
    '      - EXPO_NO_TELEMETRY=1 VERSION_CODE=$$VERCODE$$ npx expo prebuild --platform',
    '        android --clean --no-install',
    "      - sed -i '/signingConfig System.getenv/d' android/app/build.gradle",
    '    scanignore:',
    '      - node_modules',
    '    build:',
    '      - pushd android',
    `      - VERSION_CODE=$$VERCODE$$ gradlew-fdroid assembleRelease --no-daemon -PreactNativeArchitectures=${abi}`,
    '      - popd',
  ].join('\n');
}).join('\n\n');

const metadata = [
  'Categories:',
  '  - Internet',
  'License: MIT',
  'AuthorName: scientiac',
  'WebSite: https://joon.3o14.com',
  'SourceCode: https://github.com/scientiac/joon',
  'IssueTracker: https://github.com/scientiac/joon/issues',
  'Changelog: https://github.com/scientiac/joon/releases',
  '',
  'RepoType: git',
  'Repo: https://github.com/scientiac/joon.git',
  'Binaries: https://github.com/scientiac/joon/releases/download/v%v/joon-%v-%c.apk',
  '',
  'Builds:',
  builds,
  '',
  `AllowedAPKSigningKeys: ${signingKey}`,
  '',
  'AutoUpdateMode: Version',
  'UpdateCheckMode: Tags ^v[\\d.]+$',
  'VercodeOperation:',
  '  - 10 * %c + 1',
  '  - 10 * %c + 2',
  '  - 10 * %c + 3',
  '  - 10 * %c + 4',
  'UpdateCheckData: app.json|"versionCode":\\s*(\\d+)|.|"version":\\s*"([\\d.]+)"',
  `CurrentVersion: ${version}`,
  `CurrentVersionCode: ${baseCode * 10 + 4}`,
  '',
].join('\n');

const api = 'https://gitlab.com/api/v4';
const headers = { 'PRIVATE-TOKEN': token, 'Content-Type': 'application/json' };
async function request(method, endpoint, body) {
  const response = await fetch(`${api}${endpoint}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`GitLab API ${method} failed (${response.status}): ${data.message ?? 'request error'}`);
  }
  return data;
}

async function main() {
  const source = await request('GET', `/projects/${encodeURIComponent(sourceProject)}`);
  const upstream = await request('GET', `/projects/${encodeURIComponent('fdroid/fdroiddata')}`);
  const branch = `new-app-space-scientiac-joon-${version}`;
  const branchEndpoint = `/projects/${source.id}/repository/branches`;
  const existingBranch = await fetch(
    `${api}${branchEndpoint}/${encodeURIComponent(branch)}`,
    { headers },
  );
  if (!existingBranch.ok) {
    await request('POST', branchEndpoint, {
      branch,
      ref: source.default_branch,
    });
  }

  const filePath = encodeURIComponent('metadata/space.scientiac.joon.yml');
  const fileEndpoint = `/projects/${source.id}/repository/files/${filePath}`;
  const existing = await fetch(`${api}${fileEndpoint}?ref=${encodeURIComponent(branch)}`, { headers });
  await request(existing.ok ? 'PUT' : 'POST', fileEndpoint, {
    branch,
    content: metadata,
    commit_message: `New App: Joon (${version})`,
  });

  const openMrs = await request(
    'GET',
    `/projects/${upstream.id}/merge_requests?state=opened&source_branch=${encodeURIComponent(branch)}&source_project_id=${source.id}`,
  );
  const openMr = openMrs.find(
    (candidate) => candidate.source_branch === branch && candidate.source_project_id === source.id,
  );
  if (openMr) {
    console.log(`F-Droid merge request already open and updated: ${openMr.web_url}`);
    return;
  }

  let mr;
  try {
    mr = await request('POST', `/projects/${source.id}/merge_requests`, {
      source_branch: branch,
      target_branch: upstream.default_branch,
      target_project_id: upstream.id,
      title: `New App: Joon (${version})`,
      description: [
        'Adds Joon, an Android smolweb browser.',
        'The app source and Fastlane listing are public at https://github.com/scientiac/joon.',
        'The build recipe runs Expo prebuild from the locked npm dependencies, builds four ABI APKs,',
        'and references the corresponding upstream release APKs for reproducibility checks.',
        'Please run the normal F-Droid metadata and build checks.',
      ].join('\n\n'),
    });
  } catch (error) {
    if (!error.message.includes('(409)')) throw error;
    const racedMrs = await request(
      'GET',
      `/projects/${upstream.id}/merge_requests?state=opened&source_branch=${encodeURIComponent(branch)}&source_project_id=${source.id}`,
    );
    const racedMr = racedMrs.find(
      (candidate) => candidate.source_branch === branch && candidate.source_project_id === source.id,
    );
    if (!racedMr) throw error;
    mr = racedMr;
  }
  console.log(`Opened F-Droid merge request: ${mr.web_url}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
