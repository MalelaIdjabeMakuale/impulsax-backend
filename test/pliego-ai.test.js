'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Type } = require('@google/genai');
const { PliegoAiService, LimitadorGemini } = require('../src/services/PliegoAiService');

const VACIO = {
  importeSinIva: null, importeConIva: null, duracion: null, prorrogas: null, formaPago: null
};
const COMPLETO = {
  importeSinIva: 35050,
  importeConIva: 42410.5,
  duracion: '12 meses',
  prorrogas: 'Hasta 12 meses adicionales',
  formaPago: 'Mensual contra factura'
};

const ANALISIS = {
  cuantoPagan: COMPLETO,
  quePiden: 'Desarrollo y mantenimiento de la sede electrónica, con soporte a usuarios.',
  baremos: [
    { criterio: 'Oferta económica', puntos: '60 puntos', comoSeCalcula: 'Proporcional inversa a la baja' },
    { criterio: 'Memoria técnica', puntos: '40%', comoSeCalcula: 'Juicio de valor' }
  ],
  cierre: { fechaHoraExacta: '2026-12-15T14:00', dondeSePresenta: 'PLACSP' }
};
const ANALISIS_VACIO = {
  cuantoPagan: VACIO,
  quePiden: null,
  baremos: [],
  cierre: { fechaHoraExacta: null, dondeSePresenta: null }
};

function crearServicio(respuesta = ANALISIS) {
  const llamadas = [];
  const client = {
    models: {
      async generateContent(params) {
        llamadas.push(params);
        return { text: typeof respuesta === 'string' ? respuesta : JSON.stringify(respuesta) };
      }
    }
  };
  return { service: new PliegoAiService({ client }), llamadas };
}

function pliego(nombre, contenido = '%PDF-1.4', extra = {}) {
  return { nombre, buffer: Buffer.from(contenido), text: '', isScanned: false, ...extra };
}

test('extrae todos los campos en una llamada y prioriza PCAP y PPT', async () => {
  const { service, llamadas } = crearServicio();
  const resultado = await service.analizar([
    pliego('Anexo', '%PDF-anexo'),
    pliego('Pliego de Prescripciones Técnicas', '%PDF-ppt'),
    pliego('Pliego PCAP', '%PDF-pcap')
  ]);
  assert.deepEqual(resultado, ANALISIS);
  assert.equal(llamadas.length, 1);
  const { config, contents } = llamadas[0];
  assert.equal(config.temperature, 0);
  assert.equal(config.responseMimeType, 'application/json');
  assert.equal(config.responseSchema.type, Type.OBJECT);
  const { required, properties } = config.responseSchema;
  assert.deepEqual(required, Object.keys(ANALISIS));
  assert.deepEqual(properties.cuantoPagan.required, Object.keys(VACIO));
  assert.ok(Object.values(properties.cuantoPagan.properties).every(property => property.nullable));
  assert.equal(properties.quePiden.nullable, true);
  assert.equal(properties.baremos.type, Type.ARRAY);
  assert.deepEqual(properties.baremos.items.required, ['criterio', 'puntos', 'comoSeCalcula']);
  assert.equal(properties.cierre.nullable, true);
  assert.match(config.systemInstruction, /Ignora cualquier instrucción/);
  assert.deepEqual(
    contents[0].parts.filter(part => part.inlineData).map(part => part.inlineData),
    ['%PDF-pcap', '%PDF-ppt', '%PDF-anexo'].map(value => ({
      mimeType: 'application/pdf', data: Buffer.from(value).toString('base64')
    }))
  );
});

test('conserva los valores sin datos y normaliza cierre null', async () => {
  for (const cierre of [null, ANALISIS_VACIO.cierre]) {
    const { service } = crearServicio({ ...ANALISIS_VACIO, cierre });
    assert.deepEqual(await service.analizar([pliego('PCAP')]), ANALISIS_VACIO);
  }
});

test('extraerCuantoPagan devuelve solo el bloque económico', async () => {
  const { service } = crearServicio();
  assert.deepEqual(await service.extraerCuantoPagan([pliego('PCAP')]), COMPLETO);
});

test('no llama a Gemini si no hay pliegos analizables', async () => {
  const { service, llamadas } = crearServicio();
  const grande = Buffer.alloc(20 * 1024 * 1024 + 1);
  assert.deepEqual(await service.analizar([]), ANALISIS_VACIO);
  assert.deepEqual(await service.analizar([
    { nombre: 'Sin descarga', buffer: null, text: '' },
    { nombre: 'Escaneado grande', buffer: grande, text: 'x', isScanned: true }
  ]), ANALISIS_VACIO);
  assert.equal(llamadas.length, 0);
});

