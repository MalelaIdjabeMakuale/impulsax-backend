'use strict';

const fs = require('fs').promises;
const path = require('path');
const { createReadStream } = require('fs');
const pdfParse = require('pdf-parse');

const DEFAULT_STEP_TIMEOUT = 30000;
const PDF_HEADER = Buffer.from('%PDF');
const MAX_PDF_SIZE = 50 * 1024 * 1024; // 50 MB
const MIN_TEXT_LENGTH_THRESHOLD = 100; // Umbral mínimo para detectar si es escaneado

/**
 * @typedef {Object} Pliego
 * @property {string} nombre - Nombre del documento/pliego
 * @property {Buffer} buffer - Buffer del PDF
 * @property {string} text - Texto extraído del PDF
 * @property {number} numpages - Número de páginas del PDF
 * @property {boolean} isScanned - Indica si el PDF es escaneado (texto vacío/insuficiente)
 */

/**
 * Valida que el buffer sea un PDF válido
 * @param {Buffer} buffer - Buffer a validar
 * @throws {Error} Si el buffer no es un PDF válido o excede el tamaño máximo
 */
function validarPDFBuffer(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw new Error('El buffer no es un Buffer válido');
  }
  if (buffer.length === 0) {
    throw new Error('El buffer está vacío');
  }
  if (buffer.length > MAX_PDF_SIZE) {
    throw new Error(`El PDF excede el tamaño máximo (${MAX_PDF_SIZE / 1024 / 1024} MB)`);
  }
  if (!buffer.subarray(0, 4).equals(PDF_HEADER)) {
    throw new Error('El buffer no es un PDF válido (cabecera incorrecta)');
  }
}

/**
 * Detecta si un PDF es escaneado basándose en el texto extraído
 * @param {string} text - Texto extraído del PDF
 * @returns {boolean} true si el PDF es escaneado
 */
function esEscaneado(text) {
  if (!text || typeof text !== 'string') return true;
  const textLimpio = text.trim().replace(/\s+/g, ' ');
  return textLimpio.length < MIN_TEXT_LENGTH_THRESHOLD;
}

/**
 * Captura un PDF manejando descarga directa
 * @param {Page} page - Página de Playwright
 * @param {string} href - URL del documento
 * @param {number} stepTimeout - Timeout en ms
 * @param {AbortSignal} signal - Signal para cancelación
 * @returns {Promise<Buffer>} Buffer del PDF descargado
 */
async function capturarDescargueDirecto(page, href, stepTimeout, signal) {
  if (signal?.aborted) throw new Error('Captura cancelada');

  let downloadPromise;
  const listener = (download) => {
    downloadPromise = download;
  };

  page.context().on('download', listener);

  try {
    const downloadedFile = await Promise.race([
      new Promise((resolve, reject) => {
        (async () => {
          try {
            const download = await page.context().waitForEvent(
              'download',
              { timeout: stepTimeout }
            );
            resolve(download);
          } catch (error) {
            reject(error);
          }
        })();
      }),
      new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () => {
          reject(new Error('Captura cancelada por AbortSignal'));
        }, { once: true });
      })
    ]);

    const path_temp = await downloadedFile.path();
    const buffer = await fs.readFile(path_temp);
    
    try {
      await fs.unlink(path_temp);
    } catch (error) {
      console.warn(`No se pudo eliminar archivo temporal: ${path_temp}`, error.message);
    }

    validarPDFBuffer(buffer);
    return buffer;
  } finally {
    page.context().removeListener('download', listener);
  }
}

/**
 * Captura un PDF manejando apertura en pestaña nueva
 * @param {Page} page - Página actual
 * @param {BrowserContext} context - Contexto del navegador
 * @param {string} href - URL del documento
 * @param {number} stepTimeout - Timeout en ms
 * @param {AbortSignal} signal - Signal para cancelación
 * @returns {Promise<Buffer>} Buffer del PDF capturado
 */
