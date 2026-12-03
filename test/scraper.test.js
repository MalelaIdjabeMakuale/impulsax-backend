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
    '<div>Descripción ' + page + '</div><span>Licitación electrónica</span></td>' +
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
    descripcion: 'Descripción',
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
      expediente: '33/2026', descripcion: 'Descripción',
      enlace: 'https://example.com/detalle', tipoContrato: 'Servicios',
      estado: 'Evaluación', importe: 35050, presentacion: '26/11/2026',
      organoContratacion: 'Organismo'
    }]
  });
  assert.throws(() => crearLicitacion({ ...licitacion, importe: '1,00', enlace: '/relativa' }));
  assert.throws(() => crearLicitacion({ ...licitacion, importe: '1,00', enlace: 'javascript:alert(1)' }));
});

test('navega el formulario, espera los CPV y extrae ambas páginas AJAX', async t => {
  const site = await listen((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(fixture);
  });
  t.after(() => site.server.close());
  const service = new ScraperService({ url: site.url, headless: true, stepTimeout: 5000 });
  const result = await service.scrape(validarFiltros({}));
  assert.equal(result.paginasProcesadas, 2);
  assert.deepEqual(result.licitaciones, [1, 2].map(n => ({
    expediente: `EXP-${n}`,
    descripcion: `Descripción ${n}`,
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
