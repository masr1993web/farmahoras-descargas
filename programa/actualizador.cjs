const { app, net, shell } = require('electron');
const { autoUpdater } = require('electron-updater');
const { crearCambioMac } = require('./cambio-mac.cjs');

const DESCARGAS = 'https://github.com/masr1993web/farmahoras-descargas/releases';
const ARCHIVO_MAC = 'FarmaHoras-Mac.dmg';
const CADA_MS = 60 * 60_000;
const DESCANSO_MS = 10 * 60_000;
const FALLO_MAC = 'No se ha podido cambiar solo. Tus datos están bien. Hazlo así:';

/**
 * Mira al abrir, cada hora y cuando se le pide, si hay una versión nueva. Nunca descarga ni instala sin
 * que el usuario lo pida. `avisar(estado)` recibe { fase, version?, porcentaje?, mensaje?, manual? }.
 */
function crearActualizador({ avisar, prepararCierre, cancelarCierre, urlPruebas, entornoPruebas }) {
  let estado = { fase: 'nada' };
  let enMarcha = false;
  let ultima = 0;
  let info = null;
  const poner = (e) => { estado = e; avisar(e); };

  const mac = process.platform === 'darwin' && app.isPackaged
    ? crearCambioMac({ ejecutable: process.execPath, id: 'com.masr.farmahoras' }) : null;
  // La versión nueva no llegó a abrirse y ha vuelto esta: no se intenta otra vez.
  let macFallido = process.argv.includes('--actualizacion-fallida');

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.logger = null;
  if (urlPruebas) {
    autoUpdater.setFeedURL({ provider: 'generic', url: urlPruebas });
    autoUpdater.disableDifferentialDownload = true;
  }
  const descargando = (porcentaje) => {
    if (enMarcha && estado.porcentaje !== porcentaje) poner({ ...estado, fase: 'descargando', porcentaje });
  };
  autoUpdater.on('download-progress', (p) => descargando(Math.floor(p.percent)));
  autoUpdater.on('error', () => { /* se trata donde se llama */ });

  /** `repetir`: avisa aunque ya se haya avisado de esa versión. */
  async function mirar(repetir) {
    if (enMarcha) return true;
    ultima = Date.now();
    const r = app.isPackaged && await autoUpdater.checkForUpdates();
    if (!r) throw new Error('No se ha podido buscar.');
    if (!r.isUpdateAvailable || enMarcha) return r.isUpdateAvailable;
    info = r.updateInfo;
    const { version } = info;
    if (repetir || estado.version !== version) {
      const manual = !!mac && (macFallido || !await mac.posible());
      if (!enMarcha) poner({ fase: 'disponible', version, manual, ...(macFallido && { mensaje: FALLO_MAC }) });
    }
    return true;
  }

  async function actualizarMac(version) {
    const archivo = info.files.find((f) => f.url.endsWith(ARCHIVO_MAC));
    const dmg = await mac.descargar({
      url: `${urlPruebas ?? `${DESCARGAS}/download/v${version}`}/${ARCHIVO_MAC}`,
      sha512: archivo?.sha512, tamano: archivo?.size, progreso: descargando,
      pedir: (url, opciones) => net.fetch(url, opciones),
    });
    poner({ fase: 'instalando', version });
    try {
      await mac.preparar(dmg, version);
      if (!await prepararCierre()) { await mac.limpiar(); poner({ fase: 'disponible', version }); return; }
      await mac.cambiar();
    } catch {
      cancelarCierre();
      macFallido = true;
      poner({ fase: 'disponible', version, manual: true, mensaje: FALLO_MAC });
      return;
    }
    mac.relevar(entornoPruebas);
    app.quit();
  }

  return {
    estado: () => estado,
    /** Devuelve si hay una versión nueva, y entonces la avisa. Falla si no ha podido mirarlo. */
    buscar: () => mirar(true),
    /** Sigue mirando con el programa abierto, sin repetir un aviso que ya se ha dejado para más tarde. */
    vigilar(ventana) {
      const otra = () => { if (Date.now() - ultima >= DESCANSO_MS) mirar(false).catch(() => { /* sin internet, la próxima */ }); };
      setInterval(otra, CADA_MS);
      ventana.on('focus', otra);
    },
    /** La ventana se ha abierto bien: la versión anterior ya no hace falta. */
    abierto: () => mac?.limpiar().catch(() => undefined),
    async actualizar() {
      if (enMarcha || !['disponible', 'error'].includes(estado.fase)) return;
      if (estado.manual) { await shell.openExternal(`${DESCARGAS}/latest/download/${ARCHIVO_MAC}`); return; }
      enMarcha = true;
      const { version } = estado;
      try {
        poner({ fase: 'descargando', version, porcentaje: 0 });
        if (mac) { await actualizarMac(version); return; }
        await autoUpdater.downloadUpdate();
        poner({ fase: 'instalando', version });
        if (!await prepararCierre()) { poner({ fase: 'disponible', version }); return; }
        autoUpdater.quitAndInstall(true, true);
      } catch {
        poner({ fase: 'error', version, mensaje: 'No se ha podido actualizar. Comprueba la conexión a internet y prueba otra vez.' });
      } finally {
        enMarcha = false;
      }
    },
  };
}

module.exports = { crearActualizador };
