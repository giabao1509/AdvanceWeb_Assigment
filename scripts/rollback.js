#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const DEPLOYMENT_DIR = path.join(ROOT_DIR, 'deployment');
const MANIFEST_PATH = path.join(DEPLOYMENT_DIR, 'manifest.json');

const VALID_REMOTES = new Set(['product', 'cart', 'order']);
const VERSION_REGEX = /^v[a-zA-Z0-9._-]+$/;

function fail(message) {
  console.error(`[rollback] Lỗi: ${message}`);
  process.exit(1);
}

function readManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    fail(`Không tìm thấy manifest tại ${MANIFEST_PATH}`);
  }
  const raw = fs.readFileSync(MANIFEST_PATH, 'utf8');
  return JSON.parse(raw);
}

function writeManifestAtomic(manifest) {
  const tmpPath = `${MANIFEST_PATH}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, MANIFEST_PATH);
}

function main() {
  const [, , remoteName, version] = process.argv;
  if (!remoteName || !version) {
    fail('Cách dùng: node scripts/rollback.js <product|cart|order> <version>');
  }
  if (!VALID_REMOTES.has(remoteName)) {
    fail(`Remote không hợp lệ "${remoteName}". Hợp lệ: product, cart, order.`);
  }
  if (!VERSION_REGEX.test(version)) {
    fail(`Version không hợp lệ "${version}". Ví dụ hợp lệ: v1, v2.`);
  }

  const artifactEntry = path.join(
    DEPLOYMENT_DIR,
    'remotes',
    remoteName,
    version,
    'remoteEntry.js'
  );
  if (!fs.existsSync(artifactEntry)) {
    fail(`Không tìm thấy artifact ${remoteName} (${version}) tại ${artifactEntry}.`);
  }

  const manifest = readManifest();
  manifest[remoteName] = `/remotes/${remoteName}/${version}/remoteEntry.js`;
  writeManifestAtomic(manifest);

  console.log(`[rollback] Đã chuyển ${remoteName} về ${version} -> ${manifest[remoteName]}`);
  console.log('[rollback] Không build lại ứng dụng, không xóa các phiên bản khác.');
}

main();
