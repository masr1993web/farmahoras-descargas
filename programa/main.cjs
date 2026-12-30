const { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, safeStorage, session, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { crearArchivos } = require('./archivos.cjs');
const { crearActualizador } = require('./actualizador.cjs');
const { estrenarLlavero } = require('./cambio-mac.cjs');
const { buscarDrive } = require('./drive.cjs');

const ORIGEN = 'app://farmahoras';
const WEB = app.isPackaged ? path.join(__dirname, 'web') : path.join(__dirname, '../frontend/dist');

// Solo para las pruebas: carpetas aparte, sin tocar los datos reales.
const pruebas = process.env.FARMAHORAS_CARPETA_PRUEBAS;
if (pruebas) app.setPath('userData', path.join(pruebas, 'datos'));

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let ventana = null;

let puedeCerrar = false;
let preparando = null;

/** Guarda lo pendiente y la copia del día. `false` = el usuario prefiere seguir en la app. */
function prepararCierre() {
  preparando ??= new Promise((resolver) => {
    const terminar = (guardado) => {
      clearTimeout(limite);
      ipcMain.removeListener('listo-para-cerrar', alResponder);
      preparando = null;
      puedeCerrar = guardado || dialog.showMessageBoxSync(ventana, {
        type: 'warning', title: 'FarmaHoras', message: 'No se han podido guardar los últimos cambios.',
        buttons: ['Seguir en la app', 'Cerrar sin guardar'], defaultId: 0, cancelId: 0, noLink: true,
      }) === 1;
      resolver(puedeCerrar);
    };
    const alResponder = (_ev, guardado) => terminar(guardado === true);
    const limite = setTimeout(() => terminar(false), 15_000);
    ipcMain.once('listo-para-cerrar', alResponder);
    ventana.webContents.send('cerrar');
  });
  return preparando;
}

/** En un Mac, copiar, pegar y salir con el teclado dependen de este menú. */
function ponerMenuMac() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'FarmaHoras', submenu: [
      { role: 'about', label: 'Acerca de FarmaHoras' },
      { type: 'separator' },
      { role: 'hide', label: 'Ocultar FarmaHoras' },
      { role: 'hideOthers', label: 'Ocultar otros' },
      { role: 'unhide', label: 'Mostrar todo' },
      { type: 'separator' },
      { role: 'quit', label: 'Salir de FarmaHoras' },
    ] },
    { label: 'Edición', submenu: [
      { role: 'undo', label: 'Deshacer' },
      { role: 'redo', label: 'Rehacer' },
      { type: 'separator' },
      { role: 'cut', label: 'Cortar' },
      { role: 'copy', label: 'Copiar' },
      { role: 'paste', label: 'Pegar' },
      { role: 'selectAll', label: 'Seleccionar todo' },
    ] },
    { label: 'Ventana', submenu: [
      { role: 'minimize', label: 'Minimizar' },
      { role: 'togglefullscreen', label: 'Pantalla completa' },
    ] },
  ]));
}

