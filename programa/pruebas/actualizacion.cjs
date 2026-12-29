/**
 * Prueba real en Windows: con el programa instalado, crea una cuenta, acepta la
 * actualización y comprueba que la versión nueva se abre con los datos de antes.
 * Uso: node pruebas/actualizacion.cjs <FarmaHoras.exe instalado> <carpeta de la versión nueva> <versión nueva>
 */
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

const [exe, nueva, version] = process.argv.slice(2);
const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'farmahoras-'));
const ps = (orden) => execFileSync('powershell', ['-NoProfile', '-Command', orden], { encoding: 'utf8' }).trim();
const espera = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
async function hasta(que, fn, segundos = 120) {
  for (let i = 0; i < segundos; i++) {
    if (await fn()) { console.log('ok:', que); return; }
    await espera(1000);
  }
  throw new Error(`No se ha cumplido: ${que}`);
}

async function abrir(url) {
  const app = await _electron.launch({
    executablePath: exe,
    env: { ...process.env, FARMAHORAS_CARPETA_PRUEBAS: carpeta, FARMAHORAS_URL_PRUEBAS: url },
  });
  return { app, p: await app.firstWindow() };
}

(async () => {
  const servidor = http.createServer((req, res) => {
    const archivo = path.join(nueva, path.basename(new URL(req.url, 'http://x').pathname));
    if (!fs.existsSync(archivo)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-length': fs.statSync(archivo).size });
    fs.createReadStream(archivo).pipe(res);
  });
  await new Promise((ok) => { servidor.listen(0, '127.0.0.1', ok); });
  const url = `http://127.0.0.1:${servidor.address().port}`;

  let { app, p } = await abrir(url);
  await p.getByLabel('Nombre de usuario').fill('Prueba');
  await p.getByLabel('Contraseña nueva').fill('farmacia2027');
  await p.getByLabel('Repite la contraseña').fill('farmacia2027');
  await p.getByRole('button', { name: 'Crear cuenta' }).click();
  // Hasta la 0.5.2, al crear la cuenta se pedía guardar un código de recuperación.
  const guardado = p.getByLabel('Ya lo he guardado');
  await guardado.or(p.getByRole('button', { name: /Cerrar sesión/ })).first().waitFor();
  if (await guardado.count()) {
    await guardado.check();
    await p.getByRole('button', { name: 'Continuar' }).click();
  }
  await p.getByRole('button', { name: /Cerrar sesión/ }).waitFor();
  await p.getByText(`a la versión ${version}`).waitFor();
  console.log('ok: cuenta creada y aviso de versión nueva');
  // La 0.5.2 y las anteriores no tienen ese botón.
  if (await p.getByRole('button', { name: 'Buscar actualización' }).count()) {
    await p.getByRole('button', { name: 'Más tarde' }).click();
    await p.getByText(`a la versión ${version}`).waitFor({ state: 'detached' });
    await p.getByRole('button', { name: 'Buscar actualización' }).click();
    await p.getByText(`a la versión ${version}`).waitFor();
    console.log('ok: «Buscar actualización» vuelve a encontrarla');
  }

  const cerrado = app.waitForEvent('close', { timeout: 180_000 });
  await p.getByRole('button', { name: 'Actualizar ahora' }).click();
  await cerrado;
  await hasta(`instalada la versión ${version}`, () => {
    try { return ps(`(Get-Item '${exe}').VersionInfo.ProductVersion`).startsWith(version); } catch { return false; }
  });
  await hasta('el programa se vuelve a abrir solo', () => ps('(Get-Process FarmaHoras -ErrorAction SilentlyContinue | Where-Object MainWindowTitle | Measure-Object).Count') !== '0');
  ps('Stop-Process -Name FarmaHoras -Force -ErrorAction SilentlyContinue');
  await espera(2000);

  ({ app, p } = await abrir(url));
  assert.equal(await app.evaluate(({ app: a }) => a.getVersion()), version);
  await p.getByLabel('Contraseña', { exact: true }).fill('farmacia2027');
  await p.getByRole('button', { name: 'Entrar' }).click();
  await p.getByRole('button', { name: /Cerrar sesión/ }).waitFor();
  await espera(3000);
  assert.equal(await p.getByText('Hay una versión nueva').count(), 0);
  await p.getByRole('button', { name: 'Buscar actualización' }).click();
  await p.getByText('Ya tienes la última versión.').waitFor();
  console.log('ok: los datos siguen ahí y ya no pide actualizar');

  await p.getByRole('button', { name: /Cerrar sesión/ }).click();
  await p.getByLabel('Contraseña', { exact: true }).fill('farmacia2027');
  await p.getByLabel('Recordar la sesión').check();
  await p.getByRole('button', { name: 'Entrar' }).click();
  await p.getByRole('button', { name: /Cerrar sesión/ }).waitFor();
  await app.close();
  ({ app, p } = await abrir(url));
  await p.getByRole('button', { name: /Cerrar sesión/ }).waitFor();
  await p.getByRole('button', { name: /Cerrar sesión/ }).click();
  await p.getByLabel('Contraseña', { exact: true }).waitFor();
  await app.close();
  ({ app, p } = await abrir(url));
  await p.getByLabel('Contraseña', { exact: true }).waitFor();
  console.log('ok: recuerda la sesión hasta que se cierra');
  await app.close();
  servidor.close();
})().catch((e) => { console.error(e); process.exit(1); });
