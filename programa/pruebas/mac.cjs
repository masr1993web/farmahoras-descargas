/**
 * Prueba real en un Mac: abre el programa instalado, crea una cuenta, comprueba que
 * avisa de una versión nueva que sale con el programa abierto, que al volver a abrir están los datos y que las copias van a Drive.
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
  let publicada = '0.0.1';
  const servidor = http.createServer((req, res) => {
    if (!req.url.startsWith('/latest-mac.yml')) { res.writeHead(404).end(); return; }
    res.end(`version: ${publicada}\nfiles:\n  - url: FarmaHoras-Mac.dmg\n    sha512: x\n    size: 1\npath: FarmaHoras-Mac.dmg\nsha512: x\nreleaseDate: '2027-01-01T00:00:00.000Z'\n`);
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

  // Sale una versión con el programa abierto: la ve al volver a él pasado un rato, y no insiste.
  const volverPasadaUnaHora = () => app.evaluate(({ BrowserWindow }) => {
    const ahora = Date.now;
    Date.now = () => ahora() + 3_600_000;
    BrowserWindow.getAllWindows()[0].emit('focus');
  });
  const aviso = p.getByText('a la versión 99.0.0');
  await p.waitForTimeout(3000);
  assert.equal(await aviso.count(), 0);
  publicada = '99.0.0';
  await volverPasadaUnaHora();
  await aviso.waitFor();
  await p.screenshot({ path: captura });
  await p.getByRole('button', { name: 'Más tarde' }).click();
  await volverPasadaUnaHora();
  await p.waitForTimeout(3000);
  assert.equal(await aviso.count(), 0);
  await p.getByRole('button', { name: 'Buscar actualización' }).click();
  await aviso.waitFor();
  console.log('ok: avisa de una versión que sale con el programa abierto');

  // La descarga no existe en este servidor.
  await p.getByRole('button', { name: 'Actualizar ahora' }).click();
  await p.getByText('Comprueba la conexión a internet').waitFor();
  await p.getByRole('button', { name: 'Probar otra vez' }).waitFor();
  console.log('ok: si la descarga falla, lo dice y sigue abierto');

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
