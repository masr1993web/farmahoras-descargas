const fs = require('node:fs/promises');
const path = require('node:path');

const NOMBRES = ['Mi unidad', 'My Drive'];
const LETRAS = [...'DEFGHIJKLMNOPQRSTUVWXYZ'].map((l) => `${l}:\\`);

const carpeta = (ruta) => fs.stat(ruta).then((s) => s.isDirectory(), () => false);

/** Una unidad de red desconectada puede tardar mucho en contestar: no se espera por ella. */
function conLimite(promesa, ms = 3000) {
  let reloj;
  const limite = new Promise((ok) => { reloj = setTimeout(ok, ms, false); });
  return Promise.race([promesa, limite]).finally(() => clearTimeout(reloj));
}

/**
 * Carpetas de «Google Drive para ordenadores» en este equipo, una por cuenta.
 * En Windows es una unidad propia (G:) y en Mac está en CloudStorage; si se
 * eligió duplicar los archivos, en los dos está en la carpeta del usuario.
 */
async function buscarDrive({ casa, plataforma = process.platform, unidades = LETRAS }) {
  const raices = [casa];
  if (plataforma === 'win32') {
    // Drive deja esta carpeta oculta en su unidad: sin ella podría ser cualquier disco.
    const deDrive = await Promise.all(unidades.map((u) => conLimite(carpeta(path.join(u, '.shortcut-targets-by-id')))));
    raices.push(...unidades.filter((_u, i) => deDrive[i]));
  } else if (plataforma === 'darwin') {
    const nubes = path.join(casa, 'Library', 'CloudStorage');
    const nombres = await fs.readdir(nubes).catch(() => []);
    raices.push(...nombres.filter((n) => n.startsWith('GoogleDrive')).map((n) => path.join(nubes, n)));
  }
  const posibles = raices.flatMap((r) => NOMBRES.map((n) => path.join(r, n)));
  const existen = await Promise.all(posibles.map((p) => conLimite(carpeta(p))));
  return posibles.filter((_p, i) => existen[i]);
}

module.exports = { buscarDrive };
