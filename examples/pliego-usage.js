'use strict';

/**
 * Ejemplo de uso del PlieguoService
 * Este script demuestra cómo extraer y procesar PDFs de pliegos
 * desde una licitación en contrataciondelestado.es
 */

const { chromium } = require('playwright');
const { obtenerPliegos } = require('../src/services/PlieguoService');

const HEADLESS = true;
const STEP_TIMEOUT = 30000;

/**
 * Ejemplo: Extraer pliegos de una licitación específica
 * Reemplaza la URL con una licitación real
 */
async function ejemploExtraerPliegos() {
  const browser = await chromium.launch({
    headless: HEADLESS,
    args: ['--disable-blink-features=AutomationControlled']
  });

  const context = await browser.newContext();
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });

  const page = await context.newPage();
  page.setDefaultTimeout(STEP_TIMEOUT);
  page.setDefaultNavigationTimeout(STEP_TIMEOUT);

  try {
    // URL de una licitación real (ejemplo)
    // Reemplaza esta URL con una licitación válida
    const urlLicitacion = 'https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=OBl0NRQx0YEmMOlAXxDEjw%3D%3D';

    console.log(`📄 Accediendo a: ${urlLicitacion}`);
    await page.goto(urlLicitacion, { waitUntil: 'domcontentloaded', timeout: STEP_TIMEOUT });

    // Verificar que se cargó correctamente
    const title = await page.title();
    console.log(`✓ Página cargada: ${title}`);

    // Extraer información de la licitación
    const infoLicitacion = await page.evaluate(() => {
      const elementoTitulo = document.querySelector('h1, h2, [class*="titulo"]');
      return {
        titulo: elementoTitulo?.textContent?.trim() || 'Título no encontrado',
        url: document.location.href
      };
    });

    console.log(`\n📋 Licitación: ${infoLicitacion.titulo}`);
    console.log(`🔗 URL: ${infoLicitacion.url}`);

    // Obtener todos los pliegos disponibles
    console.log('\n📂 Extrayendo pliegos...');
    const pliegos = await obtenerPliegos(page, context, { 
      stepTimeout: STEP_TIMEOUT,
      signal: undefined // Puedes pasar un AbortSignal aquí
    });

    if (pliegos.length === 0) {
      console.log('⚠️ No se encontraron pliegos en esta licitación');
      return;
    }

    console.log(`\n✓ Se encontraron ${pliegos.length} pliego(s):`);
    console.log('='.repeat(80));

    pliegos.forEach((pliego, index) => {
      console.log(`\n${index + 1}. ${pliego.nombre}`);
      
      if (pliego.error) {
        console.log(`   ✗ Error: ${pliego.error}`);
        return;
      }

      console.log(`   ✓ Tamaño: ${(pliego.buffer.length / 1024).toFixed(2)} KB`);
      console.log(`   ✓ Páginas: ${pliego.numpages}`);
      console.log(`   ✓ Tipo: ${pliego.isScanned ? '🖼️ Escaneado' : '📝 Texto buscable'}`);
      
      if (pliego.text && pliego.text.length > 0) {
        const preview = pliego.text.substring(0, 150).replace(/\n/g, ' ');
        console.log(`   📄 Preview: "${preview}..."`);
      }
    });

    console.log('\n' + '='.repeat(80));

    // Estadísticas finales
    const totalBytes = pliegos.reduce((sum, p) => sum + (p.buffer?.length || 0), 0);
    const escaneados = pliegos.filter(p => p.isScanned).length;
    const conTexto = pliegos.filter(p => !p.isScanned && !p.error).length;
    const conError = pliegos.filter(p => p.error).length;

    console.log(`\n📊 Resumen:`);
    console.log(`   Total de pliegos: ${pliegos.length}`);
    console.log(`   - Con texto buscable: ${conTexto}`);
    console.log(`   - Escaneados (sin OCR): ${escaneados}`);
    console.log(`   - Con error: ${conError}`);
    console.log(`   Tamaño total: ${(totalBytes / 1024 / 1024).toFixed(2)} MB`);

  } catch (error) {
    console.error('❌ Error:', error.message);
    if (error.stack) console.error(error.stack);
  } finally {
    await page.close();
    await context.close();
    await browser.close();
  }
}

/**
 * Ejemplo: Integración con el flujo de scraping existente
 * Este ejemplo muestra cómo usar PlieguoService dentro de ScraperService
 */
async function ejemploIntegracionConScraper() {
  const { ScraperService } = require('../src/services/ScraperService');

  // Este es un pseudocódigo de cómo integrar en ScraperService
  console.log(`\n${'='.repeat(80)}`);
  console.log('💡 Ejemplo de integración con ScraperService:');
  console.log(`${'='.repeat(80)}\n`);

  const codigoIntegracion = `
// En ScraperService.js, después de extraer las licitaciones:
const { obtenerPliegos } = require('./PlieguoService');

// Para cada licitación obtenida:
for (const licitacion of licitaciones) {
  try {
    // Navegar al detalle de la licitación
    await page.goto(licitacion.enlace, { 
      waitUntil: 'domcontentloaded', 
      timeout: STEP_TIMEOUT 
    });

    // Extraer los pliegos
    const pliegos = await obtenerPliegos(page, context, {
      stepTimeout: STEP_TIMEOUT,
      signal: signal  // Propagar el AbortSignal
    });

    // Procesar pliegos con PliegoAiService (para extracción con Gemini)
    for (const pliego of pliegos) {
      if (pliego.buffer && !pliego.error) {
        const analisisIA = await PliegoAiService.analizarPliego(pliego);
        // Guardar quePiden, importeSinIva, importeConIva, etc.
      }
    }

    // Guardar información en BD
    licitacion.pliegos = pliegos;
  } catch (error) {
    console.error('Error extrayendo pliegos de', licitacion.expediente, error);
  }
}
`;

  console.log(codigoIntegracion);
}

// Ejecutar ejemplos
(async () => {
  console.log('🚀 PlieguoService - Ejemplos de uso');
  console.log('='.repeat(80));
  console.log('');
  
  // Descomenta la siguiente línea para ejecutar el ejemplo con una URL real
  // await ejemploExtraerPliegos();
  
  console.log('⏭️  Ejemplo de integración:');
  await ejemploIntegracionConScraper();
  
  console.log('\n✅ Ejemplos completados');
  console.log('\n📝 Notas:');
  console.log('  1. Para usar con URLs reales, descomenta "await ejemploExtraerPliegos()"');
  console.log('  2. Asegúrate de tener una conexión a internet para acceder a contrataciondelestado.es');
  console.log('  3. El servicio maneja automáticamente:');
  console.log('     - Descargas directas de PDFs');
  console.log('     - Apertura en pestañas nuevas');
  console.log('     - Visores PDF nativos');
  console.log('  4. Detecta automáticamente si un PDF es escaneado (sin OCR)');
  console.log('  5. Propaga AbortSignal para cancelación de operaciones');
})();
