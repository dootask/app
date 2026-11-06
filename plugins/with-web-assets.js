const fs = require('node:fs');
const path = require('node:path');
const { createRunOncePlugin, IOSConfig, withDangerousMod, withXcodeProject } = require('expo/config-plugins');

/** 没有内置前端时的占位入口：本地静态服务启动时要求 web/index.html 存在 */
const PLACEHOLDER = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>DooTask local</title>
  </head>
  <body><main>DooTask local</main></body>
</html>
`;

/**
 * 内置前端（主仓库 ./cmd expo build 生成到 assets/web/，不进 git）复制进原生工程；
 * 没生成过时写入占位入口，开发包照常能启动本地静态服务
 */
function copyAssets(config, destination) {
  const source = path.join(config.modRequest.projectRoot, 'assets', 'web');
  fs.rmSync(destination, { recursive: true, force: true });
  if (fs.existsSync(path.join(source, 'index.html'))) {
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.cpSync(source, destination, { recursive: true, dereference: true });
  } else {
    console.warn('[with-web-assets] assets/web/ 没有内置前端（主仓库 ./cmd expo build 生成），写入占位入口');
    fs.mkdirSync(destination, { recursive: true });
    fs.writeFileSync(path.join(destination, 'index.html'), PLACEHOLDER);
  }
}

function withWebAssets(config) {
  config = withDangerousMod(config, ['android', async (mod) => {
    copyAssets(mod, path.join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main', 'assets', 'web'));
    return mod;
  }]);

  return withXcodeProject(config, (mod) => {
    const { platformProjectRoot, projectName } = mod.modRequest;
    copyAssets(mod, path.join(platformProjectRoot, projectName, 'web'));
    const project = mod.modResults;
    IOSConfig.XcodeUtils.addResourceFileToGroup({
      filepath: `${projectName}/web`,
      groupName: projectName,
      isBuildFile: true,
      project,
    });
    // 蓝色 folder reference 保留目录结构，Bundle 中的根目录固定为 web/。
    for (const reference of Object.values(project.pbxFileReferenceSection())) {
      if (typeof reference !== 'object' || !reference) continue;
      const resourcePath = String(reference.path).replace(/^"|"$/g, '');
      if (resourcePath === 'web' || resourcePath === `${projectName}/web`) {
        reference.lastKnownFileType = 'folder';
        delete reference.explicitFileType;
        delete reference.fileEncoding;
      }
    }
    return mod;
  });
}

module.exports = createRunOncePlugin(withWebAssets, 'with-web-assets', '1.0.0');
