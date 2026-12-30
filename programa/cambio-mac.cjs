const { execFile, spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { constants, createWriteStream } = require('node:fs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { promisify } = require('node:util');

const correr = promisify(execFile);
const SIN_DATOS_MS = 60_000;

// Espera a que se cierre la versión anterior y abre la nueva. La nueva borra la anterior en cuanto
// enseña su ventana; si se cierra sin llegar a eso, vuelve la anterior.
const RELEVO = `
pid=$1; app=$2; nueva=$3; anterior=$4; shift 4
i=0; while kill -0 "$pid" 2>/dev/null && [ $i -lt 300 ]; do sleep 0.2; i=$((i+1)); done
open "$@" "$app"
i=0; while [ -d "$anterior" ] && [ $i -lt 60 ]; do sleep 1; i=$((i+1)); done
[ -d "$anterior" ] || exit 0
ps -axo comm= | grep -qF "$app/Contents/MacOS/" && exit 0
rm -rf "$nueva"
mv "$app" "$nueva" && mv "$anterior" "$app" && rm -rf "$nueva"
open "$@" "$app" --args --actualizacion-fallida
`;

/** `/Applications/FarmaHoras.app` a partir del ejecutable que lleva dentro. */
function rutas(ejecutable) {
  const app = path.resolve(ejecutable, '../../..');
  const carpeta = path.dirname(app);
  return { app, carpeta, nueva: path.join(carpeta, '.FarmaHoras-nueva.app'), anterior: path.join(carpeta, '.FarmaHoras-anterior.app') };
}

/**
 * Cambia la aplicación de un Mac por otra versión. La actualización normal de Electron exige la
 * firma de Apple; esto no, porque lo que descarga el propio programa no pasa por el bloqueo de
 * «descargado de internet». `comando` solo se cambia en las pruebas.
 */
function crearCambioMac({ ejecutable, id, comando = correr }) {
  const { app, carpeta, nueva, anterior } = rutas(ejecutable);
  // Con /bin/rm y no con fs: Electron trata los .asar de dentro como carpetas y no los borra.
  const borrar = (...que) => correr('/bin/rm', ['-rf', ...que]);

  return {
    /** Abierta desde la descarga, o en una carpeta donde esta persona no puede escribir, no se puede. */
    async posible() {
      if (!app.endsWith('.app') || app.includes('/AppTranslocation/') || app.startsWith('/Volumes/')) return false;
      try {
        await fs.access(carpeta, constants.W_OK);
        await fs.access(app, constants.W_OK);
        return true;
      } catch { return false; }
    },

    /** Descarga y comprueba que es el archivo publicado. Devuelve dónde está. */
    async descargar({ url, sha512, tamano, pedir, progreso }) {
      const temporal = await fs.mkdtemp(path.join(os.tmpdir(), 'farmahoras-'));
      const corte = new AbortController();
      let reloj;
      const vigilar = () => { clearTimeout(reloj); reloj = setTimeout(() => corte.abort(), SIN_DATOS_MS); };
      try {
        vigilar();
        const r = await pedir(url, { signal: corte.signal });
        if (!r.ok) throw new Error(`Descarga: ${r.status}`);
        const hash = createHash('sha512');
        let van = 0;
        const medir = new Transform({
          transform(trozo, _c, seguir) {
            vigilar();
            hash.update(trozo);
            van += trozo.length;
            progreso(Math.min(100, Math.floor((van / tamano) * 100)));
            seguir(null, trozo);
          },
        });
        const archivo = path.join(temporal, 'FarmaHoras.dmg');
        await pipeline(Readable.fromWeb(r.body), medir, createWriteStream(archivo), { signal: corte.signal });
        if (!sha512 || hash.digest('base64') !== sha512) throw new Error('La descarga no es la publicada.');
        return archivo;
      } catch (e) {
        await fs.rm(temporal, { recursive: true, force: true });
        throw e;
      } finally {
        clearTimeout(reloj);
      }
    },

    /** Deja la versión nueva al lado de la actual, comprobada y sin tocar la actual. */
    async preparar(archivo, version) {
      const temporal = path.dirname(archivo);
      const disco = path.join(temporal, 'disco');
      try {
        await borrar(nueva);
        await comando('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', disco, archivo]);
        try {
          await comando('/usr/bin/ditto', [path.join(disco, 'FarmaHoras.app'), nueva]);
        } finally {
          await comando('/usr/bin/hdiutil', ['detach', '-force', disco]).catch(() => undefined);
        }
        await comando('/usr/bin/codesign', ['--verify', '--deep', '--strict', nueva]);
        const dato = async (clave) => (await comando('/usr/bin/plutil', ['-extract', clave, 'raw', path.join(nueva, 'Contents/Info.plist')])).stdout.trim();
        if (await dato('CFBundleIdentifier') !== id || await dato('CFBundleShortVersionString') !== version) throw new Error('No es la versión esperada.');
      } catch (e) {
        await borrar(nueva).catch(() => undefined);
        throw e;
      } finally {
        await fs.rm(temporal, { recursive: true, force: true }).catch(() => undefined);
      }
    },

    /** Pone la nueva en el sitio de la actual. Si no puede, todo queda como estaba. */
    async cambiar() {
      await borrar(anterior);
      await fs.rename(app, anterior);
      try {
        await fs.rename(nueva, app);
      } catch (e) {
        await fs.rename(anterior, app);
        throw e;
      }
    },

    /** Al cerrarse este programa, abre el que haya quedado en su sitio. */
    relevar(entorno = {}) {
      const variables = Object.entries(entorno).flatMap(([k, v]) => ['--env', `${k}=${v}`]);
      spawn('/bin/sh', ['-c', RELEVO, 'relevo', String(process.pid), app, nueva, anterior, ...variables], { detached: true, stdio: 'ignore', cwd: '/' }).unref();
    },

    /** Quita lo que sobra de un cambio terminado o a medias. */
    limpiar: () => borrar(nueva, anterior),
  };
}

/**
 * Sin la firma de Apple, para el Mac cada versión es otro programa: al leer la llave que guardó la anterior
 * se queda esperando la contraseña del Mac. Se borra antes, y basta con entrar en FarmaHoras una vez.
 */
async function estrenarLlavero({ datos, version, olvidarSesion, comando = correr }) {
  const marca = path.join(datos, 'llavero.txt');
  if (await fs.readFile(marca, 'utf8').catch(() => '') === version) return;
  await olvidarSesion();
  await comando('/usr/bin/security', ['delete-generic-password', '-s', 'FarmaHoras Safe Storage']).catch(() => { /* no había */ });
  await fs.mkdir(datos, { recursive: true });
  await fs.writeFile(marca, version);
}

module.exports = { crearCambioMac, estrenarLlavero, rutas };
