const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');
const [exe, version, capturas] = process.argv.slice(2);
(async () => {
  const app = await _electron.launch({ executablePath: exe, env: { ...process.env, FARMAHORAS_CARPETA_PRUEBAS: fs.mkdtempSync(path.join(os.tmpdir(), 'fh-')) } });
  const p = await app.firstWindow();
  try {
    await p.getByLabel(/usuario/i).first().fill('Prueba');
    await p.getByLabel('Contraseña nueva').fill('farmacia2027');
    await p.getByLabel('Repite la contraseña').fill('farmacia2027');
    await p.getByRole('button', { name: 'Crear cuenta' }).click();
    await p.getByText('Hay una versión nueva').waitFor({ timeout: 30000 });
    console.log('AVISA', version, '->', await p.getByText(/a la versión/).innerText());
  } catch (e) {
    console.log('NO AVISA', version, e.message.split('\n')[0], (await p.locator('body').innerText()).slice(0, 300));
    await p.screenshot({ path: path.join(capturas, `antigua-${version}.png`) }).catch(() => {});
  }
  await app.close();
})().catch((e) => { console.log('FALLO', version, e.message); process.exit(1); });
