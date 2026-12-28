// https://docs.expo.dev/guides/using-eslint/
module.exports = {
  extends: 'expo',
  overrides: [
    {
      // Unit tests run in Node (node --test), not in React Native.
      files: ['**/*.test.mjs'],
      env: { node: true },
      rules: {
        // The import plugin cannot parse the .ts modules the tests import.
        'import/namespace': 'off',
      },
    },
  ],
};
