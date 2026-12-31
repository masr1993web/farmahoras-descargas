// Mide en este Mac cuánto cambia el ancho de la letra según su tamaño, y cuánto ocupa la hoja de verdad.
const { _electron } = require('playwright-core');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
(async () => {
  const app = await _electron.launch({ executablePath: process.argv[2], args: process.argv.slice(3), env: { ...process.env, FARMAHORAS_CARPETA_PRUEBAS: fs.mkdtempSync(path.join(os.tmpdir(), 'f-')) } });
  const p = await app.firstWindow();
  console.log(await p.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d'); const f = getComputedStyle(document.body).fontFamily;
    const el = document.createElement('span'); el.style.cssText = 'position:absolute;white-space:nowrap;font-weight:500'; document.body.append(el);
    const r = [f, navigator.userAgent];
    for (const texto of ['Farmacéutica Carmen', 'Miércoles 30']) for (const t of [8, 9, 10, 11, 12, 14, 16, 20, 24, 32, 100]) {
      ctx.font = `500 ${t}px ${f}`; el.style.fontSize = `${t}px`; el.textContent = texto;
      r.push(`${texto} ${t}px lienzo ${(ctx.measureText(texto).width / t).toFixed(3)} página ${(el.getBoundingClientRect().width / t).toFixed(3)}`);
    }
    return r.join('\n');
  }));
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
