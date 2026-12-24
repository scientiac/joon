const fs = require('node:fs');
const path = require('node:path');

const settings = path.join(process.cwd(), 'node_modules/@react-native/gradle-plugin/settings.gradle.kts');
const source = fs.readFileSync(settings, 'utf8');
const plugin = /^plugins \{ id\("org\.gradle\.toolchains\.foojay-resolver-convention"\)\.version\("[^"]+"\) \}[\t ]*\r?$/m;

if (!plugin.test(source)) {
  throw new Error(`Expected Foojay settings plugin declaration in ${settings}`);
}

fs.writeFileSync(settings, source.replace(plugin, '// CI uses the JDK installed by setup-java.'));
