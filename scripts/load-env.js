'use strict';
/** Reads .env into process.env, without replacing what is already set. Used by the local server and the scripts. */
const fs = require('fs');
const path = require('path');

function loadEnvFile() {
  try {
    fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/).forEach(line => {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    });
  } catch (e) { /* no .env file: use the real environment */ }
}

module.exports = { loadEnvFile };
