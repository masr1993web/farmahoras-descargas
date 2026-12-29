/**
 * Prueba de la papelera con el programa ya instalado y cuentas inventadas: pedir el borrado, rechazarlo,
 * aceptarlo, recuperar la cuenta y borrarla del todo a los 30 días.
 * El servidor es simulado y firma con una clave de un solo uso: no se conecta con el de verdad.
 * Uso: node papelera.cjs <programa> <carpeta para las capturas> [argumentos del programa]
 */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

const [exe, capturas, ...args] = process.argv.slice(2);
const CLAVE = 'farmacia2027';
const LICENCIA = 'FH-AAAAA-BBBBB-CCCCC-DDDDD';
fs.mkdirSync(capturas, { recursive: true });

const firmante = crypto.generateKeyPairSync('ed25519');
const ayuda = crypto.generateKeyPairSync('rsa', { modulusLength: 3072 });
const spki = (k) => k.export({ type: 'spki', format: 'der' }).toString('base64');
const firmar = (t) => crypto.sign(null, Buffer.from(t), firmante.privateKey).toString('base64');
const buzon = new Map(); // publica -> { cuenta, datos, respuesta }
const ultima = () => [...buzon.values()].at(-1);
const inesperadas = [];

function responder(ruta, cuerpo) {
  if (ruta === '/v1/ayuda') {
    const clave = spki(ayuda.publicKey);
    return { clave, firma: firmar(`farmahoras-ayuda:${clave}`) };
  }
  if (ruta !== '/v1/contrasena') return null;
  const { cuenta, llave, publica } = JSON.parse(cuerpo);
  if (!buzon.has(publica)) {
    const claro = crypto.privateDecrypt({ key: ayuda.privateKey, oaepHash: 'sha256', oaepLabel: Buffer.from(`borrar:${cuenta}`) }, Buffer.from(llave, 'base64'));
    buzon.set(publica, { cuenta, publica, datos: JSON.parse(claro), respuesta: null });
  }
  return { respuesta: buzon.get(publica).respuesta };
}
const aceptar = () => { const s = ultima(); s.respuesta = firmar(`farmahoras-borrar:${s.cuenta}|${s.publica}`); };

const nueva = () => fs.mkdtempSync(path.join(os.tmpdir(), 'farmahoras-'));
async function abrir(carpeta) {
  const app = await _electron.launch({ executablePath: exe, args, env: { ...process.env, FARMAHORAS_CARPETA_PRUEBAS: carpeta } });
  const p = await app.firstWindow();
  p.setDefaultTimeout(30_000);
  let cambiada = false;
  await app.context().route(/^https:/, async (r) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const ruta = new URL(r.request().url()).pathname;
    const json = responder(ruta, r.request().postData());
    if (!json) inesperadas.push(ruta);
    return r.fulfill({ status: json ? 200 : 403, headers: cors, json: json ?? { error: 'simulado' } });
  });
  // El programa solo acepta lo que firma el panel de verdad: aquí se cambia esa clave por la de la prueba.
  await app.context().route(/^app:.*\.js$/, async (r) => {
    const js = Buffer.from(await p.evaluate(async (u) => [...new Uint8Array(await (await fetch(`${u}?original`)).arrayBuffer())], r.request().url())).toString('utf8');
    const otro = js.replace(/MCowBQYDK2VwAyEA[A-Za-z0-9+/]{43}=/g, () => { cambiada = true; return spki(firmante.publicKey); });
    return r.fulfill({ contentType: 'text/javascript', body: otro });
  });
  await p.reload();
  await p.getByRole('heading').first().waitFor();
  assert.ok(cambiada, 'no se ha cambiado la clave del panel');
  return { app, p };
}

