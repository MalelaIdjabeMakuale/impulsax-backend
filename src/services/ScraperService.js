'use strict';

const { chromium, errors } = require('playwright');
const { crearLicitacion } = require('../models/LicitacionModel');
const { obtenerPliegos } = require('./PlieguoService');

const PORTAL_URL = 'https://contrataciondelestado.es/wps/portal/plataforma/buscadores/busqueda/';
const STEP_TIMEOUT = 30000;
const MAX_ANALISIS = 4;
const ESTADOS_CERRADOS = /resuelta|adjudicada|anulada/i;

function isHeadless() {
  const value = process.env.HEADLESS ?? 'false';
  if (value !== 'true' && value !== 'false') throw new Error('HEADLESS debe ser true o false');
  return value === 'true';
}

/** Resume la página recibida para diagnosticar respuestas inesperadas del portal. */
async function describirPagina(page) {
  const resumen = await page.evaluate(() => ({
    titulo: document.title,
    idioma: document.documentElement.lang,
    texto: (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 300)
  }));
  return `Título: "${resumen.titulo}", idioma: "${resumen.idioma}", texto: "${resumen.texto}"`;
}

async function inputFor(page, idSuffix, description) {
  const input = page.locator(`input[id$=":${idSuffix}"]`).filter({ visible: true });
  await input.waitFor();
  if (await input.count() !== 1) throw new Error(`No se pudo identificar de forma inequívoca el campo ${description}`);
  return input;
}

async function paginaActual(page) {
  const actual = page.locator('[id$=":textfooterInfoNumPagMAQ"]').filter({ visible: true }).first();
  const total = page.locator('[id$=":textfooterInfoTotalPaginaMAQ"]').filter({ visible: true }).first();
  const registros = page.locator('[id$=":textfooterTotalTotalMAQ"]').filter({ visible: true }).first();
  await actual.waitFor();
  await total.waitFor();
  await registros.waitFor();
  const actualText = (await actual.innerText()).trim();
  const totalText = (await total.innerText()).trim();
  const registrosText = (await registros.innerText()).trim();
  if (!/^\d+$/.test(actualText) || !/^\d+$/.test(totalText) || !/^\d+$/.test(registrosText)) {
    throw new Error('Indicador de paginación inválido');
  }
  return { actual: Number(actualText), total: Number(totalText), registros: Number(registrosText) };
}

async function tablaResultados(page) {
  const table = page.locator('table').filter({
    has: page.getByRole('columnheader', { name: /expediente|licitaci[oó]n/i })
  }).filter({ visible: true }).first();
  await table.waitFor();
  return table;
}

async function esperarFilas(page, minimo, numeroPagina, stepTimeout) {
  try {
    await page.waitForFunction(minimo => {
      const table = document.querySelector('#myTablaBusquedaCustom');
      const header = table?.querySelector('thead tr') || table?.querySelector('tr:has(th)');
      if (!header) return false;
      const columnCount = header.querySelectorAll('th').length;
      const rows = [...table.querySelectorAll(':scope > tbody > tr')];
      return rows.length >= minimo && rows.every(row =>
        row.querySelectorAll(':scope > td').length === columnCount);
    }, minimo, { timeout: stepTimeout });
  } catch (error) {
    if (!(error instanceof errors.TimeoutError)) throw error;
    throw new Error(`La página ${numeroPagina} no completó la carga de al menos ${minimo} filas de resultados`, { cause: error });
  }
}

