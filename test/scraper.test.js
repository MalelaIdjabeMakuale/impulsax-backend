'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { parsearImporte, limpiarTexto, validarFiltros, crearLicitacion } = require('../src/models/LicitacionModel');
const JsonView = require('../src/views/JsonView');
const { ScraperService } = require('../src/services/ScraperService');
const { crearApp } = require('../src/app');
const { crearController } = require('../src/controllers/LicitacionController');
const express = require('express');

async function listen(handler) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

const fixture = `<!doctype html><html lang="es"><head><meta charset="utf-8"></head><body>
<label for="viewns_dynamic:form1:cpvMultiple:codigoCpv">Código CPV</label>
<div><input title="Código CPV" id="viewns_dynamic:form1:cpvMultiple:codigoCpv"></div>
<div><a href="#" id="viewns_dynamic:form1:cpvMultiplebuttonAnyadirMultiple"
  title="Búsqueda avanza: Abrirá una pantalla para la busqueda avanzada de Cpv"><span>Añadir</span></a></div>
<label for="comboCPVnoPrincipal">CPV Seleccionados</label>
<select id="comboCPVnoPrincipal" size="5" multiple></select>
<label for="viewns_dynamic:form1:textMinFecAnuncioMAQ2"><span title="Fecha publicación entre">Fecha publicación desde</span></label>
<input id="viewns_dynamic:form1:textMinFecAnuncioMAQ2" title="Publicación Plataforma">
<label for="viewns_dynamic:form1:textMaxFecAnuncioMAQ">hasta</label>
<input id="viewns_dynamic:form1:textMaxFecAnuncioMAQ" title="Publicación Plataforma">
<label for="viewns_dynamic:form1:textEstimado19MAQ">hasta</label>
<input id="viewns_dynamic:form1:textEstimado19MAQ" title="Introduzca importe máximo">
<button id="buscar">Buscar</button><div id="results"></div>
<script>
const selected = document.querySelector('#comboCPVnoPrincipal');
document.getElementById('viewns_dynamic:form1:cpvMultiplebuttonAnyadirMultiple').onclick = event => {
  event.preventDefault();
  const value = document.getElementById('viewns_dynamic:form1:cpvMultiple:codigoCpv').value;
  setTimeout(() => { selected.innerHTML += '<option value="' + value + '">' + value + '-Descripción CPV</option>'; }, 50);
};
document.querySelector('#buscar').onclick = () => {
  if (selected.children.length !== 2 ||
    document.getElementById('viewns_dynamic:form1:textMinFecAnuncioMAQ2').value !== '24-11-2026' ||
    document.getElementById('viewns_dynamic:form1:textMaxFecAnuncioMAQ').value !== '24-11-2026' ||
    document.getElementById('viewns_dynamic:form1:textEstimado19MAQ').value !== '70000,00') {
      document.querySelector('#results').textContent = 'Filtros incorrectos';
      return;
  }
  render(1);
};
function render(page) {
  document.querySelector('#results').innerHTML = '<table id="myTablaBusquedaCustom"><thead><tr><th>Expediente</th><th>Tipo de contrato</th><th>Estado</th><th>Importe</th>' +
    '<th>Presentación</th><th>Órgano de Contratación</th></tr></thead><tfoot><tr><td colspan="6">' +
    '<span>Página</span><span id="viewns_dynamic:form1:textfooterInfoNumPagMAQ">' + page + '</span><span>de</span>' +
    '<span id="viewns_dynamic:form1:textfooterInfoTotalPaginaMAQ">2</span>' +
    '<span id="viewns_dynamic:form1:textfooterTotalTotalMAQ">2</span>' +
    (page === 1 ? '<button id="next">Siguiente</button>' : '') + '</td></tr></tfoot><tbody><tr>' +
    '<td><a href="#">EXP-' + page + '</a><a href="/detalle/' + page + '"><img alt="Abre en pestaña nueva"></a>' +
    '<div>Título ' + page + '</div><span>Licitación electrónica</span></td>' +
    '<td>Servicios Consultoría</td><td>Publicada</td><td>35.050,00 €</td><td></td><td>Ministerio</td>' +
    '</tr></tbody></table>';
  if (page === 1) document.querySelector('#next').onclick = () => setTimeout(() => render(2), 50);
}
</script></body></html>`;

