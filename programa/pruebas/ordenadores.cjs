/**
 * Prueba con el programa ya instalado: la misma farmacia en dos ordenadores (dos carpetas) y el QR del móvil.
 * El servidor es simulado y los datos inventados: no se conecta con el de verdad.
 * Uso: node ordenadores.cjs <programa> <carpeta para las capturas> [argumentos del programa]
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

const [exe, capturas, ...args] = process.argv.slice(2);
const CONTRASENA = 'farmacia2027';
const LICENCIA = 'FH-AAAAA-BBBBB-CCCCC-DDDDD';
fs.mkdirSync(capturas, { recursive: true });
const ok = (t) => console.log('ok:', t);

// ---- Servidor simulado: guarda y numera, como el de verdad ----
let caja = null; // { acceso, version, datos, llaves }
const enlaces = new Map(); // equipo -> { publica, paquete }
const moviles = new Map();
const timbres = new Set();
const avisar = (v) => { for (const ws of timbres) ws.send(String(v)); };
const mal = (status, codigo, mas) => [status, { codigo, mensaje: codigo, ...mas }];

function atender(ruta, equipo, m) {
  if (ruta === '/v1/licencia') return [200, { hasta: null }];
  if (ruta === '/v1/enlace') {
    if (m.hecho) { enlaces.delete(equipo); return [200, {}]; }
    if (enlaces.get(equipo)?.publica !== m.publica) enlaces.set(equipo, { publica: m.publica, paquete: null });
    return [200, { paquete: enlaces.get(equipo).paquete }];
  }
  if (ruta !== '/v1/caja') return mal(403, 'SIMULADO');
  if (!caja) {
    if (m.accion !== 'guardar' || m.de !== 0) return mal(404, 'SIN_CAJA');
    caja = { acceso: m.acceso, version: m.version, datos: m.datos, llaves: {} };
    return [200, { version: m.version }];
  }
  if (caja.acceso !== m.acceso) return mal(403, 'LLAVE', { llaves: caja.llaves[equipo] ?? [] });
  switch (m.accion) {
    case 'leer': return [200, { version: caja.version, datos: m.tengo === caja.version ? null : caja.datos }];
    case 'guardar': {
      if (m.de !== caja.version) return mal(409, 'VERSION');
      const llaves = m.cambio ? Object.fromEntries(Object.entries(m.cambio.llaves).map(([e, l]) => [e, [...caja.llaves[e] ?? [], l]])) : caja.llaves;
      caja = { acceso: m.cambio?.acceso ?? caja.acceso, version: m.version, datos: m.datos, llaves };
      avisar(m.version);
      return [200, { version: m.version }];
    }
    case 'solicitudes': return [200, { publicas: [...enlaces.values()].filter((e) => !e.paquete).map((e) => e.publica) }];
    case 'aceptar': [...enlaces.values()].find((e) => e.publica === m.publica).paquete = m.paquete; return [200, {}];
    case 'movil-nuevo': moviles.set(m.id, false); return [200, { minutos: 10 }];
    case 'moviles': return [200, { moviles: [...moviles].map(([id, enlazado]) => ({ id, enlazado })) }];
    case 'movil-hoja': return [200, { esta: moviles.has(m.id) }];
    case 'movil-quitar': moviles.delete(m.id); return [200, {}];
    default: return mal(400, 'DATOS');
  }
}

// ---- Los dos ordenadores ----
const errores = [];
async function abrir(pc) {
  const app = await _electron.launch({ executablePath: exe, args, env: { ...process.env, FARMAHORAS_CARPETA_PRUEBAS: pc.carpeta } });
  const p = await app.firstWindow();
  p.setDefaultTimeout(30_000);
  p.on('pageerror', (e) => errores.push(e.message));
  // Un aviso del sistema dejaría la prueba parada: se apunta como fallo.
  await app.evaluate(({ dialog }) => { globalThis.avisos = []; dialog.showMessageBoxSync = (_v, o) => { globalThis.avisos.push(o.message); return 1; }; });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  await app.context().route(/^https:/, async (r) => {
    if (pc.sinInternet) return r.abort('internetdisconnected');
    const q = r.request();
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const [status, json] = atender(new URL(q.url()).pathname, q.headers()['x-equipo'], JSON.parse(q.postData() || '{}'));
    return r.fulfill({ status, headers: cors, json });
  });
  await app.context().routeWebSocket(/^wss:/, (ws) => {
    if (pc.sinInternet) { ws.close(); return; }
    timbres.add(ws);
    ws.onClose(() => timbres.delete(ws));
  });
  await p.reload();
  await p.getByRole('heading').first().waitFor();
  Object.assign(pc, { app, p });
}
async function cerrar(pc) {
  const antes = Date.now();
  assert.deepEqual(await pc.app.evaluate(() => globalThis.avisos), []);
  const fin = pc.app.waitForEvent('close', { timeout: 40_000 });
  await pc.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); }).catch(() => undefined);
  await fin;
  return Date.now() - antes;
}
const boton = (pc, name) => pc.p.getByRole('button', { name, exact: typeof name === 'string' });
const entrar = async (pc) => {
  await pc.p.getByLabel('Contraseña', { exact: true }).fill(CONTRASENA);
  await boton(pc, 'Entrar').click();
  await boton(pc, /Cerrar sesión/).waitFor();
};
const nombre = async (pc, v) => { await boton(pc, /Configuración de la farmacia/).click(); await pc.p.locator('input.max-w-md').first().fill(v); };
const ve = (pc, v) => pc.p.locator('aside').getByText(v, { exact: true }).waitFor();
const veEmpleado = async (pc, v) => { await boton(pc, /Empleados/).first().click(); await pc.p.getByText(v).first().waitFor(); };
const contratar = async (pc, v) => {
  await boton(pc, /Empleados/).first().click();
  await boton(pc, 'Añadir empleado').click();
  await pc.p.locator('input[name=nombre]').fill(v);
  await boton(pc, 'Añadir y abrir su ficha').click();
};
const enviado = async (pc) => { await pc.p.waitForTimeout(4000); await pc.p.getByText('Al día con los otros ordenadores').waitFor(); };

(async () => {
  const nuevo = () => ({ carpeta: fs.mkdtempSync(path.join(os.tmpdir(), 'farmahoras-')), sinInternet: false });
  const a = nuevo();
  const b = nuevo();

  await abrir(a);
  console.log('version', await a.app.evaluate(({ app }) => app.getVersion()));
  await a.p.getByLabel('Nombre de usuario').fill('Prueba');
  for (const l of ['Contraseña nueva', 'Repite la contraseña']) await a.p.getByLabel(l).fill(CONTRASENA);
  await boton(a, 'Crear cuenta').click();
  await boton(a, /Copias y cuenta/).click();
  await a.p.locator('#ajustes-licencia input').fill(LICENCIA);
  await a.p.locator('#ajustes-licencia form button').last().click();
  await boton(a, 'Empezar con mi farmacia').click();
  await boton(a, 'Empezar').click();
  await nombre(a, 'Farmacia de prueba');
  await contratar(a, 'Ana Prueba');
  await boton(a, /Copias y cuenta/).click();
  await a.p.locator('input[name=nombre]').fill('Mostrador');
  await boton(a, 'Empezar a compartir').click();
  await a.p.getByText('Antes de empezar se ha guardado una copia').waitFor();
  assert.ok(!Buffer.from(caja.datos, 'base64').includes('Ana'));
  ok('empieza a compartir y lo que sale va cifrado');

  await abrir(b);
  await boton(b, 'Usar una farmacia que ya está en otro ordenador').click();
  await b.p.locator('input[name=licencia]').fill(LICENCIA);
  await b.p.locator('input[name=nombre]').fill('Rebotica');
  await boton(b, 'Seguir').click();
  const letras = await b.p.getByTestId('letras').innerText();
  await boton(a, 'Añadir un ordenador').click();
  await a.p.getByLabel('Letras del otro ordenador').fill(letras);
  await boton(a, 'Añadir').click();
  await b.p.getByLabel('Contraseña', { exact: true }).fill(CONTRASENA);
  await boton(b, 'Entrar').click();
  await ve(b, 'Farmacia de prueba');
  await veEmpleado(b, 'Ana Prueba');
  await b.p.screenshot({ path: path.join(capturas, 'segundo-ordenador.png') });
  ok('el segundo ordenador tiene la farmacia');

  await nombre(a, 'Cambio en A');
  await ve(b, 'Cambio en A');
  ok('un cambio aparece solo en el otro');
  await nombre(a, 'Cambio y cierre');
  const ms = await cerrar(a);
  await ve(b, 'Cambio y cierre');
  ok(`cambiar y cerrar al momento: llega igual (${ms} ms)`);

  await contratar(b, 'Luis Prueba');
  await enviado(b);
  await cerrar(b);
  await abrir(a); await entrar(a); await veEmpleado(a, 'Luis Prueba');
  ok('lo hecho con el otro apagado aparece al encenderlo');

  await enviado(a);
  a.sinInternet = true;
  for (const ws of timbres) ws.close();
  await nombre(a, 'Sin internet');
  await a.p.getByText('Pendiente de enviar a los otros ordenadores').waitFor();
  await cerrar(a);
  await abrir(b); await entrar(b); await contratar(b, 'Eva Prueba'); await nombre(b, 'Desde B'); await enviado(b);
  a.sinInternet = false;
  await abrir(a); await entrar(a);
  await a.p.getByText('Hay 1 diferencia con otro ordenador').click();
  await a.p.screenshot({ path: path.join(capturas, 'diferencia.png') });
  await boton(a, /^Poner lo de este ordenador:/).click();
  await ve(b, 'Sin internet');
  await veEmpleado(a, 'Eva Prueba');
  ok('los dos cambiaron lo mismo: se junta lo demás y deja elegir');

  await boton(a, /Copias y cuenta/).click();
  await boton(a, 'Añadir un móvil').click();
  await a.p.locator('input[name=nombre]').last().fill('Móvil de Ana');
  await boton(a, 'Sacar el código').click();
  await a.p.getByLabel('Código para escanear con el móvil').waitFor();
  await a.p.screenshot({ path: path.join(capturas, 'qr.png') });
  moviles.set([...moviles.keys()][0], true);
  await a.p.getByText('«Móvil de Ana» ya ve la farmacia').waitFor();
  ok('saca el QR y ve que el móvil lo ha usado');

  await boton(a, 'Quitar Rebotica').click();
  await a.p.locator('dialog').getByRole('button', { name: 'Quitar', exact: true }).click();
  await b.p.getByText('Ya no se comparte con los otros ordenadores').waitFor();
  await veEmpleado(b, 'Eva Prueba');
  ok('el que se quita conserva lo que tenía');
  await cerrar(a); await cerrar(b);
  assert.deepEqual(errores, []);
})().then(() => process.exit(0), (e) => { console.error(e, errores); process.exit(1); });
