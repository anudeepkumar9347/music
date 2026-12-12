const { withAppBuildGradle } = require('@expo/config-plugins');

/**
 * Keep Android's generated CMake/Ninja files under a short Windows path.
 * This is added to the app's cmake externalNativeBuild block so it survives
 * `expo prebuild` and remains a no-op on non-Windows build hosts.
 */
function withCmakeStaging(config) {
  return withAppBuildGradle(config, (config) => {
    const source = config.modResults.contents;

    if (source.includes('buildStagingDirectory')) {
      return config;
    }

    const cmakeBlock = /(cmake\s*\{)/;
    if (!cmakeBlock.test(source)) {
      throw new Error(
        'withCmakeStaging could not find the Android cmake block in app/build.gradle.',
      );
    }

    config.modResults.contents = source.replace(
      cmakeBlock,
      `$1\n            if (System.getProperty('os.name').toLowerCase().contains('windows')) {\n                buildStagingDirectory file('C:/cxx')\n            }`,
    );

    return config;
  });
}

module.exports = withCmakeStaging;
