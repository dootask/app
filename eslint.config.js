// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'ios/*', 'android/*', 'scripts/*'],
  },
  {
    // 会话界面库保持独立：不能引用包外的 App 代码
    files: ['packages/chat-ui/**'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{ group: ['../../*'], message: 'chat-ui 不能引用包外代码，主题与文案由使用方注入' }],
      }],
    },
  },
]);