(async () => {
  const C = nueva();
  const cuentas = () => fs.readdirSync(path.join(C, 'datos/cuentas'));
  const papelera = path.join(C, 'datos/papelera');
  const copias = path.join(C, 'FarmaHoras/Copias de seguridad');
  let app; let p;
  const contrasena = () => p.getByLabel('Contraseña', { exact: true });
  const salir = () => p.getByRole('button', { name: /Cerrar sesión/ });
  const foto = (n) => p.screenshot({ path: path.join(capturas, `${n}.png`) });
  const alta = async (u) => {
    await p.getByLabel('Nombre de usuario').fill(u);
    for (const l of ['Contraseña nueva', 'Repite la contraseña']) await p.getByLabel(l).fill(CLAVE);
    await p.getByRole('button', { name: 'Crear cuenta' }).click();
    await salir().click();
    await contrasena().waitFor();
  };
  const elegir = (label) => p.locator('select').selectOption({ label });
  const entrar = async () => {
    await contrasena().fill(CLAVE);
    await p.getByRole('button', { name: 'Entrar' }).click();
    await salir().click();
    await contrasena().waitFor();
  };
  const pedir = async () => {
    await p.getByRole('button', { name: 'Borrar una cuenta' }).click();
    await elegir('Creada por error');
    await p.getByLabel('Escribe el nombre').fill('Creada por error');
    await p.getByLabel('Motivo').fill('Prueba de la papelera');
    await p.getByLabel('Clave de licencia').fill(LICENCIA);
    await p.getByRole('button', { name: 'Pedir que se borre' }).click();
    await p.locator('dialog').getByRole('button', { name: 'Pedir que se borre' }).click();
    await p.getByText('Solicitud enviada').waitFor();
  };
  const envejecer = (dias) => {
    const [f] = fs.readdirSync(papelera);
    const t = JSON.parse(fs.readFileSync(path.join(papelera, f), 'utf8'));
    t.borradaEn = new Date(Date.now() - dias * 864e5).toISOString();
    fs.writeFileSync(path.join(papelera, f), JSON.stringify(t));
  };

  // Solo se puede crear una farmacia por ordenador: la segunda se crea en otra carpeta y se trae.
  const X = nueva();
  ({ app, p } = await abrir(X)); await alta('Creada por error'); await app.close();
  ({ app, p } = await abrir(C)); await alta('Farmacia Buena'); await app.close();
  const [mala] = fs.readdirSync(path.join(X, 'datos/cuentas'));
  const original = fs.readFileSync(path.join(X, 'datos/cuentas', mala), 'utf8');
  const [buena] = cuentas();
  fs.writeFileSync(path.join(C, 'datos/cuentas', mala), original);
  fs.mkdirSync(copias, { recursive: true });
  const copiaDe = (f, dia) => path.join(copias, `${f.slice(0, 36)}_${dia}.farmahoras`);
  fs.writeFileSync(copiaDe(mala, '2026-12-01'), 'x');
  fs.writeFileSync(copiaDe(buena, '2026-12-01'), 'x');

  ({ app, p } = await abrir(C));
  console.log('version', await app.evaluate(({ app: a }) => a.getVersion()));
  await pedir();
  assert.equal(ultima().datos.usuario, 'Creada por error');
  assert.equal(ultima().datos.motivo, 'Prueba de la papelera');
  assert.equal(cuentas().length, 2);
  console.log('ok: pedirlo no borra nada');

  ultima().respuesta = '';
  await p.getByText('No han aceptado la solicitud').waitFor();
  assert.equal(cuentas().length, 2);
  console.log('ok: rechazada, no se borra');

  await p.getByRole('button', { name: 'Volver' }).click();
  await pedir();
  ultima().respuesta = Buffer.alloc(64, 1).toString('base64');
  await p.getByText('no se ha borrado nada').waitFor();
  assert.equal(cuentas().length, 2);
  console.log('ok: un permiso con una firma falsa no borra nada');

  await p.getByRole('button', { name: 'Volver' }).click();
  await pedir();
  await app.close();
  aceptar();
  assert.equal(cuentas().length, 2);
  ({ app, p } = await abrir(C));
  await p.getByText('«Creada por error» está en la papelera').waitFor();
  assert.deepEqual(cuentas(), [buena]);
  assert.deepEqual(fs.readdirSync(papelera), [mala]);
  await foto('aceptada');
  console.log('ok: aceptada con el programa cerrado, va a la papelera');

  await p.getByRole('button', { name: 'Papelera (1)' }).click();
  await foto('papelera');
  await p.getByRole('button', { name: 'Recuperar', exact: true }).click();
  await p.getByText('vuelve a estar en este ordenador').waitFor();
  assert.equal(cuentas().length, 2);
  assert.equal(fs.readFileSync(path.join(C, 'datos/cuentas', mala), 'utf8'), original);
  assert.deepEqual(fs.readdirSync(papelera), []);
  await foto('recuperada');
  await entrar();
  console.log('ok: recuperada sin cambios y se entra con su contraseña');

  await pedir();
  aceptar();
  await p.getByText('«Creada por error» está en la papelera').waitFor();
  assert.deepEqual(cuentas(), [buena]);
  console.log('ok: aceptada con el programa abierto');
  await app.close();

  envejecer(29);
  ({ app, p } = await abrir(C));
  await p.getByRole('button', { name: 'Papelera (1)' }).waitFor();
  assert.ok(fs.existsSync(copiaDe(mala, '2026-12-01')));
  await app.close();
  console.log('ok: a los 29 días sigue en la papelera');

  envejecer(31);
  ({ app, p } = await abrir(C));
  await contrasena().waitFor();
  assert.deepEqual(fs.readdirSync(papelera), []);
  assert.deepEqual(cuentas(), [buena]);
  assert.ok(!fs.readdirSync(copias).some((f) => f.startsWith(mala.slice(0, 36))));
  assert.ok(fs.existsSync(copiaDe(buena, '2026-12-01')));
  assert.equal(await p.getByRole('button', { name: /Papelera/ }).count(), 0);
  await foto('a-los-30-dias');
  await entrar();
  await app.close();
  console.log('ok: a los 30 días se borra del todo con sus copias, y la otra farmacia sigue');
  console.log('otras peticiones contestadas con 403:', [...new Set(inesperadas)].join(' ') || 'ninguna');
})().catch((e) => { console.error(e); process.exit(1); });
