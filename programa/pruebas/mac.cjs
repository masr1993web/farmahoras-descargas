/**
 * Prueba real en un Mac: abre el programa instalado, crea una cuenta, comprueba que
 * el aviso de versión nueva lleva a la descarga, que al volver a abrir están los datos y que las copias van a Drive.
 * Uso: node pruebas/mac.cjs <ejecutable dentro de FarmaHoras.app> <captura.png>
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

const [exe, captura] = process.argv.slice(2);
const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'farmahoras-'));

(async () => {
  const servidor = http.createServer((req, res) => {
    if (!req.url.startsWith('/latest-mac.yml')) { res.writeHead(404).end(); return; }
    res.end("version: 99.0.0\nfiles:\n  - url: FarmaHoras-Mac.dmg\n    sha512: x\n    size: 1\npath: FarmaHoras-Mac.dmg\nsha512: x\nreleaseDate: '2027-01-01T00:00:00.000Z'\n");
  });
  await new Promise((ok) => { servidor.listen(0, '127.0.0.1', ok); });
  const abrir = async () => {
    const app = await _electron.launch({
      executablePath: exe,
      env: { ...process.env, FARMAHORAS_CARPETA_PRUEBAS: carpeta, FARMAHORAS_URL_PRUEBAS: `http://127.0.0.1:${servidor.address().port}` },
    });
    return { app, p: await app.firstWindow() };
  };

  let { app, p } = await abrir();
  assert.equal(await app.evaluate(() => process.arch), process.arch, 'debe ir con el procesador del Mac, sin traducir');
  await p.getByText(`Versión ${await app.evaluate(({ app: a }) => a.getVersion())}`, { exact: true }).waitFor();
  await p.getByLabel('Nombre de usuario').fill('Prueba');
  await p.getByLabel('Contraseña nueva').fill('farmacia2027');
  await p.getByLabel('Repite la contraseña').fill('farmacia2027');
  await p.getByRole('button', { name: 'Crear cuenta' }).click();
  await p.getByRole('button', { name: /Cerrar sesión/ }).waitFor();
  console.log('ok: cuenta creada');

  await p.getByText('a la versión 99.0.0').waitFor();
  await p.screenshot({ path: captura });
  await app.evaluate(({ shell }) => { shell.openExternal = async (url) => { globalThis.abierta = url; }; });
  await p.getByRole('button', { name: 'Descargar', exact: true }).click();
  await p.waitForTimeout(500);
  assert.match(await app.evaluate(() => globalThis.abierta), /farmahoras-descargas\/releases\/latest\/download\/FarmaHoras-Mac\.dmg$/);
  console.log('ok: el aviso de versión nueva abre la descarga');

  await app.close();
  ({ app, p } = await abrir());
  await p.getByLabel('Contraseña', { exact: true }).fill('farmacia2027');
  await p.getByRole('button', { name: 'Entrar' }).click();
  await p.getByRole('button', { name: /Cerrar sesión/ }).waitFor();
  console.log('ok: al volver a abrir están los datos');

  await p.getByRole('button', { name: /Cerrar sesión/ }).click();
  await p.getByLabel('Contraseña', { exact: true }).fill('farmacia2027');
  await p.getByLabel('Recordar la sesión').check();
  await p.getByRole('button', { name: 'Entrar' }).click();
  await p.getByRole('button', { name: /Cerrar sesión/ }).waitFor();
  await app.close();
  ({ app, p } = await abrir());
  await p.getByRole('button', { name: /Cerrar sesión/ }).waitFor();
  console.log('ok: recuerda la sesión');

  await p.getByRole('button', { name: /Copias y cuenta/ }).click();
  await p.getByText('Para usar Google Drive, instala antes').waitFor();
  const drive = path.join(carpeta, 'Library/CloudStorage/GoogleDrive-prueba@example.com/Mi unidad');
  fs.mkdirSync(drive, { recursive: true });
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await p.getByRole('button', { name: 'Guardar también en Google Drive' }).click();
  await p.getByText('Listo: ya hay una primera copia').waitFor();
  assert.ok(fs.readdirSync(path.join(drive, 'FarmaHoras/Copias de seguridad')).length > 0);
  console.log('ok: la copia llega a la carpeta de Google Drive');
  await app.close();
  servidor.close();
})().catch((e) => { console.error(e); process.exit(1); });
