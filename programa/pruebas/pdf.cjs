/**
 * Prueba con el programa ya instalado: «Descargar en PDF» en las cuatro vistas del cuadrante, siempre una sola hoja A4.
 * Usa la farmacia de ejemplo y elige sola dónde guardar.
 * Uso: node pdf.cjs <programa> <carpeta para los PDF> [argumentos del programa]
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

const [exe, salida, ...args] = process.argv.slice(2);
const destino = path.resolve(salida);
fs.mkdirSync(destino, { recursive: true });

/** Medidas en puntos de cada hoja de un PDF. */
function hojas(archivo) {
  const pdf = fs.readFileSync(archivo, 'latin1');
  assert.ok(pdf.startsWith('%PDF'), 'no es un PDF');
  return [...pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
}

(async () => {
  const app = await _electron.launch({
    executablePath: exe, args, env: { ...process.env, FARMAHORAS_CARPETA_PRUEBAS: fs.mkdtempSync(path.join(os.tmpdir(), 'farmahoras-')) },
  });
  const p = await app.firstWindow();
  p.setDefaultTimeout(30_000);
  const errores = [];
  p.on('pageerror', (e) => errores.push(e.message));
  // La ventana de guardar es del sistema: se acepta el nombre que propone el programa.
  await app.evaluate(({ dialog }, carpeta) => {
    dialog.showSaveDialog = async (_v, o) => ({ canceled: false, filePath: `${carpeta}/${o.defaultPath.split(/[\\/]/).pop()}` });
  }, destino);

  const guardar = async (boton, nombre) => {
    const archivo = path.join(destino, nombre);
    fs.rmSync(archivo, { force: true });
    await boton.click();
    // El archivo se escribe de una vez, pero puede verse a medias.
    for (let i = 0; i < 150; i++) {
      if (fs.existsSync(archivo) && fs.readFileSync(archivo, 'latin1').trimEnd().endsWith('%%EOF')) return hojas(archivo);
      await p.waitForTimeout(200);
    }
    throw new Error(`No se ha guardado «${nombre}». Hay: ${fs.readdirSync(destino).join(', ')}`);
  };

  await p.getByLabel('Nombre de usuario').fill('Prueba');
  await p.getByLabel('Contraseña nueva').fill('farmacia2027');
  await p.getByLabel('Repite la contraseña').fill('farmacia2027');
  await p.getByRole('button', { name: 'Crear cuenta' }).click();
  await p.getByRole('button', { name: /Cuadrante Mensual/ }).click();
  await p.getByRole('button', { name: 'Mar', exact: true }).click();

  const vistas = p.getByRole('group', { name: 'Cómo ver el cuadrante' });
  for (const [vista, nombre, apaisada] of [
    ['Por persona', 'Cuadrante marzo 2027.pdf', true],
    ['Por turno', 'Turnos marzo 2027.pdf', false],
    ['Por tramos horarios', 'Tramos horarios marzo 2027.pdf', false],
    ['Por horas', 'Horas del 2 de marzo de 2027.pdf', true],
  ]) {
    await vistas.getByRole('button', { name: vista, exact: true }).click();
    if (vista === 'Por horas') await p.getByRole('button', { name: 'Martes 2', exact: true }).click();
    const medidas = await guardar(p.getByRole('button', { name: /Descargar en PDF/ }), nombre);
    assert.equal(medidas.length, 1, `${vista}: ${medidas.length} hojas`);
    const [ancho, alto] = medidas[0];
    assert.equal(ancho > alto, apaisada, `${vista}: hoja de ${ancho} × ${alto}`);
    assert.ok(Math.abs(Math.min(ancho, alto) - 595) < 3 && Math.abs(Math.max(ancho, alto) - 842) < 3, `${vista}: no es A4`);
    console.log(`ok: ${vista}, una hoja (${nombre})`);
  }

  // El año entero son más hojas: así se sabe que contarlas funciona.
  await p.getByRole('button', { name: /Exportar/ }).click();
  assert.equal((await guardar(p.getByRole('button', { name: 'Guardar PDF', exact: true }), 'FarmaHoras-2027.pdf')).length, 13);
  assert.deepEqual(errores, []);
  await app.close();
  console.log('ok: el año, doce meses y el resumen');
})().catch((e) => { console.error(e); process.exit(1); });