async function capturarEnPestañaNueva(page, context, href, stepTimeout, signal) {
  if (signal?.aborted) throw new Error('Captura cancelada');

  let popup;
  try {
    const popupPromise = context.waitForEvent('page', { timeout: stepTimeout });
    // Si goto falla, esta promesa nunca se espera: evita un rechazo sin manejar que tumba el proceso.
    popupPromise.catch(() => {});
    
    // Hacer clic en el enlace
    await page.goto(href, { waitUntil: 'domcontentloaded', timeout: stepTimeout });
    
    popup = await popupPromise;
    await popup.waitForLoadState('domcontentloaded', { timeout: stepTimeout });

    // Intentar interceptar la respuesta PDF
    let responseBuffer;
    popup.once('response', (response) => {
      if (response.request().resourceType() === 'document') {
        response.body().then(buf => {
          responseBuffer = buf;
        }).catch(() => {});
      }
    });

    // Si no obtuvimos la respuesta, intentar descargar desde la URL actual
    await popup.waitForTimeout(500);
    
    if (!responseBuffer) {
      const url = popup.url();
      const response = await context.request.get(url, { timeout: stepTimeout });
      
      if (response.ok()) {
        responseBuffer = await response.body();
      } else {
        throw new Error(`No se pudo descargar el PDF: ${response.status()}`);
      }
    }

    validarPDFBuffer(responseBuffer);
    return responseBuffer;
  } finally {
    if (popup) {
      try {
        await popup.close();
      } catch (error) {
        console.warn('Error cerrando pestaña emergente:', error.message);
      }
    }
  }
}

/**
 * Captura un PDF manejando navegación o visor nativo
 * @param {Page} page - Página de Playwright
 * @param {string} href - URL del documento
 * @param {number} stepTimeout - Timeout en ms
 * @param {AbortSignal} signal - Signal para cancelación
 * @returns {Promise<Buffer>} Buffer del PDF capturado
 */
async function capturarEnMismaPagina(page, href, stepTimeout, signal) {
  if (signal?.aborted) throw new Error('Captura cancelada');

  let responseBuffer;
  
  // Interceptar respuestas PDF
  page.on('response', (response) => {
    const contentType = response.headers()['content-type'] || '';
    if (contentType.includes('application/pdf')) {
      response.body().then(buf => {
        responseBuffer = buf;
      }).catch(() => {});
    }
  });

  try {
    await page.goto(href, { waitUntil: 'domcontentloaded', timeout: stepTimeout });
    
    // Esperar un poco para asegurar que se cargó el contenido
    await page.waitForTimeout(500);
    
    if (!responseBuffer) {
      // Si es un visor nativo de Chromium, intentar obtener la URL actual
      const url = page.url();
      if (url.includes('blob:') || url.includes('chrome-extension:')) {
        throw new Error('No se pudo acceder al PDF en visor nativo (blob URL)');
      }
      
      responseBuffer = await page.evaluate(() => {
        const data = document.documentElement.outerHTML;
        return data;
      });
      
      if (typeof responseBuffer === 'string') {
        throw new Error('Se recibió HTML en lugar de PDF binario');
      }
    }

    validarPDFBuffer(responseBuffer);
    return responseBuffer;
  } finally {
    // Limpiar listeners
    page.removeAllListeners('response');
  }
}

/**
 * Descarga el PDF por HTTP con las cookies del navegador, sin mover la página.
 * @param {Page} page - Página de Playwright
 * @param {BrowserContext} context - Contexto del navegador
 * @param {string} href - URL del documento
 * @param {number} stepTimeout - Timeout en ms
 * @returns {Promise<Buffer>}
 */
async function capturarPorPeticion(page, context, href, stepTimeout) {
  const response = await context.request.get(new URL(href, page.url()).href, { timeout: stepTimeout });
  if (!response.ok()) throw new Error(`No se pudo descargar el PDF: ${response.status()}`);
  const buffer = await response.body();
  validarPDFBuffer(buffer);
  return buffer;
}

