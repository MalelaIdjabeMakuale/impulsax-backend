# PlieguoService - Extractor de PDFs de Licitaciones

## Descripción

`PlieguoService` es un módulo especializado en extraer y procesar PDFs de pliegos desde licitaciones en la **Plataforma de Contratación del Sector Público** (`contrataciondelestado.es`).

Maneja de forma robusta y automática los distintos comportamientos al hacer clic en enlaces de documentos:
- 📥 **Descargas directas** (`Content-Disposition: attachment`)
- 🔗 **Apertura en pestaña nueva** (`target="_blank"`)
- 👁️ **Navegación a visores PDF nativos** (Chromium embedded viewer, blob URLs)

## Características

✅ **Race Condition Safe**: Implementa `Promise.race()` / `Promise.allSettled()` para capturar PDFs sin condiciones de carrera.

✅ **Extracción de Texto**: Utiliza `pdf-parse` para extraer texto del PDF y lo almacena en un objeto tipado.

✅ **Detección de Escaneados**: Identifica automáticamente si un PDF es escaneado (sin OCR) mediante análisis de texto.

✅ **Buffer + Metadatos**: Conserva el Buffer completo del PDF para análisis multimodal con IA (Gemini).

✅ **Gestión de Memoria**: Limpia archivos temporales y listeners en bloques `finally`.

✅ **AbortSignal**: Propaga `AbortSignal` para cancelación de operaciones.

✅ **Manejo de Timeouts**: Configurable en cada operación.

✅ **JSDoc Tipado**: Código completamente documentado con tipos.

## Instalación

El módulo usa dependencias ya presentes en el proyecto:

```json
{
  "dependencies": {
    "playwright": "^1.57.0",
    "pdf-parse": "^2.4.5"
  }
}
```

## Uso Básico

### Extraer todos los pliegos de una licitación

```javascript
const { chromium } = require('playwright');
const { obtenerPliegos } = require('./src/services/PlieguoService');

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
const page = await context.newPage();

await page.goto('https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&...');

const pliegos = await obtenerPliegos(page, context, {
  stepTimeout: 30000,
  signal: abortController.signal  // Opcional
});

pliegos.forEach(pliego => {
  console.log(`${pliego.nombre}:`);
  console.log(`  - Tamaño: ${pliego.buffer.length} bytes`);
  console.log(`  - Páginas: ${pliego.numpages}`);
  console.log(`  - Escaneado: ${pliego.isScanned}`);
  console.log(`  - Texto: ${pliego.text.substring(0, 100)}...`);
});

await page.close();
await context.close();
await browser.close();
```

### Capturar un PDF individual

```javascript
const { capturarPliego } = require('./src/services/PlieguoService');

const pliego = await capturarPliego(
  page,
  context,
  'https://contrataciondelestado.es/FileSystem/servlet/GetDocumentByIdServlet?...',
  'Pliego PCAP',
  { stepTimeout: 30000, signal: undefined }
);

// Usar el buffer con un servicio de IA
const analisis = await PliegoAiService.analizar(pliego.buffer);
```

## API Reference

### `obtenerPliegos(page, context, options)`

Extrae todos los pliegos (PDFs) de una página de detalle de licitación.

**Parámetros:**
- `page` (Page): Página de Playwright cargada en la licitación
- `context` (BrowserContext): Contexto del navegador
- `options` (Object):
  - `stepTimeout` (number, default: 30000): Timeout en ms para cada operación
  - `signal` (AbortSignal, optional): Para cancelación de operaciones

**Retorna:**
```javascript
Promise<Pliego[]>
```

**Pliego (tipo):**
```javascript
{
  nombre: string,           // Nombre/descripción del documento
  buffer: Buffer,          // Contenido binario del PDF
  text: string,            // Texto extraído del PDF
  numpages: number,        // Número de páginas
  isScanned: boolean,      // true si es escaneado (sin OCR)
  error?: string           // Error si falla la captura
}
```

### `capturarPliego(page, context, href, nombreDocumento, options)`

Captura un PDF individual desde un enlace específico.

**Parámetros:**
- `page` (Page): Página de Playwright
- `context` (BrowserContext): Contexto del navegador
- `href` (string): URL del documento
- `nombreDocumento` (string): Nombre descriptivo del documento
- `options` (Object):
  - `stepTimeout` (number, default: 30000): Timeout en ms
  - `signal` (AbortSignal, optional): Para cancelación

