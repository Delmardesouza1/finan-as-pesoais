const { withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

module.exports = function withMlkitOcrGradleFix(config) {
  return withDangerousMod(config, [
    'android',
    async config => {
      const gradlePath = path.join(
        config.modRequest.projectRoot,
        'node_modules/react-native-mlkit-ocr/android/build.gradle'
      );
      let gradle = fs.readFileSync(gradlePath, 'utf8');
      gradle = gradle.replace(/^\s*jcenter\(\)\s*$/gm, '');
      fs.writeFileSync(gradlePath, gradle);
      return config;
    },
  ]);
};
