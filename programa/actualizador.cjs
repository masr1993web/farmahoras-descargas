const { app, shell } = require('electron');
const { autoUpdater } = require('electron-updater');

// Sin la firma de Apple un Mac no deja que el programa se cambie a sí mismo: se
// abre la descarga y la persona sustituye la aplicación a mano.
const MANUAL = process.platform === 'darwin';
const DESCARGA_MAC = 'https://github.com/masr1993web/farmahoras-descargas/releases/latest/download/FarmaHoras-Mac.dmg';

/**
 * Mira al abrir, y cuando se le pide, si hay una versión nueva. Nunca descarga ni instala sin que el
 * usuario lo pida. `avisar(estado)` recibe { fase, version?, porcentaje?, mensaje?, manual? }.
 */
function crearActualizador({ avisar, prepararCierre, urlPruebas }) {
  let estado = { fase: 'nada' };
  let enMarcha = false;
  const poner = (e) => { estado = e; avisar(e); };

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.logger = null;
  if (urlPruebas) {
    autoUpdater.setFeedURL({ provider: 'generic', url: urlPruebas });
    autoUpdater.disableDifferentialDownload = true;
  }
  autoUpdater.on('download-progress', (p) => {
    if (enMarcha) poner({ ...estado, fase: 'descargando', porcentaje: Math.floor(p.percent) });
  });
  autoUpdater.on('error', () => { /* se trata donde se llama */ });

  return {
    estado: () => estado,
    /** Devuelve si hay una versión nueva, y entonces la avisa. Falla si no ha podido mirarlo. */
    async buscar() {
      if (enMarcha) return true;
      const r = app.isPackaged && await autoUpdater.checkForUpdates();
      if (!r) throw new Error('No se ha podido buscar.');
      if (r.isUpdateAvailable && !enMarcha) poner({ fase: 'disponible', version: r.updateInfo.version, manual: MANUAL });
      return r.isUpdateAvailable;
    },
    async actualizar() {
      if (enMarcha || !['disponible', 'error'].includes(estado.fase)) return;
      if (MANUAL) { await shell.openExternal(DESCARGA_MAC); return; }
      enMarcha = true;
      const { version } = estado;
      try {
        poner({ fase: 'descargando', version, porcentaje: 0 });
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
