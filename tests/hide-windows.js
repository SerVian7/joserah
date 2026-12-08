'use strict';
// No test child may open a console window on the owner's screen (2026-11-25: a suite run filled it with empty
// node windows). Every test file requires this first: it makes `windowsHide: true` the default of every
// child_process call made in that process (spawn, spawnSync, exec*, fork), the product code under test
// included; a caller that passes `windowsHide` itself is left alone. Grandchildren inherit the hidden console.
// It also keeps the Joserah Vault window shut: a `secret.js --set` with no value on stdin would open it, so
// the dialog is off unless a test sets JOSERAH_VAULT_DIALOG itself (the dialog tests use OPENER=none).
const cp = require('child_process');
const { syncBuiltinESMExports } = require('module');

if (process.env.JOSERAH_VAULT_DIALOG === undefined) process.env.JOSERAH_VAULT_DIALOG = 'off';

const isOpts = (a) => a && typeof a === 'object' && !Array.isArray(a);

function hidden(args) {
  const out = args.slice();
  let i = out.length - 1;
  if (typeof out[i] === 'function') i -= 1;            // a callback sits after the options
  if (i >= 1 && isOpts(out[i])) {
    if (out[i].windowsHide === undefined) out[i] = { ...out[i], windowsHide: true };
    return out;
  }
  out.splice(i + 1, 0, { windowsHide: true });
  return out;
}

if (!cp.__joserahHidden) {
  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork']) {
    const real = cp[name];
    const wrapped = function (...args) { return real.apply(this, hidden(args)); };
    for (const k of Object.getOwnPropertySymbols(real)) wrapped[k] = real[k];   // util.promisify.custom
    cp[name] = wrapped;
  }
  cp.__joserahHidden = true;
  syncBuiltinESMExports();
}
module.exports = { hidden };
