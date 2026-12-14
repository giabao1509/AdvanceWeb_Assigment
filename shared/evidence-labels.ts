import { createHmac } from 'node:crypto';
import type { Config } from './config.js';

// Opaque, mode-specific references correlate credentials without publishing their bytes.
export function credentialLabel(c:Config,kind:string,value:string) {
  return `${kind}_${createHmac('sha256',c.vaultKey).update(value).digest('hex').slice(0,16)}`;
}
export function redactCredential(c:Config|undefined,key:string,value:string) {
  const kinds:Record<string,string>={code:'CODE',access_token:'AT',refresh_token:'RT',state:'STATE',code_verifier:'VERIFIER',code_challenge:'CHALLENGE'};
  return c && value && value!=='[REDACTED]' && kinds[key]?`[REDACTED] ${credentialLabel(c,kinds[key],value)}`:'[REDACTED]';
}
