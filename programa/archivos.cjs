const fs = require('node:fs/promises');
const path = require('node:path');

const ID = /^[0-9a-f-]{36}$/;
const COPIA = /^[0-9a-f-]{36}_\d{4}-\d{2}-\d{2}(_\d{6})?\.farmahoras$/;

function exigir(patron, valor) {
  if (typeof valor !== 'string' || !patron.test(valor)) throw new Error('Nombre de archivo no válido.');
  return valor;
}

/** Escribe en un temporal y lo renombra: un corte de luz nunca deja el archivo a medias. */
async function escribir(destino, texto) {
  await fs.mkdir(path.dirname(destino), { recursive: true });
  const tmp = `${destino}.tmp`;
  const f = await fs.open(tmp, 'w');
  try {
    await f.writeFile(texto, 'utf8');
    await f.sync();
  } finally {
    await f.close();
  }
  await fs.rename(tmp, destino);
}

const listar = (carpeta) => fs.readdir(carpeta).catch((e) => {
  if (e.code === 'ENOENT') return [];
  throw e;
});

/** Los archivos `<id>.json` de una carpeta. */
async function leerTodo(carpeta) {
  const nombres = (await listar(carpeta)).filter((n) => n.endsWith('.json') && ID.test(n.slice(0, -5)));
  return Promise.all(nombres.map(async (n) => ({ id: n.slice(0, -5), texto: await fs.readFile(path.join(carpeta, n), 'utf8') })));
}

/** Archivos de la app: cuentas en `datos`, copias en `copias` y, si se elige, en una segunda carpeta. */
function crearArchivos({ datos, copias }) {
  const cuentas = path.join(datos, 'cuentas');
  const papelera = path.join(datos, 'papelera');
  const ajustes = path.join(datos, 'carpetas.json');
  const recordada = path.join(datos, 'sesion.json');

  async function segunda() {
    try {
      return JSON.parse(await fs.readFile(ajustes, 'utf8')).segunda ?? null;
    } catch {
      return null;
    }
  }

  return {
    cuentas: () => leerTodo(cuentas),
    guardarCuenta: (id, texto) => escribir(path.join(cuentas, `${exigir(ID, id)}.json`), texto),
    borrarCuenta: (id) => fs.rm(path.join(cuentas, `${exigir(ID, id)}.json`), { force: true }),
    papelera: () => leerTodo(papelera),
    guardarEnPapelera: (id, texto) => escribir(path.join(papelera, `${exigir(ID, id)}.json`), texto),
    quitarDePapelera: (id) => fs.rm(path.join(papelera, `${exigir(ID, id)}.json`), { force: true }),
    copias: async () => (await listar(copias)).filter((n) => COPIA.test(n)),
    leerCopia: (nombre) => fs.readFile(path.join(copias, exigir(COPIA, nombre)), 'utf8'),
    async guardarCopia(nombre, texto) {
      exigir(COPIA, nombre);
      await escribir(path.join(copias, nombre), texto);
      const otra = await segunda();
      if (!otra) return;
      try {
        await fs.access(otra); // no crear la carpeta si el USB no está puesto o Drive está cerrado
        await escribir(path.join(otra, nombre), texto);
      } catch {
        throw new Error(`No se ha podido copiar en la segunda carpeta (${otra}). Comprueba que está conectada o, si es de Google Drive, que Drive está abierto.`);
      }
    },
    /** En la segunda carpeta no se borra nada: es la red de seguridad. */
    borrarCopia: (nombre) => fs.rm(path.join(copias, exigir(COPIA, nombre)), { force: true }),
    carpetas: async () => ({ principal: copias, segunda: await segunda() }),
    /** Sesión recordada: la llave llega ya cifrada por el sistema. No va nunca en las copias. */
    guardarSesion: (id, llave) => escribir(recordada, JSON.stringify({ id: exigir(ID, id), llave })),
    async leerSesion() {
      try {
        const { id, llave } = JSON.parse(await fs.readFile(recordada, 'utf8'));
        return { id: exigir(ID, id), llave };
      } catch {
        return null;
      }
    },
    borrarSesion: () => fs.rm(recordada, { force: true }),
    ponerSegunda: (carpeta) => escribir(ajustes, JSON.stringify({ segunda: carpeta })),
  };
}

module.exports = { crearArchivos };