async function extraerFilas(table, numeroPagina) {
  return table.evaluate((element, numeroPagina) => {
    const normalize = value => (value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/\s+/g, ' ').trim();
    const header = element.querySelector('thead tr') || element.querySelector('tr:has(th)');
    if (!header) throw new Error('La tabla no contiene cabeceras');
    const names = [...header.querySelectorAll('th')].map(cell => normalize(cell.textContent));
    const index = (name, pattern) => {
      const position = names.findIndex(value => pattern.test(value));
      if (position < 0) throw new Error(`No se encontró la columna ${name}: ${names.join(', ')}`);
      return position;
    };
    const columns = {
      expediente: index('expediente', /expediente|licitacion/),
      tipoContrato: index('tipo de contrato', /tipo.*contrato|contrato.*tipo/),
      estado: index('estado', /estado/),
      importe: index('importe', /importe|presupuesto/),
      fechaPresentacion: index('presentación', /presentacion/),
      organoContratacion: index('órgano de contratación', /organo.*contratacion/)
    };
    const tituloIndex = names.findIndex(value => /objeto|descripcion/.test(value));
    return [...element.querySelectorAll(':scope > tbody > tr')].map((row, rowIndex) => {
      const cells = [...row.querySelectorAll(':scope > td')];
      if (cells.length !== names.length) {
        throw new Error(`Fila de resultados con estructura inesperada (página ${numeroPagina}, fila ${rowIndex + 1}: ${cells.length} celdas, se esperaban ${names.length})`);
      }
      const expedienteCell = cells[columns.expediente];
      const expedienteLink = expedienteCell.querySelector('a[href]');
      const detailLink = expedienteCell.querySelector('a[href]:not([href="#"])');
      if (!expedienteLink || !detailLink) throw new Error('No se encontró el enlace de detalle del expediente');
      const text = node => {
        const clone = node.cloneNode(true);
        clone.querySelectorAll('script, style, .sr-only, .visually-hidden, [aria-hidden="true"]').forEach(item => item.remove());
        clone.querySelectorAll('div, p, li, br').forEach(item => {
          item.before(' ');
          item.after(' ');
        });
        return clone.textContent || '';
      };
      const linkText = text(expedienteLink).trim();
      const cellText = text(expedienteCell).trim();
      const titulo = tituloIndex >= 0 && tituloIndex !== columns.expediente
        ? text(cells[tituloIndex]) : cellText.replace(linkText, '').trim();
      return {
        expediente: linkText,
        titulo,
        enlace: detailLink.href,
        tipoContrato: text(cells[columns.tipoContrato]),
        estado: text(cells[columns.estado]),
        importe: text(cells[columns.importe]),
        presentacion: text(cells[columns.fechaPresentacion]),
        organoContratacion: text(cells[columns.organoContratacion])
      };
    });
  }, numeroPagina);
}

class ScraperService {
  /**
   * @param {Object} [options]
   * @param {string} [options.url]
   * @param {boolean} [options.headless]
   * @param {number} [options.stepTimeout]
   * @param {import('./PliegoAiService').PliegoAiService} [options.pliegoAiService]
   * @param {boolean} [options.analizarPliegos] - Activo si se inyecta pliegoAiService
   * @param {typeof obtenerPliegos} [options.obtenerPliegos]
   * @param {number} [options.maxAnalisis] - Máximo de expedientes abiertos a analizar por consulta
   */
  constructor({
    url = PORTAL_URL,
    headless = isHeadless(),
    stepTimeout = STEP_TIMEOUT,
    pliegoAiService,
    analizarPliegos = Boolean(pliegoAiService),
    obtenerPliegos: capturarPliegos = obtenerPliegos,
    maxAnalisis = MAX_ANALISIS
  } = {}) {
    if (!Number.isInteger(maxAnalisis) || maxAnalisis < 1) throw new Error('maxAnalisis debe ser un entero positivo');
    if (analizarPliegos && !pliegoAiService) throw new Error('analizarPliegos requiere pliegoAiService');
    this.url = url;
    this.headless = headless;
    this.stepTimeout = stepTimeout;
    this.pliegoAiService = pliegoAiService;
    this.analizarPliegos = analizarPliegos;
    this.obtenerPliegos = capturarPliegos;
    this.maxAnalisis = maxAnalisis;
  }