**Retorna:**
```javascript
Promise<Pliego>
```

### `validarPDFBuffer(buffer)`

Valida que un buffer sea un PDF válido.

**Parámetros:**
- `buffer` (Buffer): Buffer a validar

**Lanza:**
- `Error` si el buffer no es válido, está vacío, o excede el tamaño máximo (50 MB)

### `esEscaneado(text)`

Detecta si un PDF es escaneado basándose en la cantidad de texto extraído.

**Parámetros:**
- `text` (string): Texto extraído del PDF

**Retorna:**
```javascript
boolean  // true si es escaneado (< 100 caracteres de texto)
```

## Integración con ScraperService

Para integrar PlieguoService en el flujo de scraping existente:

```javascript
// En src/services/ScraperService.js
const { obtenerPliegos } = require('./PlieguoService');

// Dentro del bucle de procesamiento de licitaciones:
for (const licitacion of licitaciones) {
  try {
    await page.goto(licitacion.enlace, { waitUntil: 'domcontentloaded' });
    
    const pliegos = await obtenerPliegos(page, context, {
      stepTimeout: this.stepTimeout,
      signal: signal  // Propagar AbortSignal
    });

    // Procesar con PliegoAiService
    for (const pliego of pliegos) {
      if (pliego.buffer && !pliego.error) {
        const resultado = await PliegoAiService.analizarPliego(pliego);
        // quePiden, importeSinIva, importeConIva, etc.
      }
    }

    licitacion.pliegos = pliegos;
  } catch (error) {
    console.error(`Error en licitación ${licitacion.expediente}:`, error.message);
  }
}
```

## Manejo de Race Conditions

El módulo implementa una estrategia de captura paralela con `Promise.allSettled()`:

```javascript
// Registra tres listeners simultáneamente:
// 1. Descarga directa (page.context().waitForEvent('download'))
// 2. Pestaña nueva (context.waitForEvent('page'))
// 3. Misma página/visor (page.goto + response interception)

// La primera estrategia exitosa gana
const estrategias = [
  capturarDescargueDirecto(...),
  capturarEnPestañaNueva(...),
  capturarEnMismaPagina(...)
];

const resultados = await Promise.allSettled(estrategias);
// Usa el primer resultado exitoso
```

## Gestión de Memoria

- 🗑️ Archivos temporales de descarga se eliminan automáticamente en `finally`
- 🔊 Listeners se eliminan después de cada operación
- ⏱️ Timeouts configurables evitan bloqueos indefinidos
- 🛑 AbortSignal permite cancelación de operaciones en curso

## Ejemplo Completo

Ver [examples/pliego-usage.js](../examples/pliego-usage.js) para un ejemplo completo.

```bash
node examples/pliego-usage.js
```

## Logging

El módulo imprime información de progreso:

```
✓ Pliego capturado: Pliego PCAP (5 páginas, escaneado: false)
✗ Error capturando pliego "Anexo": Timeout esperando descarga
```

Usa estándares de logging:
- ✓ Éxito
- ✗ Error
- ⚠️ Advertencia
- 📂 Información general

## Consideraciones de Rendimiento

- **Timeouts**: Por defecto 30 segundos por operación
- **Parallelismo**: Las tres estrategias de captura se ejecutan en paralelo
- **Tamaño máximo**: 50 MB por PDF
- **Extracción de texto**: pdf-parse es rápido para PDFs normales (< 1s)

## Errores Comunes

### "No se pudo capturar el PDF mediante ninguna estrategia"
Significa que ninguno de los tres métodos funcionó. Revisa:
- La URL del PDF es válida
- El servidor responde sin errores 4xx/5xx
- El PDF no está protegido/encriptado

### "El PDF excede el tamaño máximo"
El PDF es mayor a 50 MB. Ajusta `MAX_PDF_SIZE` en [PlieguoService.js](../src/services/PlieguoService.js:15)

### "El buffer no es un PDF válido"
El servidor respondió con contenido no-PDF. Verifica que:
- El enlace es correcto
- El portal no redirige a una página de error
- No hay token de sesión expirado

## Testing

Ejecuta los tests del servicio:

```bash
npm test -- test/pliego.test.js
```

Incluye:
- ✅ Validación de PDFs
- ✅ Detección de escaneados
- ✅ Captura de descargas
- ✅ Extracción de múltiples pliegos
- ✅ Manejo de AbortSignal
- ✅ Ciclo completo de integración

## Licencia

Mismo que el proyecto principal.