test('limpia texto y convierte importes españoles sin aceptar formatos ambiguos', () => {
  assert.equal(limpiarTexto(' EXP-1  Abre en pestaña nueva Licitación electrónica '), 'EXP-1');
  assert.equal(parsearImporte('35.050,00 €'), 35050);
  assert.equal(parsearImporte('70000,50'), 70000.5);
  for (const value of ['', '1,234.50', 'sin importe', '1.23']) {
    assert.throws(() => parsearImporte(value));
  }
});

test('valida filtros, fechas reales y CPV', () => {
  assert.deepEqual(validarFiltros({}).cpvs, ['48000000', '72000000']);
  assert.deepEqual(validarFiltros({ cpvs: '12345678,87654321' }).cpvs, ['12345678', '87654321']);
  for (const value of [
    { fechaDesde: '31-02-2026' }, { fechaDesde: '25-11-2026' },
    { cpvs: '123' }, { cpvs: '12345678,12345678' },
    { importeHasta: '-1' }, { importeHasta: 'foo' }, { foo: 'bar' }
  ]) assert.throws(() => validarFiltros(value));
});

test('construye el payload solicitado y valida los enlaces', () => {
  const licitacion = crearLicitacion({
    expediente: '33/2026 Abre en pestaña nueva',
    titulo: 'Título',
    enlace: 'https://example.com/detalle',
    tipoContrato: 'Servicios',
    estado: 'Evaluación',
    importe: '35.050,00 €',
    presentacion: '26/11/2026',
    organoContratacion: 'Organismo'
  });
  assert.deepEqual(JsonView.resultado(validarFiltros({}), [licitacion]), {
    total: 1,
    filtros: {
      cpv: ['48000000', '72000000'],
      fechaDesde: '24-11-2026',
      fechaHasta: '24-11-2026',
      importeHasta: 70000
    },
    licitaciones: [{
      expediente: '33/2026', titulo: 'Título',
      enlace: 'https://example.com/detalle', tipoContrato: 'Servicios',
      estado: 'Evaluación', importe: 35050, presentacion: '26/11/2026',
      organoContratacion: 'Organismo'
    }]
  });
  assert.throws(() => crearLicitacion({ ...licitacion, importe: '1,00', enlace: '/relativa' }));
  assert.throws(() => crearLicitacion({ ...licitacion, importe: '1,00', enlace: 'javascript:alert(1)' }));
});

test('navega el formulario, espera los CPV y extrae ambas páginas AJAX', async t => {
  let idioma;
  const site = await listen((req, res) => {
    idioma ??= req.headers['accept-language'];
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(fixture);
  });
  t.after(() => site.server.close());
  const service = new ScraperService({ url: site.url, headless: true, stepTimeout: 5000 });
  const result = await service.scrape(validarFiltros({}));
  assert.match(idioma, /^es-ES/);
  assert.equal(result.paginasProcesadas, 2);
  assert.deepEqual(result.licitaciones, [1, 2].map(n => ({
    expediente: `EXP-${n}`,
    titulo: `Título ${n}`,
    enlace: `${site.url}/detalle/${n}`,
    tipoContrato: 'Servicios Consultoría',
    estado: 'Publicada',
    importe: 35050,
    presentacion: '',
    organoContratacion: 'Ministerio'
  })));
});

test('espera a que se completen las filas tras cambiar de página', async t => {
  const site = await listen((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(fixture
      .replace('textfooterTotalTotalMAQ">2</span>', 'textfooterTotalTotalMAQ">4</span>')
      .replace(
        '  if (page === 1) document.querySelector',
        `  const body = document.querySelector('#myTablaBusquedaCustom tbody');
  const row = body.rows[0];
  if (page === 1) body.append(row.cloneNode(true));
  else {
    const cells = [...row.cells].slice(1);
    cells.forEach(cell => cell.remove());
    setTimeout(() => {
      cells.forEach(cell => row.append(cell));
      setTimeout(() => body.append(row.cloneNode(true)), 300);
    }, 300);
  }
  if (page === 1) document.querySelector`
      ));
  });
  t.after(() => site.server.close());
  const service = new ScraperService({ url: site.url, headless: true, stepTimeout: 5000 });
  const result = await service.scrape(validarFiltros({}));
  assert.equal(result.paginasProcesadas, 2);
  assert.deepEqual(result.licitaciones.map(item => item.expediente), ['EXP-1', 'EXP-1', 'EXP-2', 'EXP-2']);
});