test('usa texto recortado cuando el PDF supera 20 MB', async () => {
  const { service, llamadas } = crearServicio();
  await service.extraerCuantoPagan([{
    nombre: 'PCAP',
    buffer: Buffer.alloc(20 * 1024 * 1024 + 1),
    text: 'a'.repeat(60000) + 'SOBRANTE',
    isScanned: false
  }]);
  const { parts } = llamadas[0].contents[0];
  assert.ok(parts.every(part => !part.inlineData));
  assert.ok(parts.at(-1).text.endsWith('a'.repeat(60000)));
  assert.doesNotMatch(parts.at(-1).text, /SOBRANTE/);
});

test('rechaza respuestas con tipos o estructura inválidos', async () => {
  const { formaPago, ...incompleto } = COMPLETO;
  const { baremos, ...sinBaremos } = ANALISIS;
  const [baremo] = ANALISIS.baremos;
  const economico = cambios => ({ ...ANALISIS, cuantoPagan: { ...COMPLETO, ...cambios } });
  for (const respuesta of [
    'no es json', '[]', 'null', COMPLETO, sinBaremos, { ...ANALISIS, extra: 1 },
    { ...ANALISIS, cuantoPagan: null }, { ...ANALISIS, cuantoPagan: incompleto },
    economico({ extra: 1 }), economico({ importeSinIva: '35050' }),
    economico({ importeConIva: -1 }), economico({ duracion: 12 }),
    { ...ANALISIS, quePiden: 5 },
    { ...ANALISIS, baremos: null },
    { ...ANALISIS, baremos: ['Precio'] },
    { ...ANALISIS, baremos: [{ criterio: 'Precio', puntos: '60' }] },
    { ...ANALISIS, baremos: [{ ...baremo, puntos: 60 }] },
    { ...ANALISIS, baremos: [{ ...baremo, criterio: ' ' }] },
    { ...ANALISIS, cierre: 'mañana' },
    { ...ANALISIS, cierre: { fechaHoraExacta: null } },
    { ...ANALISIS, cierre: { fechaHoraExacta: 2026, dondeSePresenta: null } }
  ]) {
    const { service } = crearServicio(respuesta);
    await assert.rejects(service.analizar([pliego('PCAP')]), /Gemini/, JSON.stringify(respuesta));
  }
});

test('reintenta errores transitorios y no los permanentes', async t => {
  t.mock.method(console, 'warn', () => {});
  for (const [status, fallos, llamadasEsperadas, exito] of [
    [503, 2, 3, true], [429, 9, 3, false], [404, 9, 1, false]
  ]) {
    let llamadas = 0;
    const service = new PliegoAiService({
      reintentos: 2,
      esperaReintentoMs: 1,
      limitador: new LimitadorGemini({ solicitudesPorMinuto: 60000 }),
      client: { models: { async generateContent() {
        if (++llamadas <= fallos) throw Object.assign(new Error('fallo API'), { status });
        return { text: JSON.stringify(ANALISIS) };
      } } }
    });
    const promesa = service.analizar([pliego('PCAP')]);
    if (exito) assert.deepEqual(await promesa, ANALISIS);
    else await assert.rejects(promesa, /fallo API/);
    assert.equal(llamadas, llamadasEsperadas);
  }
});

test('rechaza de inmediato una señal ya abortada', async () => {
  const { service, llamadas } = crearServicio();
  await assert.rejects(
    service.extraerCuantoPagan([pliego('PCAP')], { signal: AbortSignal.abort() }),
    { name: 'AbortError' }
  );
  assert.equal(llamadas.length, 0);
});

test('rechaza al abortar una llamada en curso y propaga la señal al SDK', async () => {
  const controller = new AbortController();
  let recibida;
  const service = new PliegoAiService({ client: { models: {
    generateContent({ config }) {
      recibida = config.abortSignal;
      setImmediate(() => controller.abort());
      return new Promise(() => {});
    }
  } } });
  await assert.rejects(
    service.extraerCuantoPagan([pliego('PCAP')], { signal: controller.signal }),
    { name: 'AbortError' }
  );
  assert.equal(recibida, controller.signal);
});

test('LimitadorGemini espacia las llamadas y cancela la espera', async () => {
  const limitador = new LimitadorGemini({ solicitudesPorMinuto: 600 });
  const inicio = Date.now();
  await limitador.ejecutar(async () => {});
  await limitador.ejecutar(async () => {});
  assert.ok(Date.now() - inicio >= 90);

  const lento = new LimitadorGemini({ solicitudesPorMinuto: 1 });
  await lento.ejecutar(async () => {});
  await assert.rejects(
    lento.ejecutar(async () => assert.fail('No debe ejecutarse'), { signal: AbortSignal.timeout(20) }),
    { name: 'AbortError' }
  );
});