  /**
   * Analiza los primeros `maxAnalisis` expedientes no resueltos, adjudicados ni
   * anulados; el resto queda sin campos de análisis.
   * Añade `cuantoPagan`, `quePiden`, `baremos`, `cierre`, `errorAnalisis` y
   * `errorEconomico` (mismo valor) a cada licitación. Un fallo en un
   * expediente no detiene el lote; la cancelación sí se propaga.
   * @param {Object[]} licitaciones
   * @param {import('playwright').Page} page
   * @param {import('playwright').BrowserContext} context
   * @param {AbortSignal} [signal]
   */
  async analizarLicitaciones(licitaciones, page, context, signal) {
    const comprobarCancelacion = () => {
      if (signal?.aborted) throw new Error('Consulta cancelada');
    };
    const pendientes = licitaciones
      .filter(licitacion => !ESTADOS_CERRADOS.test(licitacion.estado))
      .slice(0, this.maxAnalisis);
    for (const licitacion of pendientes) {
      comprobarCancelacion();
      try {
        await page.goto(licitacion.enlace, { waitUntil: 'domcontentloaded' });
        const pliegos = await this.obtenerPliegos(page, context, { stepTimeout: this.stepTimeout, signal });
        // Sin esto, no tener pliegos o no poder descargarlos parecería que no constan datos.
        if (pliegos.length === 0) throw new Error('No se encontraron pliegos en la página de detalle');
        if (pliegos.every(pliego => !pliego.buffer)) {
          throw new Error(`No se pudo descargar ningún pliego: ${pliegos.map(pliego => pliego.error).join('; ')}`);
        }
        const { cuantoPagan, quePiden, baremos, cierre } =
          await this.pliegoAiService.analizar(pliegos, { signal });
        Object.assign(licitacion, {
          cuantoPagan, quePiden, baremos, cierre, errorEconomico: null, errorAnalisis: null
        });
      } catch (error) {
        comprobarCancelacion();
        console.error(`Error analizando el expediente ${licitacion.expediente}:`, error.message);
        // Todo a null (también baremos) para distinguir un fallo de "no consta".
        Object.assign(licitacion, {
          cuantoPagan: null, quePiden: null, baremos: null, cierre: null,
          errorEconomico: error.message, errorAnalisis: error.message
        });
      }
    }
    comprobarCancelacion();
  }