test('analiza los pliegos de cada detalle sin detener el lote ante un fallo individual', async t => {
  const visitas = [];
  const site = await listen((req, res) => {
    if (req.url.startsWith('/detalle/')) visitas.push(req.url);
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(req.url.startsWith('/detalle/') ? '<h1>Detalle</h1>' : fixture);
  });
  t.after(() => site.server.close());
  t.mock.method(console, 'error', () => {});
  const capturas = [];
  const cuantoPagan = {
    importeSinIva: 35050, importeConIva: null, duracion: '12 meses', prorrogas: null, formaPago: null
  };
  const analisis = {
    cuantoPagan,
    quePiden: 'Mantenimiento de la aplicación de gestión.',
    baremos: [{ criterio: 'Oferta económica', puntos: '60 puntos', comoSeCalcula: 'Proporcional inversa' }],
    cierre: { fechaHoraExacta: '2026-12-15T14:00', dondeSePresenta: 'PLACSP' }
  };
  const controller = new AbortController();
  const service = new ScraperService({
    url: site.url,
    headless: true,
    stepTimeout: 5000,
    async obtenerPliegos(page, context, options) {
      assert.equal(typeof context.newPage, 'function');
      assert.equal(options.stepTimeout, 5000);
      assert.equal(options.signal, controller.signal);
      capturas.push(new URL(page.url()).pathname);
      return [{ nombre: page.url(), buffer: Buffer.from('%PDF') }];
    },
    pliegoAiService: {
      async analizar(pliegos, options) {
        assert.equal(options.signal, controller.signal);
        if (pliegos[0].nombre.endsWith('/1')) throw new Error('Gemini no disponible');
        return analisis;
      }
    }
  });
  const { licitaciones } = await service.scrape(validarFiltros({}), { signal: controller.signal });
  assert.deepEqual(visitas, ['/detalle/1', '/detalle/2']);
  assert.deepEqual(capturas, ['/detalle/1', '/detalle/2']);
  const extraido = ({ cuantoPagan, quePiden, baremos, cierre, errorEconomico, errorAnalisis }) =>
    ({ cuantoPagan, quePiden, baremos, cierre, errorEconomico, errorAnalisis });
  assert.deepEqual(licitaciones.map(extraido), [
    {
      cuantoPagan: null, quePiden: null, baremos: null, cierre: null,
      errorEconomico: 'Gemini no disponible', errorAnalisis: 'Gemini no disponible'
    },
    { ...analisis, errorEconomico: null, errorAnalisis: null }
  ]);
});

test('marca error si ningún pliego se descarga y propaga la cancelación', async t => {
  t.mock.method(console, 'error', () => {});
  const page = { async goto() {} };
  const pliegoAiService = { async analizar() { assert.fail('No debe llamar a Gemini'); } };
  const fallido = new ScraperService({
    headless: true,
    pliegoAiService,
    obtenerPliegos: async () => [{ nombre: 'PCAP', buffer: null, error: 'timeout' }]
  });
  const licitaciones = [{ expediente: 'EXP-1' }];
  await fallido.analizarLicitaciones(licitaciones, page, {});
  assert.equal(licitaciones[0].cuantoPagan, null);
  assert.match(licitaciones[0].errorEconomico, /ningún pliego.*timeout/);

  const vacio = new ScraperService({ headless: true, pliegoAiService, obtenerPliegos: async () => [] });
  const sinPliegos = [{ expediente: 'EXP-2' }];
  await vacio.analizarLicitaciones(sinPliegos, page, {});
  assert.match(sinPliegos[0].errorAnalisis, /No se encontraron pliegos/);

  const controller = new AbortController();
  let capturas = 0;
  const cancelado = new ScraperService({
    headless: true,
    pliegoAiService,
    async obtenerPliegos() {
      capturas++;
      controller.abort();
      throw new Error('Extracción cancelada');
    }
  });
  await assert.rejects(
    cancelado.analizarLicitaciones([{}, {}], page, {}, controller.signal),
    /Consulta cancelada/
  );
  assert.equal(capturas, 1);
});

