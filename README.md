# API de licitaciones

API Node.js, Express y Playwright organizada en modelo, servicio, controlador, vista JSON y rutas.
El navegador usa la URL pública de la Plataforma de Contratación del Sector Público;
cada petición inicia una sesión de navegador aislada.

## Instalación y ejecución

Requiere Node.js 20 o posterior.

```sh
npm install
npx playwright install chromium
npm start
```

Requiere Node.js 20.12 o posterior y `GEMINI_API_KEY`; sin la clave, el servidor
no arranca. Se puede definir en el entorno o en un archivo `.env` (no versionado).
`GEMINI_MODEL` es opcional (por defecto `gemini-3.5-flash-lite`).

En Linux pueden ser necesarias las dependencias del sistema indicadas por Playwright.
El navegador se muestra por defecto; para ocultarlo usa `HEADLESS=true npm start`.
El servicio configura un User-Agent de escritorio, reduce la exposición de
`navigator.webdriver` y realiza pausas breves entre acciones. Esto no garantiza
que el portal permita la consulta ni sustituye la autorización de acceso.
Por defecto escucha en el
puerto 3000 (`PORT` permite cambiarlo). `SCRAPE_TIMEOUT_MS` configura el tiempo
máximo por consulta, en milisegundos: por defecto 600000 y como mínimo 120000.
La cancelación del cliente o el vencimiento cierran el navegador.

```sh
curl 'http://localhost:3000/api/licitaciones/scrape'
curl 'http://localhost:3000/api/licitaciones/scrape?cpvs=48000000,72000000&fechaDesde=24-11-2026&fechaHasta=24-11-2026&importeHasta=70000,00'
```

Los filtros son opcionales; los valores del segundo ejemplo son los predeterminados.
También se admite repetir `cpvs`. Cada CPV debe tener ocho dígitos; las fechas
usan `DD-MM-AAAA` y el importe usa formato español. Los enlaces de detalle se
devuelven como URL absolutas.

La respuesta contiene `total`, `filtros` (`cpv`, fechas e `importeHasta` numérico)
y `licitaciones`. Cada licitación contiene `expediente`, `titulo`, `enlace`,
`tipoContrato`, `estado`, `importe`, `presentacion` y `organoContratacion`.
Además, Gemini analiza los pliegos de los primeros expedientes abiertos (se
omiten los resueltos, adjudicados y anulados; 4 por defecto, configurable con
`ANALISIS_MAX`) y les añade `cuantoPagan`,
`quePiden`, `baremos` y `cierre`. Si el análisis de un expediente falla, esos
campos son `null` y `errorAnalisis` / `errorEconomico` explican el motivo.
Los datos se procesan en memoria y se envían directamente al cliente, sin base de
datos, archivos JSON ni caché persistente.
Un resultado sin registros devuelve un array vacío; los errores
de validación devuelven HTTP 400, los errores del portal HTTP 502 y el vencimiento
HTTP 504. El servicio no devuelve resultados parciales si falla la paginación.
El scraper espera a que se complete la tabla y comprueba el total de registros
indicado por el portal antes de devolver los resultados.
Al completar cada consulta se muestran en la consola del servidor el número de
expedientes obtenidos y las páginas procesadas.

## Pruebas

```sh
npm test            # sin red externa, con Gemini simulado
npm run test:real   # llamada real a Gemini (usa .env y consume cuota)
```

Las pruebas incluyen un portal local simulado con actualizaciones AJAX y dos
páginas. La disponibilidad del portal y su HTML pueden cambiar; sus selectores
deben comprobarse contra el sitio real cuando este permita el acceso.