/**
 * Lee la tabla de pliegos de las licitaciones publicadas por plataformas agregadas
 * (columnas "Tipo de Pliego" y "Enlace al Pliego").
 * @param {Page} page
 * @returns {Promise<{nombre: string, href: string}[]>}
 */
async function enlacesPlataformaAgregada(page) {
  return page.locator('table[id*="TablaDetallePliegos"] tbody tr').evaluateAll(filas =>
    filas.flatMap((fila, index) => {
      const nombre = (fila.querySelector('td')?.textContent || '').trim() || `Pliego-${index}`;
      return [...fila.querySelectorAll('td a[href]:not([href^="#"])')]
        .map(enlace => ({ nombre, href: enlace.href }));
    }));
}

/**
 * Captura un PDF con manejo unificado de race conditions
 * Soporta: descarga directa, pestaña nueva, navegación/visor nativo
 * @param {Page} page - Página de Playwright
 * @param {BrowserContext} context - Contexto del navegador
 * @param {string} href - URL del documento
 * @param {string} nombreDocumento - Nombre descriptivo del documento
 * @param {Object} options - Opciones
 * @param {number} options.stepTimeout - Timeout en ms
 * @param {AbortSignal} options.signal - Signal para cancelación
 * @returns {Promise<Pliego>} Objeto con metadatos del PDF y su contenido
 */
async function capturarPliego(page, context, href, nombreDocumento, { stepTimeout = DEFAULT_STEP_TIMEOUT, signal } = {}) {
  if (signal?.aborted) throw new Error('Captura cancelada');
  if (!href || typeof href !== 'string') {
    throw new Error('URL del documento inválida');
  }
  if (!nombreDocumento || typeof nombreDocumento !== 'string') {
    throw new Error('Nombre de documento inválido');
  }

  let buffer = await capturarPorPeticion(page, context, href, stepTimeout).catch(() => undefined);

  try {
    // Si la petición directa no devuelve un PDF, probar con la navegación.
    // Registrar múltiples listeners simultáneamente usando Promise.race
    const estrategias = [];

    // 1. Intentar captura con descarga directa
    if (!buffer && page.context()) {
      estrategias.push(
        capturarDescargueDirecto(page, href, stepTimeout, signal)
          .then(buf => ({ buffer: buf, origen: 'descarga' }))
          .catch(err => ({ error: err, origen: 'descarga' }))
      );
    }

    // 2. Intentar captura en pestaña nueva
    if (!buffer) estrategias.push(
      capturarEnPestañaNueva(page, context, href, stepTimeout, signal)
        .then(buf => ({ buffer: buf, origen: 'pestana' }))
        .catch(err => ({ error: err, origen: 'pestana' }))
    );

    // 3. Intentar captura en la misma página (navegación/visor)
    if (!buffer) estrategias.push(
      capturarEnMismaPagina(page, href, stepTimeout, signal)
        .then(buf => ({ buffer: buf, origen: 'misma' }))
        .catch(err => ({ error: err, origen: 'misma' }))
    );

    // Ejecutar todas las estrategias en paralelo y usar la primera que funcione
    const resultados = await Promise.allSettled(estrategias);
    
    for (const resultado of resultados) {
      if (resultado.status === 'fulfilled') {
        const { buffer: buf, error } = resultado.value;
        if (buf && !error) {
          buffer = buf;
          break;
        }
      }
    }

    if (!buffer) {
      const errores = resultados
        .filter(r => r.status === 'fulfilled' && r.value.error)
        .map(r => r.value.error.message)
        .join('; ');
      throw new Error(`No se pudo capturar el PDF mediante ninguna estrategia: ${errores}`);
    }

    // Extraer texto del PDF
    validarPDFBuffer(buffer);
    let pdfData;
    try {
      pdfData = await pdfParse(buffer);
    } catch (error) {
      throw new Error(`No se pudo parsear el PDF: ${error.message}`);
    }

    const text = (pdfData.text || '').trim();
    const isScanned = esEscaneado(text);

    return {
      nombre: nombreDocumento,
      buffer,
      text,
      numpages: pdfData.numpages || 0,
      isScanned
    };
  } catch (error) {
    throw new Error(`Error capturando pliego "${nombreDocumento}" desde ${href}: ${error.message}`);
  }
}