test('analiza solo los primeros expedientes abiertos', async () => {
  const visitas = [];
  const service = new ScraperService({
    headless: true,
    maxAnalisis: 2,
    obtenerPliegos: async () => [{ nombre: 'PCAP', buffer: Buffer.from('%PDF') }],
    pliegoAiService: { async analizar() { return {}; } }
  });
  const licitaciones = ['Resuelta', 'Publicada', 'Adjudicada', 'Anulada', 'Evaluación', 'Publicada']
    .map((estado, indice) => ({ estado, enlace: String(indice) }));
  await service.analizarLicitaciones(licitaciones, { async goto(url) { visitas.push(url); } }, {});
  assert.deepEqual(visitas, ['1', '4']);
  assert.equal('errorAnalisis' in licitaciones[0], false);
  assert.equal('errorAnalisis' in licitaciones[5], false);
});

test('describe la página recibida si no encuentra el acceso al formulario', async t => {
  const site = await listen((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end('<html lang="en"><head><title>Portal</title></head><body>Service unavailable</body></html>');
  });
  t.after(() => site.server.close());
  const service = new ScraperService({ url: site.url, headless: true, stepTimeout: 1000 });
  await assert.rejects(service.scrape(validarFiltros({})),
    /acceso al formulario.*Portal.*"en".*Service unavailable/);
});

test('devuelve una lista vacía cuando el portal indica que no hay resultados', async t => {
  const site = await listen((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(fixture.replace('  render(1);', "  document.querySelector('#results').textContent = 'No se han encontrado resultados';"));
  });
  t.after(() => site.server.close());
  const service = new ScraperService({ url: site.url, headless: true, stepTimeout: 3000 });
  assert.deepEqual(await service.scrape(validarFiltros({})), { licitaciones: [], paginasProcesadas: 0 });
});

test('no devuelve resultados parciales si falta la siguiente página', async t => {
  const site = await listen((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(fixture.replace('<button id="next">Siguiente</button>', ''));
  });
  t.after(() => site.server.close());
  const service = new ScraperService({ url: site.url, headless: true, stepTimeout: 3000 });
  await assert.rejects(service.scrape(validarFiltros({})), /Siguiente no está disponible/);
});

test('no devuelve resultados cuando una fila no termina de cargarse', async t => {
  const site = await listen((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(fixture.replace(
      "'<td>Servicios Consultoría</td><td>Publicada</td><td>35.050,00 €</td><td></td><td>Ministerio</td>'",
      "(page === 2 ? '<td>Servicios Consultoría</td>' : '<td>Servicios Consultoría</td><td>Publicada</td><td>35.050,00 €</td><td></td><td>Ministerio</td>')"
    ));
  });
  t.after(() => site.server.close());
  const service = new ScraperService({ url: site.url, headless: true, stepTimeout: 1000 });
  await assert.rejects(service.scrape(validarFiltros({})),
    /página 2 no completó la carga de al menos 1 filas/);
});

test('la API devuelve metadatos y rechaza parámetros inválidos', async t => {
  let llamadas = 0;
  const log = t.mock.method(console, 'log', () => {});
  const app = crearApp({ service: { async scrape() {
    llamadas++;
    return { licitaciones: [], paginasProcesadas: 0 };
  } } });
  const site = await listen(app);
  t.after(() => site.server.close());
  let response = await fetch(`${site.url}/api/licitaciones/scrape?cpvs=bad`);
  assert.equal(response.status, 400);
  assert.equal(llamadas, 0);
  response = await fetch(`${site.url}/api/licitaciones/scrape`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    total: 0,
    filtros: {
      cpv: ['48000000', '72000000'],
      fechaDesde: '24-11-2026',
      fechaHasta: '24-11-2026',
      importeHasta: 70000
    },
    licitaciones: []
  });
  assert.equal(llamadas, 1);
  assert.equal(log.mock.calls[0].arguments[0], 'Consulta completada: 0 expedientes en 0 páginas.');
});

test('el controlador devuelve 504 y cancela el servicio al vencer el plazo', async t => {
  let signal;
  const app = express();
  app.get('/', crearController({ scrape(filters, options) {
    signal = options.signal;
    return new Promise(() => {});
  } }, 30));
  const site = await listen(app);
  t.after(() => site.server.close());
  const response = await fetch(site.url);
  assert.equal(response.status, 504);
  assert.equal(signal.aborted, true);
});
