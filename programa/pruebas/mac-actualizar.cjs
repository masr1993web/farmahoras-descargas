/**
 * Prueba real en un Mac: acepta el aviso y comprueba que el programa se cambia solo por la versión nueva,
 * con los datos de antes, y que si la nueva no llega a abrirse vuelve la anterior.
 * Se abre con `open`, como desde Aplicaciones: así el Mac le aplica sus propios permisos, no los de la prueba.
 * Uso: node pruebas/mac-actualizar.cjs <FarmaHoras.app instalada> <carpeta de la versión nueva> <versión nueva> <capturas>
 */
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');

const [programa, nueva, version, capturas] = process.argv.slice(2);
const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'farmahoras-'));
const correr = (p, ...args) => execFileSync(p, args, { encoding: 'utf8' }).trim();
const espera = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const instalada = () => { try { return correr('plutil', '-extract', 'CFBundleShortVersionString', 'raw', `${programa}/Contents/Info.plist`); } catch { return ''; } };
const abiertos = () => correr('ps', '-axo', 'pid=,comm=').split('\n').filter((l) => l.endsWith(`${programa}/Contents/MacOS/FarmaHoras`)).map((l) => parseInt(l, 10));
const restos = () => fs.readdirSync(path.dirname(programa)).filter((n) => n.startsWith('.FarmaHoras'));
async function hasta(que, fn, segundos = 120) {
  for (let i = 0; i < segundos; i++) {
    if (await fn()) { console.log('ok:', que); return; }
    await espera(1000);
  }
  throw new Error(`No se ha cumplido: ${que}`);
}
async function cerrar() {
  for (const pid of abiertos()) process.kill(pid);
  await hasta('cerrado', () => abiertos().length === 0, 20);
}

/** Una versión que se cierra nada más abrirse. */
function hacerRota(numero) {
  const destino = fs.mkdtempSync(path.join(os.tmpdir(), 'rota-'));
  const app = path.join(destino, 'dmg/FarmaHoras.app');
  correr('ditto', programa, app);
  correr('plutil', '-replace', 'CFBundleShortVersionString', '-string', numero, `${app}/Contents/Info.plist`);
  fs.copyFileSync('/usr/bin/false', `${app}/Contents/MacOS/FarmaHoras`);
  correr('codesign', '--force', '--deep', '--sign', '-', app);
  const dmg = path.join(destino, 'FarmaHoras-Mac.dmg');
  correr('hdiutil', 'create', '-srcfolder', path.join(destino, 'dmg'), '-volname', 'FarmaHoras', '-format', 'UDZO', dmg);
  const sha = createHash('sha512').update(fs.readFileSync(dmg)).digest('base64');
  fs.writeFileSync(path.join(destino, 'latest-mac.yml'), `version: ${numero}\nfiles:\n  - url: FarmaHoras-Mac.dmg\n    sha512: ${sha}\n    size: ${fs.statSync(dmg).size}\npath: FarmaHoras-Mac.dmg\nsha512: ${sha}\nreleaseDate: '2027-01-01T00:00:00.000Z'\n`);
  return destino;
}

