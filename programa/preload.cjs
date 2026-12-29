const { contextBridge, ipcRenderer } = require('electron');

const llamar = (canal) => async (...args) => {
  const r = await ipcRenderer.invoke(canal, ...args);
  if (r.error !== undefined) throw new Error(r.error);
  return r.valor;
};

let guardarAntesDeCerrar = async () => true;
ipcRenderer.on('cerrar', async () => {
  const guardado = await guardarAntesDeCerrar().catch(() => false);
  ipcRenderer.send('listo-para-cerrar', guardado);
});

contextBridge.exposeInMainWorld('farmahoras', {
  ...Object.fromEntries([
    'cuentas', 'guardarCuenta', 'borrarCuenta', 'papelera', 'guardarEnPapelera', 'quitarDePapelera', 'copias', 'leerCopia', 'guardarCopia', 'borrarCopia', 'carpetas',
    'elegirSegundaCarpeta', 'quitarSegundaCarpeta', 'drives', 'usarDrive', 'instalarDrive', 'abrirCarpetaCopias', 'guardarPDF',
    'estadoActualizacion', 'buscarActualizacion', 'actualizar', 'recordarSesion', 'sesionRecordada', 'olvidarSesion',
  ].map((c) => [c, llamar(c)])),
  confirmar: (mensaje) => ipcRenderer.sendSync('confirmar', mensaje),
  avisar: (mensaje) => { ipcRenderer.sendSync('avisar', mensaje); },
  alActualizar: (fn) => {
    const oir = (_ev, estado) => fn(estado);
    ipcRenderer.on('actualizacion', oir);
    return () => ipcRenderer.removeListener('actualizacion', oir);
  },
  alCerrar: (fn) => { guardarAntesDeCerrar = fn; },
});