/**
 * Lee los enlaces de las filas "Pliego" de la tabla de documentos del portal.
 * @param {Page} page
 * @returns {Promise<{nombre: string, href: string}[]>}
 */
async function enlacesTablaDocumentos(page) {
  // Buscar la tabla de documentos
  const tabla = await page.locator('table').filter({
    has: page.getByText(/documento|publicaci[ó]on/i)
  }).first();

  const tablaVisible = await tabla.isVisible().catch(() => false);
  if (!tablaVisible) {
    console.warn('No se encontró tabla de documentos en la página');
    return [];
  }

  // Extraer información de pliegos (filas donde el tipo de documento es "Pliego")
  return tabla.evaluate(() => {
    const filas = Array.from(document.querySelectorAll('tbody tr'));
    const result = [];

    filas.forEach((fila, index) => {
      const celdas = Array.from(fila.querySelectorAll('td'));
      if (celdas.length < 3) return; // Fila incompleta

      // Segunda celda contiene el tipo de documento
      const tipoDocumento = (celdas[1]?.textContent || '').trim().toLowerCase();
      
      if (!tipoDocumento.includes('pliego')) return; // No es un pliego

      // Tercera celda contiene los enlaces a documentos
      const enlacesCelda = celdas[2];
      const enlaces = Array.from(enlacesCelda?.querySelectorAll('a[href*="GetDocumentByIdServlet"][target="_blank"]') || []);

      enlaces.forEach((enlace, enlaceIndex) => {
        const href = enlace.getAttribute('href');
        const titulo = enlace.getAttribute('title') || `Pliego-${index}-${enlaceIndex}`;
        const alt = enlace.querySelector('img')?.getAttribute('alt') || 'documento';
        
        if (href && href.includes('GetDocumentByIdServlet')) {
          result.push({
            nombre: `${titulo} (${alt})`,
            href
          });
        }
      });
    });

    return result;
  });
}

/**
 * Extrae todos los PDFs de pliegos de una página de licitación
 * @param {Page} page - Página de Playwright cargada en la licitación
 * @param {BrowserContext} context - Contexto del navegador
 * @param {Object} options - Opciones
 * @param {number} options.stepTimeout - Timeout en ms
 * @param {AbortSignal} options.signal - Signal para cancelación
 * @returns {Promise<Pliego[]>} Array de pliegos capturados
 */
async function obtenerPliegos(page, context, { stepTimeout = DEFAULT_STEP_TIMEOUT, signal } = {}) {
  if (signal?.aborted) throw new Error('Extracción cancelada');

  let pliegos = await enlacesPlataformaAgregada(page);
  if (pliegos.length === 0) pliegos = await enlacesTablaDocumentos(page);

  if (pliegos.length === 0) {
    console.warn('No se encontraron pliegos en la página de detalle');
    return [];
  }

  console.log(`Se encontraron ${pliegos.length} pliego(s) para procesar`);

  // Procesar cada pliego
  const pliegosCapturados = [];
  for (const pliego of pliegos) {
    if (signal?.aborted) {
      throw new Error('Extracción cancelada por usuario');
    }

    try {
      const resultado = await capturarPliego(page, context, pliego.href, pliego.nombre, {
        stepTimeout,
        signal
      });
      pliegosCapturados.push(resultado);
      console.log(`✓ Pliego capturado: ${resultado.nombre} (${resultado.numpages} páginas, escaneado: ${resultado.isScanned})`);
    } catch (error) {
      console.error(`✗ Error capturando pliego "${pliego.nombre}":`, error.message);
      pliegosCapturados.push({
        nombre: pliego.nombre,
        buffer: null,
        text: '',
        numpages: 0,
        isScanned: false,
        error: error.message
      });
    }
  }

  return pliegosCapturados;
}

module.exports = {
  capturarPliego,
  obtenerPliegos,
  validarPDFBuffer,
  esEscaneado
};
