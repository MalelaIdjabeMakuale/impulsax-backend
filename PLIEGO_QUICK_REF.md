# 🚀 PlieguoService - Quick Reference

## Instalación

Ya está instalado. Usa directamente:

```javascript
const { obtenerPliegos, capturarPliego } = require('./src/services/PlieguoService');
```

## API Mínimo

### Extraer todos los pliegos

```javascript
const pliegos = await obtenerPliegos(page, context, { 
  stepTimeout: 30000,
  signal: abortController?.signal 
});

// pliegos[0] = {
//   nombre: "Pliego PCAP",
//   buffer: Buffer (contenido PDF),
//   text: "Texto extraído...",
//   numpages: 5,
//   isScanned: false
// }
```

### Extraer un PDF específico

```javascript
const pliego = await capturarPliego(
  page, 
  context, 
  'https://contrataciondelestado.es/FileSystem/servlet/GetDocumentByIdServlet?...',
  'Pliego PCAP',
  { stepTimeout: 30000, signal }
);
```

## Casos de Uso

### Caso 1: Leer todos los pliegos de una licitación

```javascript
// 1. Navegar a la licitación
await page.goto('https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&...');

// 2. Extraer pliegos
const pliegos = await obtenerPliegos(page, context);

// 3. Procesar
for (const pliego of pliegos) {
  console.log(`${pliego.nombre}: ${pliego.text.substring(0, 100)}`);
  
  if (pliego.isScanned) {
    console.log('  → PDF escaneado (requiere OCR)');
    // Usar PliegoAiService.analizarPliego(pliego.buffer)
  } else {
    console.log('  → PDF con texto buscable');
  }
}
```

### Caso 2: Integración con ScraperService

```javascript
// En ScraperService.js
const { obtenerPliegos } = require('./PlieguoService');

for (const licitacion of licitaciones) {
  await page.goto(licitacion.enlace);
  const pliegos = await obtenerPliegos(page, context, { signal });
  licitacion.pliegos = pliegos;
  
  // Pasar a PliegoAiService
  for (const p of pliegos) {
    if (!p.error) {
      const analisis = await PliegoAiService.analizarPliego(p.buffer);
      // quePiden, importeSinIva, importeConIva
    }
  }
}
```

### Caso 3: Con AbortSignal para cancelación

```javascript
const controller = new AbortController();

// Cancelar después de 60 segundos
setTimeout(() => controller.abort(), 60000);

try {
  const pliegos = await obtenerPliegos(page, context, {
    stepTimeout: 30000,
    signal: controller.signal
  });
} catch (error) {
  if (error.message.includes('cancelada')) {
    console.log('Operación cancelada por usuario');
  }
}
```

## Validaciones Útiles

```javascript
const { validarPDFBuffer, esEscaneado } = require('./src/services/PlieguoService');

// Validar que un buffer es PDF válido
try {
  validarPDFBuffer(miBuffer);
  console.log('✓ PDF válido');
} catch (error) {
  console.log('✗ No es un PDF válido:', error.message);
}

// Detectar si es escaneado
if (esEscaneado(textoExtraido)) {
  console.log('PDF escaneado (< 100 caracteres de texto)');
} else {
  console.log('PDF con texto (> 100 caracteres)');
}
```

## Manejo de Errores

```javascript
const pliegos = await obtenerPliegos(page, context);

pliegos.forEach(pliego => {
  if (pliego.error) {
    console.error(`✗ ${pliego.nombre}: ${pliego.error}`);
    // El servicio continúa con otros pliegos
  } else {
    console.log(`✓ ${pliego.nombre} (${pliego.numpages} páginas)`);
  }
});
```

## Opciones de Configuración

```javascript
const pliegos = await obtenerPliegos(page, context, {
  // Timeout para cada operación (default: 30000)
  stepTimeout: 30000,
  
  // Signal para cancelación (opcional)
  signal: abortController.signal
});
```

## Tipos de Retorno

### Pliego
```typescript
{
  nombre: string;        // Nombre del documento
  buffer: Buffer;        // Contenido PDF
  text: string;          // Texto extraído
  numpages: number;      // Páginas
  isScanned: boolean;    // ¿Es escaneado?
  error?: string;        // Error si falla
}
```

## Ejemplos Rápidos

### Buscar texto en pliegos
```javascript
const pliegos = await obtenerPliegos(page, context);
for (const p of pliegos) {
  if (p.text.includes('criterios de adjudicación')) {
    console.log(`Encontrado en: ${p.nombre}`);
  }
}
```

### Descargar todos los pliegos a disco
```javascript
const fs = require('fs').promises;
const pliegos = await obtenerPliegos(page, context);

for (const p of pliegos) {
  if (!p.error) {
    await fs.writeFile(`./pliegos/${p.nombre}.pdf`, p.buffer);
  }
}
```

### Estadísticas de pliegos
```javascript
const pliegos = await obtenerPliegos(page, context);

const stats = {
  total: pliegos.length,
  conTexto: pliegos.filter(p => !p.isScanned && !p.error).length,
  escaneados: pliegos.filter(p => p.isScanned).length,
  conError: pliegos.filter(p => p.error).length,
  tamañoTotal: pliegos.reduce((s, p) => s + (p.buffer?.length || 0), 0)
};

console.log(`Total: ${stats.total}`);
console.log(`Con texto: ${stats.conTexto}`);
console.log(`Escaneados: ${stats.escaneados}`);
console.log(`Errores: ${stats.conError}`);
console.log(`Tamaño: ${(stats.tamañoTotal / 1024 / 1024).toFixed(2)} MB`);
```

## Logging

El servicio imprime automáticamente:

```
✓ Pliego capturado: Pliego PCAP (5 páginas, escaneado: false)
✗ Error capturando pliego "Anexo": Timeout esperando descarga
⚠️ No se encontró tabla de documentos en la página
📂 Se encontraron 3 pliego(s) para procesar
```

## Límites y Límites

| Parámetro | Valor |
|-----------|-------|
| Tamaño máximo PDF | 50 MB |
| Timeout por operación | 30 segundos |
| Tiempo máximo descarga | 30 segundos |
| Estrategias paralelas | 3 (descarga, pestaña, visor) |

## Troubleshooting

### "No se pudo capturar el PDF mediante ninguna estrategia"
- Verificar que la URL es válida
- Revisar que el servidor responde sin errores
- Confirmar que el PDF no está encriptado

### "El PDF excede el tamaño máximo"
- Cambiar `MAX_PDF_SIZE` en PlieguoService.js
- Valor por defecto: 50 MB

### "El buffer no es un PDF válido"
- Verificar que GetDocumentByIdServlet devuelve PDF
- Revisar autenticación (cookies)
- Comprobar token de sesión

## Tests

```bash
# Ejecutar todos los tests
npm test -- test/pliego.test.js test/pliego-visual.test.js

# Ejecutar test específico
npm test -- test/pliego.test.js

# Con output detallado
npm test -- test/pliego-visual.test.js 2>&1
```

---

**Documentación completa:** Ver [PLIEGO_SERVICE.md](./PLIEGO_SERVICE.md)
