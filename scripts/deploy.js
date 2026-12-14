#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const APPS_DIR = path.join(ROOT_DIR, 'apps');
const DEPLOYMENT_DIR = path.join(ROOT_DIR, 'deployment');
const MANIFEST_PATH = path.join(DEPLOYMENT_DIR, 'manifest.json');

const VALID_REMOTES = new Set(['product', 'cart', 'order']);
const VERSION_REGEX = /^v[a-zA-Z0-9._-]+$/;

function fail(message) {
  console.error(`[deploy] Lỗi: ${message}`);
  process.exit(1);
}

function readManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    return {};
  }
  const raw = fs.readFileSync(MANIFEST_PATH, 'utf8');
  return JSON.parse(raw);
}

function writeManifestAtomic(manifest) {
  fs.mkdirSync(DEPLOYMENT_DIR, { recursive: true });
  const tmpPath = `${MANIFEST_PATH}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, MANIFEST_PATH);
}

function runBuild(appName) {
  const appDir = path.join(APPS_DIR, appName);
  if (!fs.existsSync(appDir)) {
    fail(`Không tìm thấy thư mục ứng dụng: ${appDir}`);
  }
  console.log(`[deploy] Đang build "${appName}"...`);
  execSync('npm run build', {
    cwd: appDir,
    stdio: 'inherit',
  });
  return path.join(appDir, 'dist');
}

function deployShell() {
  const distDir = runBuild('shell');
  const indexHtml = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexHtml)) {
    fail('Build Shell không tạo ra dist/index.html');
  }

  fs.mkdirSync(DEPLOYMENT_DIR, { recursive: true });

  // Publish index.html and assets/ without deleting deployment/remotes/ or manifest.json
  fs.copyFileSync(indexHtml, path.join(DEPLOYMENT_DIR, 'index.html'));

  const srcAssets = path.join(distDir, 'assets');
  const destAssets = path.join(DEPLOYMENT_DIR, 'assets');
  if (fs.existsSync(destAssets)) {
    fs.rmSync(destAssets, { recursive: true, force: true });
  }
  if (fs.existsSync(srcAssets)) {
    fs.cpSync(srcAssets, destAssets, { recursive: true });
  }

  console.log('[deploy] Đã publish Shell vào deployment/ (giữ nguyên remotes/ và manifest.json).');
}

function deployRemote(remoteName, version) {
  if (!VALID_REMOTES.has(remoteName)) {
    fail(`Remote không hợp lệ "${remoteName}". Hợp lệ: product, cart, order, shell.`);
  }
  if (!version || !VERSION_REGEX.test(version)) {
    fail(`Version không hợp lệ "${version || ''}". Ví dụ hợp lệ: v1, v2, v-error.`);
  }

  const targetDir = path.join(DEPLOYMENT_DIR, 'remotes', remoteName, version);
  if (fs.existsSync(targetDir)) {
    fail(`Thư mục release đã tồn tại (${targetDir}). Không ghi đè release đã publish.`);
  }

  const distDir = runBuild(remoteName);
  const remoteEntry = path.join(distDir, 'remoteEntry.js');
  if (!fs.existsSync(remoteEntry)) {
    fail(`Không tìm thấy remoteEntry.js sau khi build ${remoteName} (${remoteEntry}).`);
  }

  fs.mkdirSync(path.dirname(targetDir), { recursive: true });
  fs.cpSync(distDir, targetDir, { recursive: true });

  const manifest = readManifest();
  manifest[remoteName] = `/remotes/${remoteName}/${version}/remoteEntry.js`;
  writeManifestAtomic(manifest);

  console.log(`[deploy] Đã deploy ${remoteName} (${version}) -> ${manifest[remoteName]}`);
}

function main() {
  const [, , target, version] = process.argv;
  if (!target) {
    fail('Cách dùng: node scripts/deploy.js <product|cart|order> <version> hoặc node scripts/deploy.js shell');
  }

  if (target === 'shell') {
    deployShell();
    return;
  }

  deployRemote(target, version);
}

main();