  async scrape(filtros, { signal } = {}) {
    if (signal?.aborted) throw new Error('Consulta cancelada');
    const browser = await chromium.launch({
      headless: this.headless,
      args: ['--disable-blink-features=AutomationControlled']
    });
    const cancel = () => { browser.close().catch(error => console.error('Error al cerrar el navegador:', error)); };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      if (signal?.aborted) throw new Error('Consulta cancelada');
      const platform = process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' :
        process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : 'X11; Linux x86_64';
      const userAgent = `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browser.version()} Safari/537.36`;
      // Sin locale, Chromium pide en-US y el portal responde en inglés; los selectores esperan español.
      const context = await browser.newContext({ userAgent, locale: 'es-ES' });
      await context.addInitScript(() => {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      });
      const page = await context.newPage();
      page.setDefaultTimeout(this.stepTimeout);
      page.setDefaultNavigationTimeout(this.stepTimeout);
      await page.goto(this.url, { waitUntil: 'domcontentloaded' });
      if (/request rejected/i.test(await page.title())) {
        throw new Error('El portal rechazó la solicitud del navegador');
      }

      const cpvLabel = /código cpv/i;
      if (await page.getByLabel(cpvLabel, { exact: false }).count() === 0 &&
          await page.getByText(cpvLabel, { exact: false }).count() === 0) {
        // El id no cambia con el idioma en que responda el portal.
        await page.locator('a[id$=":linkFormularioBusqueda"]')
          .or(page.getByRole('link', { name: /búsqueda de licitaciones/i }))
          .or(page.getByRole('button', { name: /búsqueda de licitaciones/i })).first().click()
          .catch(async error => {
            throw new Error(`No se encontró el acceso al formulario. ${await describirPagina(page)}`, { cause: error });
          });
      }
      const cpvInput = page.locator('input[id$=":cpvMultiple:codigoCpv"]').filter({ visible: true });
      await cpvInput.waitFor();
      if (await cpvInput.count() !== 1) throw new Error('No se pudo identificar de forma inequívoca el campo Código CPV');
      const addButton = page.locator('a[id$=":cpvMultiplebuttonAnyadirMultiple"]').filter({ visible: true });
      if (await addButton.count() !== 1) throw new Error('No se pudo identificar el botón Añadir del CPV');

      const selectedArea = page.locator('select#comboCPVnoPrincipal').filter({ visible: true });
      await selectedArea.waitFor();
      if (await selectedArea.count() !== 1) throw new Error('No se pudo identificar el contenedor de CPV seleccionados');
      for (const [index, cpv] of filtros.cpvs.entries()) {
        await cpvInput.fill(cpv);
        await page.waitForTimeout(800 + Math.floor(Math.random() * 701));
        await addButton.click();
        for (const selected of filtros.cpvs.slice(0, index + 1)) {
          await selectedArea.locator('option').filter({ hasText: selected }).first().waitFor({ state: 'attached' });
        }
      }

      await (await inputFor(page, 'textMinFecAnuncioMAQ2', 'Fecha publicación desde')).fill(filtros.fechaDesde);
      await (await inputFor(page, 'textMaxFecAnuncioMAQ', 'Fecha publicación hasta')).fill(filtros.fechaHasta);
      await (await inputFor(page, 'textEstimado19MAQ', 'Importe hasta')).fill(filtros.importeHasta);
      await page.waitForTimeout(800 + Math.floor(Math.random() * 701));
      await page.getByRole('button', { name: /^buscar$/i }).first().click();

      const noResults = page.getByText(/no (?:se han encontrado|hay|existen) (?:resultados|licitaciones|registros)/i).filter({ visible: true }).first();
      const outcome = await Promise.any([
        tablaResultados(page).then(table => ({ table })),
        noResults.waitFor().then(() => ({ empty: true }))
      ]);
      if (outcome.empty) return { licitaciones: [], paginasProcesadas: 0 };
      const table = outcome.table;
      if (await noResults.isVisible()) return { licitaciones: [], paginasProcesadas: 0 };
      let pagination = await paginaActual(page);
      if (pagination.actual !== 1 || pagination.total < 1 || pagination.registros < 1) {
        throw new Error('Paginación inicial inesperada');
      }
      const totalRegistros = pagination.registros;
      const licitaciones = [];
      let paginasProcesadas = 0;
      let filasPorPagina;
      while (true) {
        const filasEsperadas = filasPorPagina === undefined
          ? Math.ceil(totalRegistros / pagination.total)
          : Math.min(filasPorPagina, totalRegistros - licitaciones.length);
        await esperarFilas(page, filasEsperadas, pagination.actual, this.stepTimeout);
        const filas = await extraerFilas(table, pagination.actual);
        if (filasPorPagina === undefined) filasPorPagina = filas.length;
        licitaciones.push(...filas.map(crearLicitacion));
        paginasProcesadas++;
        if (pagination.actual === pagination.total) break;
        const next = page.getByRole('link', { name: /siguiente/i })
          .or(page.getByRole('button', { name: /siguiente/i })).filter({ visible: true }).first();
        if (await next.count() !== 1 || await next.isDisabled() ||
            await next.getAttribute('aria-disabled') === 'true') {
          throw new Error('La paginación indica más páginas pero Siguiente no está disponible');
        }
        const previous = pagination.actual;
        const token = `${Date.now()}-${previous}`;
        await table.evaluate((element, marker) => {
          const body = element.tBodies[0];
          if (!body) throw new Error('La tabla de resultados no contiene filas');
          element.setAttribute('data-scraper-page-marker', marker);
          element.removeAttribute('data-scraper-updated');
          window.__licitacionesObserver = new MutationObserver(records => {
            if (records.some(record => body.contains(record.target) ||
              [...record.removedNodes].some(node => node === body || node.contains(body))))
              element.setAttribute('data-scraper-updated', 'true');
          });
          window.__licitacionesObserver.observe(element, { childList: true, subtree: true, characterData: true });
        }, token);
        await next.click();
        await page.waitForFunction(({ previous, token }) => {
          const current = document.querySelector('[id$=":textfooterInfoNumPagMAQ"]');
          const table = document.querySelector('#myTablaBusquedaCustom');
          return current && Number(current.textContent.trim()) === previous + 1 && table &&
            (table.getAttribute('data-scraper-page-marker') !== token ||
             table.getAttribute('data-scraper-updated') === 'true');
        }, { previous, token }, { timeout: this.stepTimeout });
        await page.evaluate(() => window.__licitacionesObserver?.disconnect());
        pagination = await paginaActual(page);
        if (pagination.actual !== previous + 1 || pagination.registros !== totalRegistros) {
          throw new Error('Cambio de página inesperado');
        }
      }
      if (licitaciones.length !== totalRegistros) {
        throw new Error(`El portal indica ${totalRegistros} resultados, pero se extrajeron ${licitaciones.length}`);
      }
      if (this.analizarPliegos) await this.analizarLicitaciones(licitaciones, page, context, signal);
      return { licitaciones, paginasProcesadas };
    } finally {
      signal?.removeEventListener('abort', cancel);
      await browser.close();
    }
  }
}

module.exports = { ScraperService };
