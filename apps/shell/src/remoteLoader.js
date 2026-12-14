const EXPECTED_CONTRACT_VERSION = 1;

let manifestPromise = null;
const scriptPromises = new Map();
const containerInitPromises = new Map();
const remoteModulePromises = new Map();

function fetchManifest() {
  if (!manifestPromise) {
    manifestPromise = fetch('/manifest.json', { cache: 'no-store' })
      .then((res) => {
        if (!res.ok) {
          throw new Error(`Không thể tải manifest.json (HTTP ${res.status})`);
        }
        return res.json();
      })
      .catch((err) => {
        manifestPromise = null;
        throw err;
      });
  }
  return manifestPromise;
}

function loadScript(url) {
  if (scriptPromises.has(url)) {
    return scriptPromises.get(url);
  }

  const promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.type = 'text/javascript';
    script.async = true;

    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      scriptPromises.delete(url);
      reject(new Error(`Không thể tải script remote: ${url}`));
    };

    document.head.appendChild(script);
  });

  scriptPromises.set(url, promise);
  return promise;
}

async function initContainer(remoteName) {
  if (containerInitPromises.has(remoteName)) {
    return containerInitPromises.get(remoteName);
  }

  const promise = (async () => {
    await __webpack_init_sharing__('default');
    const container = window[remoteName];
    if (!container || typeof container.init !== 'function' || typeof container.get !== 'function') {
      throw new Error(`Container "${remoteName}" không hợp lệ hoặc không tồn tại.`);
    }
    await container.init(__webpack_share_scopes__.default);
    return container;
  })().catch((err) => {
    containerInitPromises.delete(remoteName);
    throw err;
  });

  containerInitPromises.set(remoteName, promise);
  return promise;
}

export async function loadRemoteBootstrap(remoteName) {
  if (remoteModulePromises.has(remoteName)) {
    return remoteModulePromises.get(remoteName);
  }

  const promise = (async () => {
    const manifest = await fetchManifest();
    const remoteUrl = manifest && manifest[remoteName];
    if (!remoteUrl || typeof remoteUrl !== 'string') {
      throw new Error(`Không tìm thấy cấu hình URL cho remote "${remoteName}" trong manifest.`);
    }

    await loadScript(remoteUrl);
    const container = await initContainer(remoteName);
    const factory = await container.get('./bootstrap');
    const mod = factory();

    if (!mod || mod.contractVersion !== EXPECTED_CONTRACT_VERSION) {
      throw new Error(
        `Contract version không hợp lệ cho "${remoteName}" (nhận: ${mod?.contractVersion}, cần: ${EXPECTED_CONTRACT_VERSION}).`
      );
    }

    if (typeof mod.mount !== 'function') {
      throw new Error(`Remote "${remoteName}" thiếu hàm mount().`);
    }

    return mod;
  })().catch((err) => {
    remoteModulePromises.delete(remoteName);
    throw err;
  });

  remoteModulePromises.set(remoteName, promise);
  return promise;
}