function crearVentana() {
  ventana = new BrowserWindow({
    width: 1400, height: 900, minWidth: 900, minHeight: 600,
    title: 'FarmaHoras', autoHideMenuBar: true, backgroundColor: '#f1f5f9',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  if (process.platform !== 'darwin') ventana.removeMenu();
  ventana.maximize();
  ventana.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  ventana.webContents.on('will-navigate', (ev) => ev.preventDefault());

  ventana.on('close', (ev) => {
    if (puedeCerrar || ventana.webContents.isCrashed()) return;
    ev.preventDefault();
    void prepararCierre().then((si) => { if (si) ventana?.close(); });
  });
  ventana.on('closed', () => { ventana = null; });
  void ventana.loadURL(`${ORIGEN}/index.html`);
}

function registrar(archivos, actualizador) {
  const responder = (canal, fn) => ipcMain.handle(canal, async (_ev, ...args) => {
    try { return { valor: await fn(...args) }; } catch (e) { return { error: e.message }; }
  });
  for (const canal of ['cuentas', 'guardarCuenta', 'borrarCuenta', 'papelera', 'guardarEnPapelera', 'quitarDePapelera', 'copias', 'leerCopia', 'guardarCopia', 'borrarCopia', 'carpetas']) {
    responder(canal, archivos[canal]);
  }
  responder('estadoActualizacion', actualizador.estado);
  responder('buscarActualizacion', actualizador.buscar);
  responder('actualizar', actualizador.actualizar);
  // Windows o el Mac guardan la llave: otro usuario del ordenador no puede abrirla.
  const llavero = process.platform === 'darwin' && app.isPackaged
    ? estrenarLlavero({ datos: app.getPath('userData'), version: app.getVersion(), olvidarSesion: archivos.borrarSesion }).catch(() => undefined) : null;
  responder('recordarSesion', async (id, clave) => {
    await llavero;
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('Este ordenador no deja guardar la sesión de forma segura.');
    await archivos.guardarSesion(id, (await safeStorage.encryptStringAsync(String(clave))).toString('base64'));
  });
  responder('sesionRecordada', async () => {
    await llavero;
    const guardada = await archivos.leerSesion();
    if (!guardada) return null;
    const { result } = await safeStorage.decryptStringAsync(Buffer.from(guardada.llave, 'base64'));
    return { id: guardada.id, clave: result };
  });
  responder('olvidarSesion', archivos.borrarSesion);
  responder('elegirSegundaCarpeta', async () => {
    const r = await dialog.showOpenDialog(ventana, { title: 'Segunda carpeta para las copias', properties: ['openDirectory', 'createDirectory'] });
    if (!r.canceled && r.filePaths[0]) await archivos.ponerSegunda(r.filePaths[0]);
    return archivos.carpetas();
  });
  const drives = () => buscarDrive({ casa: pruebas ?? app.getPath('home') });
  responder('drives', drives);
  responder('usarDrive', async (drive) => {
    if (!(await drives()).includes(drive)) throw new Error('No se encuentra Google Drive. Comprueba que está abierto y prueba otra vez.');
    const carpeta = path.join(drive, 'FarmaHoras', 'Copias de seguridad');
    await fs.mkdir(carpeta, { recursive: true });
    await archivos.ponerSegunda(carpeta);
    return archivos.carpetas();
  });
  responder('instalarDrive', () => shell.openExternal('https://support.google.com/drive/answer/7329379?hl=es'));
  responder('quitarSegundaCarpeta', async () => { await archivos.ponerSegunda(null); return archivos.carpetas(); });
  responder('abrirCarpetaCopias', async (cual) => {
    const { principal, segunda } = await archivos.carpetas();
    if (cual !== 'segunda') await fs.mkdir(principal, { recursive: true });
    const fallo = await shell.openPath(cual === 'segunda' ? segunda : principal);
    if (fallo) throw new Error('No se ha podido abrir la carpeta. Comprueba que está conectada o, si es de Google Drive, que Drive está abierto.');
  });
  responder('guardarPDF', async (nombre) => {
    const r = await dialog.showSaveDialog(ventana, {
      defaultPath: path.join(app.getPath('documents'), path.basename(String(nombre))),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (r.canceled || !r.filePath) return;
    await fs.writeFile(r.filePath, await ventana.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true }));
  });
  ipcMain.on('confirmar', (ev, message) => {
    ev.returnValue = dialog.showMessageBoxSync(ventana, {
      type: 'question', title: 'FarmaHoras', message: String(message), buttons: ['Aceptar', 'Cancelar'], defaultId: 0, cancelId: 1, noLink: true,
    }) === 0;
  });
  ipcMain.on('avisar', (ev, message) => {
    dialog.showMessageBoxSync(ventana, { type: 'info', title: 'FarmaHoras', message: String(message), buttons: ['Aceptar'], noLink: true });
    ev.returnValue = null;
  });
}

// Dos ventanas a la vez pisarían los datos la una a la otra.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!ventana) return;
    if (ventana.isMinimized()) ventana.restore();
    ventana.focus();
  });
  app.on('window-all-closed', () => app.quit());
  void app.whenReady().then(() => {
    protocol.handle('app', (req) => {
      const ruta = path.normalize(path.join(WEB, decodeURIComponent(new URL(req.url).pathname)));
      if (!ruta.startsWith(WEB + path.sep)) return new Response(null, { status: 403 });
      return net.fetch(pathToFileURL(ruta).toString());
    });
    session.defaultSession.setSpellCheckerEnabled(false); // descargaría diccionarios de internet
    session.defaultSession.setPermissionRequestHandler((_wc, _permiso, responder) => responder(false));
    const actualizador = crearActualizador({
      avisar: (e) => ventana?.webContents.send('actualizacion', e),
      prepararCierre,
      cancelarCierre: () => { puedeCerrar = false; },
      urlPruebas: pruebas && process.env.FARMAHORAS_URL_PRUEBAS,
      entornoPruebas: pruebas && { FARMAHORAS_CARPETA_PRUEBAS: pruebas, FARMAHORAS_URL_PRUEBAS: process.env.FARMAHORAS_URL_PRUEBAS ?? '' },
    });
    registrar(crearArchivos({
      datos: app.getPath('userData'),
      copias: path.join(pruebas ?? app.getPath('documents'), 'FarmaHoras', 'Copias de seguridad'),
    }), actualizador);
    if (process.platform === 'darwin') ponerMenuMac();
    crearVentana();
    ventana.webContents.once('did-finish-load', actualizador.abierto);
    actualizador.vigilar(ventana);
    actualizador.buscar().catch(() => { /* sin internet la app se usa igual */ });
  });
}
