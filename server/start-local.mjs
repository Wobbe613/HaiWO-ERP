import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { config } from './src/config.js';

const serverPath = path.dirname(fileURLToPath(import.meta.url));
const rootPath = path.dirname(serverPath);
const url = `http://127.0.0.1:${config.port}`;
async function healthy() {
  try {
    const response = await fetch(url + '/api/health', { signal: AbortSignal.timeout(2000) });
    return response.ok && (await response.json()).ok === true;
  } catch { return false; }
}
try {
  if (await healthy()) {
    console.log(`ERP is already running: ${url}`);
  } else {
    fs.mkdirSync(config.dataDir, { recursive: true });
    // Start-Process detaches the server from the launcher window. Paths travel as
    // environment variables, never interpolated PowerShell source text.
    execFileSync('powershell.exe', ['-NoProfile', '-Command',
      `Start-Process -FilePath $env:ERP_START_NODE -ArgumentList ('"' + $env:ERP_START_ENTRY + '"') -WorkingDirectory $env:ERP_START_ROOT -WindowStyle Hidden -RedirectStandardOutput $env:ERP_START_OUT -RedirectStandardError $env:ERP_START_ERR`], {
      windowsHide: true, timeout: 15000, stdio: 'ignore',
      env: { ...process.env, ERP_START_NODE: process.execPath,
        ERP_START_ENTRY: path.join(serverPath, 'src', 'index.js'), ERP_START_ROOT: rootPath,
        ERP_START_OUT: path.join(config.dataDir, 'service.log'), ERP_START_ERR: path.join(config.dataDir, 'service-error.log') },
    });
    let ready = false;
    // Large shop databases may take more than ten seconds to open on a cold start.
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      if (await healthy()) { ready = true; break; }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    if (!ready) throw new Error('ERP startup failed. See server/data/service-error.log.');
    console.log(`ERP is running in the background: ${url}`);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