(async () => {
  fs.mkdirSync(capturas, { recursive: true });
  let servida = nueva;
  const servidor = http.createServer((req, res) => {
    const archivo = path.join(servida, path.basename(new URL(req.url, 'http://x').pathname));
    if (!fs.existsSync(archivo)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-length': fs.statSync(archivo).size });
    fs.createReadStream(archivo).pipe(res);
  });
  await new Promise((ok) => { servidor.listen(0, '127.0.0.1', ok); });

  const conectar = async (puerto) => {
    let navegador;
    await hasta('programa abierto', async () => {
      navegador = await chromium.connectOverCDP(`http://127.0.0.1:${puerto}`).catch(() => null);
      return navegador?.contexts()[0]?.pages()[0];
    }, 60);
    return navegador.contexts()[0].pages()[0];
  };
  const abrir = async () => {
    correr('open', '--env', `FARMAHORAS_CARPETA_PRUEBAS=${carpeta}`, '--env', `FARMAHORAS_URL_PRUEBAS=http://127.0.0.1:${servidor.address().port}`,
      programa, '--args', '--remote-debugging-port=9333');
    return conectar(9333);
  };
  const foto = (nombre) => { try { correr('screencapture', '-x', path.join(capturas, `${nombre}.png`)); } catch { /* sin pantalla */ } };

  const antes = instalada();
  assert.notEqual(antes, version);
  let p = await abrir();
  await p.getByLabel('Nombre de usuario').fill('Prueba');
  await p.getByLabel('Contraseña nueva').fill('farmacia2027');
  await p.getByLabel('Repite la contraseña').fill('farmacia2027');
  await p.getByRole('button', { name: 'Crear cuenta' }).click();
  await p.getByRole('button', { name: /Cerrar sesión/ }).click();
  await p.getByLabel('Contraseña', { exact: true }).fill('farmacia2027');
  await p.getByLabel('Recordar la sesión').check();
  await p.getByRole('button', { name: 'Entrar' }).click();
  await p.getByRole('button', { name: /Cerrar sesión/ }).waitFor();
  await p.getByText(`a la versión ${version}`).waitFor();
  await p.screenshot({ path: path.join(capturas, '1-aviso.png') });

  await p.getByRole('button', { name: 'Actualizar ahora' }).click();
  await p.getByText('Descargando…').waitFor();
  await p.screenshot({ path: path.join(capturas, '2-descargando.png') });
  await hasta(`instalada la versión ${version}`, () => instalada() === version, 240);
  await hasta('se vuelve a abrir sola y borra la anterior', () => abiertos().length === 1 && restos().length === 0);
  await espera(5000);
  foto('3-despues');
  correr('codesign', '--verify', '--deep', '--strict', programa);
  assert.doesNotMatch(correr('xattr', '-r', programa), /quarantine/);

  await cerrar();
  p = await abrir();
  const dentro = p.getByRole('button', { name: /Cerrar sesión/ });
  const contrasena = p.getByLabel('Contraseña', { exact: true });
  await dentro.or(contrasena).first().waitFor().catch(async (e) => { foto('4-atascado'); throw e; });
  console.log('tras actualizar:', await dentro.count() ? 'sesión recordada' : 'pide la contraseña');
  if (await contrasena.count()) {
    await contrasena.fill('farmacia2027');
    await p.getByLabel('Recordar la sesión').check();
    await p.getByRole('button', { name: 'Entrar' }).click();
  }
  await dentro.waitFor().catch(async (e) => { foto('5-atascado'); throw e; });
  await p.getByRole('button', { name: 'Buscar actualización' }).click();
  await p.getByText('Ya tienes la última versión.').waitFor();
  console.log('ok: los datos siguen ahí y ya no pide actualizar');

  servida = hacerRota('100.0.0');
  await p.getByRole('button', { name: 'Buscar actualización' }).click();
  await p.getByText('a la versión 100.0.0').waitFor();
  await p.getByRole('button', { name: 'Actualizar ahora' }).click();
  await hasta('puesta la versión que no se abre', () => instalada() === '100.0.0', 240);
  await hasta('vuelve la anterior y se abre', () => instalada() === version && abiertos().length === 1 && restos().length === 0, 180);
  await espera(5000);
  foto('6-vuelta-atras');
  await cerrar();
  p = await abrir();
  await dentroDe(p);
  console.log('ok: tras la vuelta atrás los datos siguen ahí');
  await cerrar();
  servidor.close();
  process.exit(0);
})().catch((e) => {
  console.error(e);
  console.error('versión:', instalada(), 'abiertos:', abiertos(), 'restos:', restos());
  process.exit(1);
});

async function dentroDe(p) {
  await p.getByRole('button', { name: /Cerrar sesión/ }).or(p.getByLabel('Contraseña', { exact: true })).first().waitFor();
}
