#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const DEPLOYMENT_DIR = path.join(ROOT_DIR, 'deployment');
const REMOTES_DIR = path.join(DEPLOYMENT_DIR, 'remotes');
const MANIFEST_PATH = path.join(DEPLOYMENT_DIR, 'manifest.json');

const REMOTES = ['product', 'cart', 'order'];

function writeManifestAtomic(manifest) {
  const tmpPath = `${MANIFEST_PATH}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, MANIFEST_PATH);
}

function main() {
  if (!fs.existsSync(REMOTES_DIR)) {
    console.log('[clean-versions] Không có thư mục deployment/remotes/. Không có gì để dọn.');
    return;
  }

  let manifest = {};
  if (fs.existsSync(MANIFEST_PATH)) {
    manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  }

  let manifestChanged = false;
  const removed = [];

  for (const remote of REMOTES) {
    const remoteDir = path.join(REMOTES_DIR, remote);
    if (!fs.existsSync(remoteDir)) continue;

    const v1Entry = path.join(remoteDir, 'v1', 'remoteEntry.js');
    if (fs.existsSync(v1Entry)) {
      const v1Url = `/remotes/${remote}/v1/remoteEntry.js`;
      if (manifest[remote] !== v1Url) {
        manifest[remote] = v1Url;
        manifestChanged = true;
      }
    }

    for (const entry of fs.readdirSync(remoteDir, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name !== 'v1') {
        const target = path.join(remoteDir, entry.name);
        fs.rmSync(target, { recursive: true, force: true });
        removed.push(`${remote}/${entry.name}`);
      }
    }
  }

  if (manifestChanged && fs.existsSync(DEPLOYMENT_DIR)) {
    writeManifestAtomic(manifest);
    console.log('[clean-versions] Đã đưa deployment/manifest.json về v1.');
  }

  if (removed.length > 0) {
    console.log(`[clean-versions] Đã xóa các phiên bản thử nghiệm: ${removed.join(', ')}`);
  } else {
    console.log('[clean-versions] Không có phiên bản nào khác v1 cần xóa.');
  }

  console.log('[clean-versions] Lưu ý: nếu đã sửa config.js/config.ts sang v2, hãy đổi lại về v1 trước lần demo tiếp theo.');
}

main();
